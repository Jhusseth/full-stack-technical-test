terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" {
  type = string
}

variable "region" {
  type = string
}

variable "subnet_id" {
  type = string
}

variable "security_group_id" {
  type = string
}

variable "instance_type" {
  type    = string
  default = "t3.micro"
}

variable "cluster_name" {
  type        = string
  description = "Nombre del cluster ECS al que se registra la instancia"
}

variable "origin_secret_parameter_arn" {
  type        = string
  description = "ARN del parámetro SSM con el secreto X-Origin-Verify"
}

variable "origin_secret_parameter_name" {
  type        = string
  default     = "/checkout/prod/origin-secret"
  description = "Nombre del parámetro SSM con el secreto X-Origin-Verify"
}

variable "caddy_log_group_name" {
  type        = string
  description = "Log group de CloudWatch para el access log de Caddy"
}

variable "tags" {
  type    = map(string)
  default = {}
}

# AMI ECS-optimizada para Amazon Linux 2023 resuelta desde SSM (se actualiza sola).
data "aws_ssm_parameter" "ecs_ami" {
  name = "/aws/service/ecs/optimized-ami/amazon-linux-2023/recommended/image_id"
}

resource "aws_eip" "this" {
  domain = "vpc"
  tags   = merge(var.tags, { Name = "${var.name}-eip" })
}

data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "instance" {
  name               = "${var.name}-instance-role"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
  tags               = var.tags
}

resource "aws_iam_role_policy_attachment" "ecs" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonEC2ContainerServiceforEC2Role"
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy_attachment" "cloudwatch" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy"
}

# Permisos mínimos: asociar SOLO su EIP y leer SOLO el secreto de origen.
data "aws_iam_policy_document" "instance_inline" {
  statement {
    sid       = "AssociateOwnEip"
    actions   = ["ec2:AssociateAddress", "ec2:DescribeAddresses"]
    resources = ["arn:aws:ec2:${var.region}:*:elastic-ip/${aws_eip.this.allocation_id}", "*"]
    condition {
      test     = "StringEquals"
      variable = "ec2:ResourceTag/Name"
      values   = ["${var.name}-eip"]
    }
  }

  statement {
    sid       = "ReadOriginSecret"
    actions   = ["ssm:GetParameter"]
    resources = [var.origin_secret_parameter_arn]
  }

  statement {
    sid       = "DecryptSsmParameter"
    actions   = ["kms:Decrypt"]
    resources = ["arn:aws:kms:${var.region}:*:alias/aws/ssm"]
  }

  statement {
    sid       = "DescribeOwnInstance"
    actions   = ["ec2:DescribeInstances"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "instance_inline" {
  name   = "${var.name}-instance-inline"
  role   = aws_iam_role.instance.id
  policy = data.aws_iam_policy_document.instance_inline.json
}

resource "aws_iam_instance_profile" "this" {
  name = "${var.name}-instance-profile"
  role = aws_iam_role.instance.name
  tags = var.tags
}

resource "aws_launch_template" "this" {
  name_prefix   = "${var.name}-lt-"
  description   = "EC2 t3.micro para Caddy (HTTP:80) + agente ECS (modo host)"
  image_id      = data.aws_ssm_parameter.ecs_ami.value
  instance_type = var.instance_type

  iam_instance_profile {
    arn = aws_iam_instance_profile.this.arn
  }

  vpc_security_group_ids = [var.security_group_id]

  # Créditos estándar (no ilimitados) para evitar cobros extra por ráfaga en t3.
  credit_specification {
    cpu_credits = "standard"
  }

  # IMDSv2 obligatorio (mitiga SSRF contra el servicio de metadatos).
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
    instance_metadata_tags      = "disabled"
  }

  block_device_mappings {
    device_name = "/dev/xvda"
    ebs {
      volume_size           = 20
      volume_type           = "gp3"
      encrypted             = true
      delete_on_termination = true
    }
  }

  user_data = base64encode(templatefile("${path.module}/templates/user-data.sh.tftpl", {
    region                  = var.region
    eip_allocation_id       = aws_eip.this.allocation_id
    origin_secret_parameter = var.origin_secret_parameter_name
    caddy_log_group         = var.caddy_log_group_name
    cluster_name            = var.cluster_name
  }))

  tag_specifications {
    resource_type = "instance"
    tags          = merge(var.tags, { Name = "${var.name}-backend" })
  }

  tags = var.tags
}

resource "aws_autoscaling_group" "this" {
  name                      = "${var.name}-asg"
  min_size                  = 1
  max_size                  = 1
  desired_capacity          = 1
  vpc_zone_identifier       = [var.subnet_id]
  health_check_type         = "EC2"
  health_check_grace_period = 120

  launch_template {
    id      = aws_launch_template.this.id
    version = "$Latest"
  }

  instance_refresh {
    strategy = "Rolling"
    preferences {
      min_healthy_percentage = 0
    }
  }

  tag {
    key                 = "Name"
    value               = "${var.name}-backend"
    propagate_at_launch = true
  }

  dynamic "tag" {
    for_each = var.tags
    content {
      key                 = tag.key
      value               = tag.value
      propagate_at_launch = true
    }
  }
}

output "eip" {
  value = aws_eip.this.public_ip
}

output "eip_allocation_id" {
  value = aws_eip.this.allocation_id
}

output "autoscaling_group_arn" {
  value = aws_autoscaling_group.this.arn
}

output "autoscaling_group_name" {
  value = aws_autoscaling_group.this.name
}

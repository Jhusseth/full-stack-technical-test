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

variable "image_uri" {
  type        = string
  description = "Imagen de la API en ECR con etiqueta inmutable (SHA)"
}

variable "autoscaling_group_arn" {
  type = string
}

variable "api_log_group_name" {
  type = string
}

variable "parameter_arns" {
  type        = map(string)
  description = "ARNs de SSM Parameter Store por clave (database-url, gateway/*, origin-secret)"
}

variable "gateway_base_url" {
  type = string
}

variable "gateway_widget_url" {
  type        = string
  description = "URL del script widget.js de la pasarela"
}

variable "gateway_public_key" {
  type = string
}

variable "cpu" {
  type    = string
  default = "256"
}

variable "memory" {
  type    = string
  default = "512"
}

variable "desired_count" {
  type    = number
  default = 1
}

variable "tags" {
  type    = map(string)
  default = {}
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# Rol de ejecución: leer SOLO los parámetros /checkout/prod/*, descifrarlos y escribir logs.
resource "aws_iam_role" "execution" {
  name               = "${var.name}-ecs-execution-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
  tags               = var.tags
}

resource "aws_iam_role_policy_attachment" "execution_managed" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "execution_inline" {
  statement {
    sid       = "ReadParameters"
    actions   = ["ssm:GetParameters"]
    resources = values(var.parameter_arns)
  }

  statement {
    sid       = "DecryptParameters"
    actions   = ["kms:Decrypt"]
    resources = ["arn:aws:kms:${var.region}:${data.aws_caller_identity.current.account_id}:alias/aws/ssm"]
  }

  statement {
    sid       = "WriteApiLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["arn:aws:logs:${var.region}:${data.aws_caller_identity.current.account_id}:log-group:${var.api_log_group_name}:*"]
  }
}

resource "aws_iam_role_policy" "execution_inline" {
  name   = "${var.name}-ecs-execution-inline"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution_inline.json
}

# Rol de la tarea: sin permisos de AWS (principio de mínimo privilegio).
resource "aws_iam_role" "task" {
  name               = "${var.name}-ecs-task-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json
  tags               = var.tags
}

resource "aws_ecs_cluster" "this" {
  name = "${var.name}-cluster"

  # Container Insights desactivado por costo (métricas básicas de ECS son gratuitas).
  setting {
    name  = "containerInsights"
    value = "disabled"
  }

  tags = var.tags
}

resource "aws_ecs_capacity_provider" "this" {
  name = "${var.name}-cp"

  auto_scaling_group_provider {
    auto_scaling_group_arn         = var.autoscaling_group_arn
    managed_termination_protection = "DISABLED"

    managed_scaling {
      status                    = "DISABLED"
      target_capacity           = 100
      minimum_scaling_step_size = 1
      maximum_scaling_step_size = 1
    }
  }

  tags = var.tags
}

resource "aws_ecs_cluster_capacity_providers" "this" {
  cluster_name       = aws_ecs_cluster.this.name
  capacity_providers = [aws_ecs_capacity_provider.this.name]

  default_capacity_provider_strategy {
    capacity_provider = aws_ecs_capacity_provider.this.name
    base              = 1
    weight            = 100
  }
}

locals {
  environment = [
    { name = "NODE_ENV", value = "production" },
    { name = "HOST", value = "127.0.0.1" },
    { name = "PORT", value = "3000" },
    { name = "ORIGIN_VERIFY_ENABLED", value = "true" },
    { name = "ENABLE_DOCS", value = "false" },
    { name = "TRUST_PROXY", value = "1" },
    { name = "LOG_LEVEL", value = "info" },
    { name = "PAYMENT_GATEWAY_BASE_URL", value = var.gateway_base_url },
    { name = "PAYMENT_GATEWAY_WIDGET_URL", value = var.gateway_widget_url },
    { name = "PAYMENT_GATEWAY_PUBLIC_KEY", value = var.gateway_public_key },
  ]

  secrets = [
    { name = "DATABASE_URL", valueFrom = var.parameter_arns["database-url"] },
    { name = "ORIGIN_SECRET", valueFrom = var.parameter_arns["origin-secret"] },
    { name = "PAYMENT_GATEWAY_PRIVATE_KEY", valueFrom = var.parameter_arns["gateway/private-key"] },
    { name = "PAYMENT_GATEWAY_INTEGRITY_SECRET", valueFrom = var.parameter_arns["gateway/integrity-secret"] },
    { name = "PAYMENT_GATEWAY_EVENTS_SECRET", valueFrom = var.parameter_arns["gateway/events-secret"] },
  ]

  log_configuration = {
    logDriver = "awslogs"
    options = {
      "awslogs-group"         = var.api_log_group_name
      "awslogs-region"        = var.region
      "awslogs-stream-prefix" = "api"
    }
  }

  # Contenedor endurecido: no root, filesystem raíz de solo lectura, sin privilegios extra.
  container_hardening = {
    readonlyRootFilesystem = true
    user                   = "1001:1001"
    privileged             = false
    linuxParameters = {
      initProcessEnabled = true
    }
    mountPoints = [
      { sourceVolume = "tmp", containerPath = "/tmp", readOnly = false }
    ]
  }
}

resource "aws_ecs_task_definition" "api" {
  family                   = "${var.name}-api"
  requires_compatibilities = ["EC2"]
  network_mode             = "host"
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([
    merge(local.container_hardening, {
      name      = "api"
      image     = var.image_uri
      essential = true
      portMappings = [
        { containerPort = 3000, hostPort = 3000, protocol = "tcp" }
      ]
      environment      = local.environment
      secrets          = local.secrets
      logConfiguration = local.log_configuration
      stopTimeout      = 30
      healthCheck = {
        command     = ["CMD-SHELL", "wget -qO- http://127.0.0.1:3000/api/v1/health/liveness || exit 1"]
        interval    = 15
        timeout     = 3
        retries     = 3
        startPeriod = 20
      }
    })
  ])

  tags = var.tags
}

# Tarea puntual de migraciones: `prisma migrate deploy` antes de actualizar el servicio.
resource "aws_ecs_task_definition" "migrate" {
  family                   = "${var.name}-migrate"
  requires_compatibilities = ["EC2"]
  network_mode             = "host"
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  container_definitions = jsonencode([
    {
      name      = "migrate"
      image     = var.image_uri
      essential = true
      command   = ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]
      environment = [
        { name = "NODE_ENV", value = "production" },
      ]
      secrets = [
        { name = "DATABASE_URL", valueFrom = var.parameter_arns["database-url"] },
      ]
      logConfiguration = merge(local.log_configuration, {
        options = merge(local.log_configuration.options, { "awslogs-stream-prefix" = "migrate" })
      })
    }
  ])

  tags = var.tags
}

resource "aws_ecs_service" "api" {
  name            = "${var.name}-api"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.api.arn
  desired_count   = var.desired_count

  capacity_provider_strategy {
    capacity_provider = aws_ecs_capacity_provider.this.name
    base              = 1
    weight            = 100
  }

  # Modo host: una sola tarea por instancia. Rolling con 0% mínimo para liberar el puerto 3000.
  deployment_maximum_percent         = 100
  deployment_minimum_healthy_percent = 0

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  enable_execute_command = false
  propagate_tags         = "SERVICE"

  depends_on = [aws_ecs_cluster_capacity_providers.this]

  tags = var.tags
}

output "cluster_name" {
  value = aws_ecs_cluster.this.name
}

output "service_name" {
  value = aws_ecs_service.api.name
}

output "task_definition_arn" {
  value = aws_ecs_task_definition.api.arn
}

output "task_definition_family" {
  value = aws_ecs_task_definition.api.family
}

output "migration_task_definition_arn" {
  value = aws_ecs_task_definition.migrate.arn
}

output "migration_task_definition_family" {
  value = aws_ecs_task_definition.migrate.family
}

output "execution_role_arn" {
  value = aws_iam_role.execution.arn
}

output "task_role_arn" {
  value = aws_iam_role.task.arn
}

data "aws_caller_identity" "current" {}

locals {
  name_prefix = "${var.project}-${var.environment}"
  account_id  = data.aws_caller_identity.current.account_id

  tags = {
    project     = var.project
    environment = var.environment
    owner       = var.owner
    managed_by  = "terraform"
  }
}

# ─────────────────────────────────────────────────────────────────────────────
# Red: VPC, una subred pública, IGW y SG del backend (80 solo desde CloudFront).
# ─────────────────────────────────────────────────────────────────────────────
module "network" {
  source = "../../modules/network"

  name              = local.name_prefix
  availability_zone = var.availability_zone
  tags              = local.tags
}

# ─────────────────────────────────────────────────────────────────────────────
# Secretos y configuración en SSM Parameter Store (SecureString con KMS de AWS).
# ─────────────────────────────────────────────────────────────────────────────
module "parameters" {
  source = "../../modules/parameters"

  name_prefix              = "/${var.project}/${var.environment}"
  database_url             = var.database_url
  gateway_private_key      = var.gateway_private_key
  gateway_integrity_secret = var.gateway_integrity_secret
  gateway_events_secret    = var.gateway_events_secret
  origin_secret            = var.origin_secret
  gateway_public_key       = var.gateway_public_key
  gateway_base_url         = var.gateway_base_url
  gateway_widget_url       = var.gateway_widget_url
  tags                     = local.tags
}

# ─────────────────────────────────────────────────────────────────────────────
# SPA: bucket S3 privado (cifrado, versionado, sin acceso público).
# ─────────────────────────────────────────────────────────────────────────────
module "frontend_hosting" {
  source = "../../modules/frontend-hosting"

  bucket_name = "${local.name_prefix}-spa-${local.account_id}"
  tags        = local.tags
}

# ─────────────────────────────────────────────────────────────────────────────
# Observabilidad: log groups (retención 30 días), SNS, alarmas y dashboard.
# ─────────────────────────────────────────────────────────────────────────────
module "observability" {
  source = "../../modules/observability"

  name                   = local.name_prefix
  region                 = var.aws_region
  cluster_name           = "${local.name_prefix}-cluster"
  service_name           = "${local.name_prefix}-api"
  autoscaling_group_name = "${local.name_prefix}-asg"
  alert_email            = var.alert_email
  api_log_group_name     = "/ecs/${var.project}-api"
  caddy_log_group_name   = "/${var.project}/caddy"
  tags                   = local.tags
}

# ─────────────────────────────────────────────────────────────────────────────
# Cómputo: EIP + EC2 t3.micro (ASG 1/1) con Caddy en HTTP:80 y agente ECS.
# ─────────────────────────────────────────────────────────────────────────────
module "backend_host" {
  source = "../../modules/backend-host"

  name                         = local.name_prefix
  region                       = var.aws_region
  subnet_id                    = module.network.subnet_id
  security_group_id            = module.network.security_group_id
  instance_type                = var.instance_type
  cluster_name                 = "${local.name_prefix}-cluster"
  origin_secret_parameter_arn  = module.parameters.origin_secret_arn
  origin_secret_parameter_name = module.parameters.names["origin-secret"]
  caddy_log_group_name         = module.observability.caddy_log_group_name
  tags                         = local.tags
}

# ─────────────────────────────────────────────────────────────────────────────
# Edge: CloudFront con dos orígenes (S3 con OAC y API HTTP:80) + cabeceras OWASP.
# ─────────────────────────────────────────────────────────────────────────────
module "edge" {
  source = "../../modules/edge"

  name                        = local.name_prefix
  bucket_id                   = module.frontend_hosting.bucket_id
  bucket_regional_domain_name = module.frontend_hosting.bucket_regional_domain_name
  origin_ip                   = module.backend_host.eip
  origin_secret               = var.origin_secret
  price_class                 = var.price_class
  tags                        = local.tags
}

# Política del bucket: SOLO esta distribución (OAC) puede leer los objetos de la SPA.
data "aws_iam_policy_document" "spa_bucket" {
  statement {
    sid       = "AllowCloudFrontServicePrincipalReadOnly"
    actions   = ["s3:GetObject"]
    resources = ["${module.frontend_hosting.bucket_arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [module.edge.distribution_arn]
    }
  }
}

resource "aws_s3_bucket_policy" "spa" {
  bucket = module.frontend_hosting.bucket_id
  policy = data.aws_iam_policy_document.spa_bucket.json

  depends_on = [module.frontend_hosting]
}

# ─────────────────────────────────────────────────────────────────────────────
# ECR, ECS (modo host, contenedor endurecido) y tarea de migraciones.
# ─────────────────────────────────────────────────────────────────────────────
module "ecr" {
  source = "../../modules/ecr"

  name = local.name_prefix
  tags = local.tags
}

module "ecs" {
  source = "../../modules/ecs"

  name                  = local.name_prefix
  region                = var.aws_region
  image_uri             = "${module.ecr.repository_url}:${var.image_tag}"
  autoscaling_group_arn = module.backend_host.autoscaling_group_arn
  api_log_group_name    = module.observability.api_log_group_name
  parameter_arns        = module.parameters.arns
  gateway_base_url      = var.gateway_base_url
  gateway_widget_url    = var.gateway_widget_url
  gateway_public_key    = var.gateway_public_key
  tags                  = local.tags
}

# ─────────────────────────────────────────────────────────────────────────────
# OIDC de GitHub Actions: rol de despliegue de mínimo privilegio.
# ─────────────────────────────────────────────────────────────────────────────
module "github_oidc" {
  source = "../../modules/github-oidc"

  name                             = local.name_prefix
  region                           = var.aws_region
  github_repo                      = var.github_repo
  ecr_repository_arn               = module.ecr.repository_arn
  ecs_cluster_name                 = module.ecs.cluster_name
  ecs_service_name                 = module.ecs.service_name
  task_definition_family           = module.ecs.task_definition_family
  migration_task_definition_family = module.ecs.migration_task_definition_family
  execution_role_arn               = module.ecs.execution_role_arn
  task_role_arn                    = module.ecs.task_role_arn
  spa_bucket_id                    = module.frontend_hosting.bucket_id
  cloudfront_distribution_arn      = module.edge.distribution_arn
  terraform_state_bucket           = var.terraform_state_bucket
  tags                             = local.tags
}

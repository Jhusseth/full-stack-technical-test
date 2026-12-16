variable "name_prefix" {
  type        = string
  default     = "/checkout/prod"
  description = "Prefijo de rutas en SSM Parameter Store"
}

variable "database_url" {
  type      = string
  sensitive = true
}

variable "gateway_private_key" {
  type      = string
  sensitive = true
}

variable "gateway_integrity_secret" {
  type      = string
  sensitive = true
}

variable "gateway_events_secret" {
  type      = string
  sensitive = true
}

variable "origin_secret" {
  type      = string
  sensitive = true
}

variable "gateway_public_key" {
  type = string
}

variable "gateway_base_url" {
  type = string
}

variable "gateway_widget_url" {
  type        = string
  description = "URL del script widget.js de la pasarela (pública)"
}

variable "tags" {
  type    = map(string)
  default = {}
}

locals {
  secure_parameters = {
    "database-url"             = var.database_url
    "gateway/private-key"      = var.gateway_private_key
    "gateway/integrity-secret" = var.gateway_integrity_secret
    "gateway/events-secret"    = var.gateway_events_secret
    "origin-secret"            = var.origin_secret
  }

  plain_parameters = {
    "gateway/public-key" = var.gateway_public_key
    "gateway/base-url"   = var.gateway_base_url
    "gateway/widget-url" = var.gateway_widget_url
  }
}

# SecureString con la clave KMS administrada por AWS (alias/aws/ssm). Nivel estándar: gratuito.
resource "aws_ssm_parameter" "secure" {
  for_each = local.secure_parameters

  name        = "${var.name_prefix}/${each.key}"
  description = "Checkout Platform — ${each.key} (SecureString)"
  type        = "SecureString"
  key_id      = "alias/aws/ssm"
  value       = each.value
  tags        = var.tags
}

resource "aws_ssm_parameter" "plain" {
  for_each = local.plain_parameters

  name        = "${var.name_prefix}/${each.key}"
  description = "Checkout Platform — ${each.key}"
  type        = "String"
  value       = each.value
  tags        = var.tags
}

output "arns" {
  value = merge(
    { for key, parameter in aws_ssm_parameter.secure : key => parameter.arn },
    { for key, parameter in aws_ssm_parameter.plain : key => parameter.arn },
  )
}

output "names" {
  value = merge(
    { for key, parameter in aws_ssm_parameter.secure : key => parameter.name },
    { for key, parameter in aws_ssm_parameter.plain : key => parameter.name },
  )
}

output "origin_secret_arn" {
  value = aws_ssm_parameter.secure["origin-secret"].arn
}

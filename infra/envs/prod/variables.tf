variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "availability_zone" {
  type    = string
  default = "us-east-1a"
}

variable "project" {
  type    = string
  default = "checkout-platform"
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "owner" {
  type    = string
  default = "jhusseth"
}

variable "github_repo" {
  type        = string
  description = "Repositorio GitHub (owner/repo) autorizado por OIDC"
  default     = "jhusseth/full-stack-technial-test"
}

variable "alert_email" {
  type        = string
  default     = ""
  description = "Correo opcional para alertas SNS"
}

variable "image_tag" {
  type        = string
  default     = "bootstrap"
  description = "Etiqueta inmutable de la imagen de la API en ECR (la actualiza cd-backend con el SHA)"
}

variable "instance_type" {
  type    = string
  default = "t3.micro"
}

variable "price_class" {
  type    = string
  default = "PriceClass_100"
}

variable "terraform_state_bucket" {
  type    = string
  default = ""
}

variable "database_url" {
  type        = string
  sensitive   = true
  default     = "postgresql://REPLACE_USER:REPLACE_PASSWORD@REPLACE_HOST:5432/checkout?sslmode=require"
  description = "DATABASE_URL de Prisma Postgres con SSL obligatorio. Sobrescribir con TF_VAR_database_url."
}

variable "gateway_public_key" {
  type    = string
  default = "pub_test_placeholder"
}

variable "gateway_private_key" {
  type      = string
  sensitive = true
  default   = "prv_test_placeholder"
}

variable "gateway_integrity_secret" {
  type      = string
  sensitive = true
  default   = "integrity_test_placeholder"
}

variable "gateway_events_secret" {
  type      = string
  sensitive = true
  default   = "events_test_placeholder"
}

variable "gateway_base_url" {
  type    = string
  default = "https://sandbox.example.invalid/v1"
}

variable "gateway_widget_url" {
  type        = string
  default     = "https://checkout.sandbox.example.invalid/widget.js"
  description = "URL del script widget.js de la pasarela (pública)"
}

variable "origin_secret" {
  type        = string
  sensitive   = true
  default     = "REPLACE_WITH_AT_LEAST_32_RANDOM_CHARS"
  description = "Secreto del header X-Origin-Verify (32+ bytes aleatorios, p. ej. openssl rand -hex 32)"

  validation {
    condition     = length(var.origin_secret) >= 32
    error_message = "origin_secret debe tener al menos 32 caracteres aleatorios."
  }
}

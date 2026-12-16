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

variable "bucket_id" {
  type        = string
  description = "ID del bucket S3 de la SPA"
}

variable "bucket_regional_domain_name" {
  type        = string
  description = "Dominio regional del bucket S3"
}

variable "origin_ip" {
  type        = string
  description = "IP elástica del backend (origen HTTP:80)"
}

variable "origin_secret" {
  type        = string
  sensitive   = true
  description = "Valor del header X-Origin-Verify inyectado hacia el origen"
}

variable "price_class" {
  type        = string
  default     = "PriceClass_100"
  description = "Clase de precio de CloudFront (menor costo: Norteamérica/Europa)"
}

variable "content_security_policy" {
  type    = string
  default = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests"
}

variable "tags" {
  type    = map(string)
  default = {}
}

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

# OAC: CloudFront firma con SigV4 sus peticiones al bucket privado de la SPA.
resource "aws_cloudfront_origin_access_control" "spa" {
  name                              = "${var.name}-spa-oac"
  description                       = "OAC para el bucket privado de la SPA"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Política que reenvía al origen solo lo necesario (sin Host): Idempotency-Key, X-Request-Id, etc.
resource "aws_cloudfront_origin_request_policy" "api" {
  name    = "${var.name}-api-origin-request"
  comment = "Cabeceras necesarias para la API; sin Host ni cookies"
  headers_config {
    header_behavior = "whitelist"
    headers {
      items = [
        "Idempotency-Key",
        "X-Request-Id",
        "Content-Type",
        "Accept",
        "Authorization",
        "X-Gateway-Signature",
      ]
    }
  }
  cookies_config {
    cookie_behavior = "none"
  }
  query_strings_config {
    query_string_behavior = "none"
  }
}

# Política de cabeceras de seguridad (OWASP Top 10 2025).
resource "aws_cloudfront_response_headers_policy" "security" {
  name    = "${var.name}-security-headers"
  comment = "HSTS, CSP, nosniff, DENY frame, referrer, permisos, COOP y CORP"

  security_headers_config {
    content_security_policy {
      content_security_policy = var.content_security_policy
      override                = true
    }
    content_type_options {
      override = true
    }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
    strict_transport_security {
      access_control_max_age_sec = 63072000
      include_subdomains         = true
      preload                    = true
      override                   = true
    }
    xss_protection {
      protection = false
      override   = true
    }
  }

  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()"
      override = true
    }
    items {
      header   = "Cross-Origin-Opener-Policy"
      value    = "same-origin"
      override = true
    }
    items {
      header   = "Cross-Origin-Resource-Policy"
      value    = "same-origin"
      override = true
    }
  }
}

resource "aws_cloudfront_distribution" "this" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "${var.name} — SPA y API en el mismo origen"
  default_root_object = "index.html"
  price_class         = var.price_class
  http_version        = "http2and3"

  # Origen 1: SPA en S3 privado (OAC).
  origin {
    origin_id                = "spa-s3"
    domain_name              = var.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.spa.id
  }

  # Origen 2: API en la IP elástica, HTTP puerto 80.
  # El SG del backend solo acepta tráfico desde el prefijo de CloudFront y Caddy/NestJS
  # exigen el header X-Origin-Verify que se inyecta aquí.
  origin {
    origin_id   = "api-origin"
    domain_name = var.origin_ip

    custom_origin_config {
      http_port                = 80
      https_port               = 443
      origin_protocol_policy   = "http-only"
      origin_ssl_protocols     = ["TLSv1.2"]
      origin_read_timeout      = 30
      origin_keepalive_timeout = 5
    }

    custom_header {
      name  = "X-Origin-Verify"
      value = var.origin_secret
    }
  }

  # /* → SPA (con caché). index.html se sirve sin caché mediante la política de invalidación.
  default_cache_behavior {
    target_origin_id           = "spa-s3"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
    compress                   = true
  }

  # /api/* → API sin caché y con todas las cabeceras necesarias.
  ordered_cache_behavior {
    path_pattern               = "/api/*"
    target_origin_id           = "api-origin"
    viewer_protocol_policy     = "https-only"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id   = aws_cloudfront_origin_request_policy.api.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
    compress                   = true
  }

  # Rutas de la SPA: SPA fallback a /index.html.
  custom_error_response {
    error_code            = 403
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 10
  }

  custom_error_response {
    error_code            = 404
    response_code         = 200
    response_page_path    = "/index.html"
    error_caching_min_ttl = 10
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
    minimum_protocol_version       = "TLSv1.2_2021"
  }

  tags = var.tags
}

output "distribution_id" {
  value = aws_cloudfront_distribution.this.id
}

output "distribution_arn" {
  value = aws_cloudfront_distribution.this.arn
}

output "distribution_domain_name" {
  value = aws_cloudfront_distribution.this.domain_name
}

output "response_headers_policy_id" {
  value = aws_cloudfront_response_headers_policy.security.id
}

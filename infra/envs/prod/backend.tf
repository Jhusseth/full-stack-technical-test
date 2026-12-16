terraform {
  required_version = ">= 1.10.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
  }

  # Estado remoto opcional. Se configura con:
  #   terraform init -backend-config="bucket=<bucket>" -backend-config="key=prod/terraform.tfstate" \
  #                  -backend-config="region=us-east-1"
  # El bloqueo nativo usa S3 (use_lockfile, Terraform >= 1.10), sin tabla DynamoDB.
  backend "s3" {
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = local.tags
  }
}

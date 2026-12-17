#!/usr/bin/env bash
# Asegura el bucket de deployments del entorno, sube la plantilla de
# CloudFormation y devuelve (por stdout) la URL S3 para usar con --template-url.
# Necesario porque el template supera los 51,200 bytes que admite el
# templateBody inline de CreateChangeSet.
# Uso: upload-template.sh [--bucket] <stack-name> <template-file>
#   sin flag : asegura el bucket, sube la plantilla e imprime su URL S3
#   --bucket : solo asegura el bucket e imprime su nombre (--s3-bucket de deploy)
set -euo pipefail

MODE="url"
if [ "${1:-}" = "--bucket" ]; then
  MODE="bucket"
  shift
fi

STACK_NAME="${1:?Uso: $0 [--bucket] <stack-name> <template-file>}"
TEMPLATE_FILE="${2:?Falta la ruta del template}"
REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"

[ -f "$TEMPLATE_FILE" ] || {
  echo "::error::No existe el template: $TEMPLATE_FILE" >&2
  exit 1
}

# prod-checkout-platform -> prod
ENV_PREFIX="${STACK_NAME%%-*}"
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
BUCKET="${ENV_PREFIX}-deployments-${ACCOUNT_ID}"

if aws s3api head-bucket --bucket "$BUCKET" --region "$REGION" >/dev/null 2>&1; then
  echo "Bucket de deployments ya existe: s3://$BUCKET" >&2
else
  echo "Creando bucket de deployments: s3://$BUCKET" >&2
  if [ "$REGION" = "us-east-1" ]; then
    CREATE_ERR=$(aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" 2>&1 >/dev/null) || {
      echo "$CREATE_ERR" | grep -qE "BucketAlreadyOwnedByYou|BucketAlreadyExists" || {
        echo "$CREATE_ERR" >&2
        exit 1
      }
    }
  else
    CREATE_ERR=$(aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" \
      --create-bucket-configuration "LocationConstraint=${REGION}" 2>&1 >/dev/null) || {
      echo "$CREATE_ERR" | grep -qE "BucketAlreadyOwnedByYou|BucketAlreadyExists" || {
        echo "$CREATE_ERR" >&2
        exit 1
      }
    }
  fi
  aws s3api put-public-access-block --bucket "$BUCKET" --region "$REGION" \
    --public-access-block-configuration 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true' >/dev/null
  aws s3api put-bucket-encryption --bucket "$BUCKET" --region "$REGION" \
    --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}' >/dev/null
fi

if [ "$MODE" = "bucket" ]; then
  echo "$BUCKET"
  exit 0
fi

# Clave fija por stack: cada cambio/actualizacion sobrescribe la ultima version.
KEY="templates/${STACK_NAME}.yaml"
aws s3 cp "$TEMPLATE_FILE" "s3://${BUCKET}/${KEY}" --region "$REGION" >/dev/null
echo "Plantilla subida a s3://${BUCKET}/${KEY}" >&2

echo "https://${BUCKET}.s3.${REGION}.amazonaws.com/${KEY}"

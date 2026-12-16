#!/usr/bin/env bash
# Vacía el bucket S3 de la SPA (incluidas versiones) y el repositorio ECR
# y luego elimina el stack de CloudFormation.
# Uso: delete-stack.sh <stack-name>
set -euo pipefail

STACK_NAME="${1:?Uso: $0 <stack-name>}"

if ! aws cloudformation describe-stacks --stack-name "$STACK_NAME" >/dev/null 2>&1; then
  echo "El stack $STACK_NAME no existe; nada que eliminar."
  exit 0
fi

stack_output() {
  aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" \
    --output text 2>/dev/null || true
}

BUCKET=$(stack_output SpaBucketName)
REPO_URL=$(stack_output EcrRepositoryUrl)

if [ -n "${BUCKET:-}" ] && [ "$BUCKET" != "None" ]; then
  echo "Vaciando bucket S3 $BUCKET (incluidas versiones)..."
  while :; do
    aws s3api list-object-versions --bucket "$BUCKET" --output json > /tmp/s3-versions.json 2>/dev/null || break
    jq '{Objects: ((.Versions // []) + (.DeleteMarkers // [])) | map({Key, VersionId})} | select(.Objects | length > 0)' \
      /tmp/s3-versions.json > /tmp/s3-delete.json
    [ -s /tmp/s3-delete.json ] || break
    aws s3api delete-objects --bucket "$BUCKET" --delete file:///tmp/s3-delete.json >/dev/null
  done
fi

if [ -n "${REPO_URL:-}" ] && [ "$REPO_URL" != "None" ]; then
  REPO_NAME="${REPO_URL##*/}"
  echo "Vaciando repositorio ECR $REPO_NAME..."
  while :; do
    IMAGE_IDS=$(aws ecr list-images --repository-name "$REPO_NAME" --query 'imageIds' --output json)
    if [ "$(echo "$IMAGE_IDS" | jq 'length')" -eq 0 ]; then
      break
    fi
    aws ecr batch-delete-image --repository-name "$REPO_NAME" --image-ids "$IMAGE_IDS" >/dev/null
  done
fi

echo "Eliminando stack $STACK_NAME..."
aws cloudformation delete-stack --stack-name "$STACK_NAME"
aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME"
echo "Stack $STACK_NAME eliminado."

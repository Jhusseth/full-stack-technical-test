#!/usr/bin/env bash
# Crea un changeset SIN ejecutarlo, imprime el diff de recursos y lo borra.
# Uso: changeset-preview.sh <stack-name> <template-file> [Key=Value ...]
set -euo pipefail

STACK_NAME="${1:?Uso: $0 <stack-name> <template-file> [Key=Value ...]}"
TEMPLATE_FILE="${2:?Falta la ruta del template}"
shift 2
PARAM_OVERRIDES=("$@")

if aws cloudformation describe-stacks --stack-name "$STACK_NAME" >/dev/null 2>&1; then
  CHANGE_SET_TYPE="UPDATE"
else
  CHANGE_SET_TYPE="CREATE"
fi

CHANGE_SET_NAME="preview-$(date -u +%Y%m%d%H%M%S)-${RANDOM}"

# El template supera los 51,200 bytes admitidos en templateBody inline:
# se sube a S3 (creando el bucket si no existe) y se usa --template-url.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_URL=$(bash "${SCRIPT_DIR}/upload-template.sh" "$STACK_NAME" "$TEMPLATE_FILE")

CREATE_ARGS=(
  --stack-name "$STACK_NAME"
  --change-set-name "$CHANGE_SET_NAME"
  --change-set-type "$CHANGE_SET_TYPE"
  --template-url "$TEMPLATE_URL"
  --capabilities CAPABILITY_NAMED_IAM
  --include-nested-stacks
)

if [ "${#PARAM_OVERRIDES[@]}" -gt 0 ]; then
  PARAMS_JSON=$(for kv in "${PARAM_OVERRIDES[@]}"; do
    key="${kv%%=*}"
    value="${kv#*=}"
    jq -n --arg k "$key" --arg v "$value" '{ParameterKey: $k, ParameterValue: $v}'
  done | jq -s '.')
  CREATE_ARGS+=(--parameters "$PARAMS_JSON")
fi

cleanup() {
  aws cloudformation delete-change-set \
    --stack-name "$STACK_NAME" \
    --change-set-name "$CHANGE_SET_NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "Creando changeset $CHANGE_SET_NAME ($CHANGE_SET_TYPE) para el stack $STACK_NAME..."
aws cloudformation create-change-set "${CREATE_ARGS[@]}" >/dev/null

STATUS="CREATE_PENDING"
for _ in $(seq 1 60); do
  STATUS=$(aws cloudformation describe-change-set \
    --stack-name "$STACK_NAME" \
    --change-set-name "$CHANGE_SET_NAME" \
    --query 'Status' --output text)
  case "$STATUS" in
    CREATE_PENDING|CREATE_IN_PROGRESS) sleep 5 ;;
    *) break ;;
  esac
done

REASON=$(aws cloudformation describe-change-set \
  --stack-name "$STACK_NAME" \
  --change-set-name "$CHANGE_SET_NAME" \
  --query 'StatusReason' --output text)

if [ "$STATUS" = "FAILED" ]; then
  if echo "$REASON" | grep -qiE "didn't contain changes|No updates are to be performed"; then
    echo "Sin cambios que aplicar."
    exit 0
  fi
  echo "::error::No se pudo crear el changeset: $REASON"
  exit 1
fi

if [ "$STATUS" != "CREATE_COMPLETE" ]; then
  echo "::error::Estado inesperado del changeset: $STATUS ($REASON)"
  exit 1
fi

echo "Cambios que se aplicarían:"
aws cloudformation describe-change-set \
  --stack-name "$STACK_NAME" \
  --change-set-name "$CHANGE_SET_NAME" \
  --query 'Changes[].ResourceChange.{Action:Action,LogicalResourceId:LogicalResourceId,ResourceType:ResourceType,Replacement:Replacement}' \
  --output table

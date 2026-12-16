#!/usr/bin/env bash
# Crea un changeset SIN ejecutarlo, imprime el diff de recursos y lo borra.
# Uso: changeset-preview.sh <stack-name> <template-file> [Key=Value ...]
set -euo pipefail

STACK_NAME="${1:?Uso: $0 <stack-name> <template-file> [Key=Value ...]}"
TEMPLATE_FILE="${2:?Falta la ruta del template}"
shift 2
PARAM_OVERRIDES=("$@")

# Tipo de changeset segun el ESTADO real del stack: un stack en
# REVIEW_IN_PROGRESS es un placeholder de un preview CREATE que nunca se
# ejecuto (CloudFormation no lo borra al borrar el changeset) y solo admite
# changesets CREATE; un stack desplegado admite UPDATE.
STACK_STATUS=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
  --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo "MISSING")
WAS_PHANTOM="false"
case "$STACK_STATUS" in
  CREATE_COMPLETE|UPDATE_COMPLETE|UPDATE_ROLLBACK_COMPLETE|UPDATE_ROLLBACK_FAILED|UPDATE_FAILED|IMPORT_COMPLETE)
    CHANGE_SET_TYPE="UPDATE" ;;
  REVIEW_IN_PROGRESS)
    CHANGE_SET_TYPE="CREATE"
    WAS_PHANTOM="true" ;;
  MISSING)
    CHANGE_SET_TYPE="CREATE"
    WAS_PHANTOM="true" ;;
  *)
    echo "::error::El stack ${STACK_NAME} esta en estado ${STACK_STATUS}; no admite preview. Ejecuta scripts/delete-stack.sh y reintenta." >&2
    exit 1 ;;
esac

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
  # Borrar el changeset NO elimina un placeholder REVIEW_IN_PROGRESS: si el
  # preview se hizo sobre un stack inexistente/fantasma, se borra el stack
  # para no dejarlo colgado. Solo si SIGUE siendo un placeholder vacio
  # (evita borrar un stack real desplegado durante el preview).
  if [ "$WAS_PHANTOM" = "true" ]; then
    STATUS_NOW=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
      --query 'Stacks[0].StackStatus' --output text 2>/dev/null || true)
    if [ "${STATUS_NOW:-}" = "REVIEW_IN_PROGRESS" ]; then
      aws cloudformation delete-stack --stack-name "$STACK_NAME" >/dev/null 2>&1 || true
    fi
  fi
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

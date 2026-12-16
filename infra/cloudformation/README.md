# Infraestructura con CloudFormation

`template.yaml` es un stack único que replica toda la infraestructura que antes
estaba en Terraform: red (VPC, subred pública, IGW, SG), parámetros SSM,
bucket S3 privado de la SPA, observabilidad (log groups, SNS, alarmas,
dashboard), host EC2 (EIP, ASG 1/1 con Caddy + agente ECS), CloudFront (OAC y
cabeceras OWASP), ECR y ECS (cluster, tareas y servicio en modo host).

- **No requiere bucket de estado**: CloudFormation gestiona el estado del stack.
- **No incluye el OIDC de GitHub**: se usa el rol federado ya existente
  (`vars.AWS_DEPLOY_ROLE_ARN`).
- Los nombres de los recursos usan la convención `${Environment}-${Project}-...`
  (`prod-checkout-platform-...`) para encajar con los patrones `prod-*` que
  autoriza el rol OIDC (`infra/cloudformation/oidc/template.yml`). Tras
  desplegar, actualiza las variables de GitHub (`SPA_BUCKET`, `ECR_REPOSITORY`,
  `ECS_CLUSTER`, `ECS_SERVICE`, `TASK_FAMILY`, `MIGRATION_FAMILY`,
  `CLOUDFRONT_DISTRIBUTION_ID`) a los nuevos nombres.
- Los parámetros SSM viven en `/prod/...` (antes `/checkout-platform/prod/...`).
- Los log groups son `/ecs/prod-api` y `/ecs/prod-caddy`, y el bucket SPA es
  `prod-spa-<account>-frontend`.
- Los 5 parámetros SSM `SecureString` (`database-url`, `gateway/private-key`,
  `gateway/integrity-secret`, `gateway/events-secret`, `origin-secret`) se
  crean con un custom resource (Lambda) porque `AWS::SSM::Parameter` de
  CloudFormation no admite `Type: SecureString`.

## Archivos

| Archivo | Uso |
|---|---|
| `template.yaml` | Template del stack completo |
| `oidc/template.yml` | Rol OIDC de GitHub Actions + policies (bootstrap, una vez por cuenta) |
| `parameters.example.json` | Ejemplo de parámetros para `create-stack` / consola (sin valores reales) |
| `scripts/upload-template.sh` | Crea (si no existe) el bucket `prod-deployments-<cuenta>`, sube la plantilla y devuelve su URL S3 |
| `scripts/changeset-preview.sh` | Sube la plantilla a S3, crea un changeset sin ejecutarlo e imprime los cambios |
| `scripts/delete-stack.sh` | Vacía S3 (con versiones) y ECR y elimina el stack |

## Despliegue local

Requisitos: AWS CLI v2 y credenciales con permisos en la cuenta destino.

```bash
STACK_NAME=prod-checkout-platform

# 1) Vista previa (changeset sin ejecutar)
bash infra/cloudformation/scripts/changeset-preview.sh \
  "$STACK_NAME" infra/cloudformation/template.yaml

# 2) Despliegue (crea o actualiza el stack)
# template.yaml supera el límite de 51,200 bytes del templateBody inline:
# deploy no acepta --template-url; con --s3-bucket la CLI sube la plantilla
# sola al bucket prod-deployments-<cuenta> (se crea si no existe).
DEPLOY_BUCKET=$(bash infra/cloudformation/scripts/upload-template.sh --bucket \
  "$STACK_NAME" infra/cloudformation/template.yaml)
aws cloudformation deploy \
  --stack-name "$STACK_NAME" \
  --template-file infra/cloudformation/template.yaml \
  --s3-bucket "$DEPLOY_BUCKET" \
  --capabilities CAPABILITY_NAMED_IAM \
  --no-fail-on-empty-changeset \
  --parameter-overrides \
    "AlertEmail=<tu-correo@ejemplo.com>" \
    "DatabaseUrl=<postgresql://usuario:clave@host:5432/checkout?sslmode=require>" \
    "GatewayPublicKey=<pub_test_...>" \
    "GatewayPrivateKey=<prv_test_...>" \
    "GatewayIntegritySecret=<...>" \
    "GatewayEventsSecret=<...>" \
    "GatewayBaseUrl=<https://sandbox.example.invalid/v1>" \
    "OriginSecret=<openssl rand -hex 32>"
```

Los parámetros con `NoEcho: true` (`DatabaseUrl`, `GatewayPrivateKey`,
`GatewayIntegritySecret`, `GatewayEventsSecret`, `OriginSecret`) nunca deben
subirse al repositorio. `OriginSecret` exige al menos 32 caracteres.

### Con archivo de parámetros / consola

`parameters.example.json` sirve como plantilla para `create-stack` o para
cargar parámetros desde la consola de CloudFormation. Copia los valores reales
solo en local o en los Secrets de GitHub.

```bash
TEMPLATE_URL=$(bash infra/cloudformation/scripts/upload-template.sh \
  prod-checkout-platform infra/cloudformation/template.yaml)
aws cloudformation create-stack \
  --stack-name prod-checkout-platform \
  --template-url "$TEMPLATE_URL" \
  --capabilities CAPABILITY_NAMED_IAM \
  --parameters file://infra/cloudformation/parameters.json
```

## Región y prefix list de CloudFront

El SG del backend solo permite HTTP:80 desde el prefix list administrado
`com.amazonaws.global.cloudfront.origin-facing`. El template incluye un
`Mappings` con los IDs de `us-east-1`, `us-east-2`, `us-west-1` y `us-west-2`;
para cualquier otra región pasa el parámetro `CloudFrontPrefixListId`
(consúltalo con:

```bash
aws ec2 describe-managed-prefix-lists \
  --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing \
  --query 'PrefixLists[0].PrefixListId' --output text
```
).

## Cierre / eliminación

```bash
bash infra/cloudformation/scripts/delete-stack.sh prod-checkout-platform
```

El script vacía el bucket S3 (incluidas versiones y delete markers) y el
repositorio ECR antes de `delete-stack`, para que la eliminación no falle por
recursos no vacíos. En GitHub se usa la misma lógica en `cd-infra` con
`confirm_destroy=DESTROY`.

## Outputs

| Output | Equivalente Terraform |
|---|---|
| `CloudFrontUrl` | `cloudfront_url` |
| `ApiUrl` | `api_url` |
| `CloudFrontDistributionId` | `cloudfront_distribution_id` |
| `BackendEip` | `backend_eip` |
| `SpaBucketName` | `spa_bucket_id` |
| `EcrRepositoryUrl` | `ecr_repository_url` |
| `EcsClusterName` | `ecs_cluster_name` |
| `EcsServiceName` | `ecs_service_name` |
| `MigrationTaskFamily` | `migration_task_definition_family` |
| `AlertsTopicArn` | `alerts_topic_arn` |

## CI/CD

- `ci-infra.yml` (PR sobre `infra/cloudformation/**`): `cfn-lint`, `checkov`
  (framework `cloudformation`) y, si `vars.AWS_DEPLOY_ROLE_ARN` está definido,
  un changeset de solo lectura con `scripts/changeset-preview.sh`.
- `cd-infra.yml` (`workflow_dispatch`, entorno `prod` con aprobación manual):
  - `action=preview`: changeset de solo lectura con los secrets reales.
  - `action=deploy`: `aws cloudformation deploy`.
  - `confirm_destroy=DESTROY`: `scripts/delete-stack.sh`.
  - Secrets usados: `DATABASE_URL`, `GATEWAY_PRIVATE_KEY`,
    `GATEWAY_INTEGRITY_SECRET`, `GATEWAY_EVENTS_SECRET`, `ORIGIN_SECRET`.
- `cd-backend.yml` y `cd-frontend.yml` no cambian: usan AWS CLI + OIDC y las
  mismas variables de GitHub.

## Recursos que ya no se usan en despliegues

El código Terraform anterior se conserva en `infra/envs` e `infra/modules`
como referencia, pero los despliegues ahora se hacen únicamente con
CloudFormation.

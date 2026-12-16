output "cloudfront_url" {
  value       = "https://${module.edge.distribution_domain_name}"
  description = "URL pública de la SPA y de la API (/api/v1)"
}

output "api_url" {
  value       = "https://${module.edge.distribution_domain_name}/api/v1"
  description = "Base de la API a través de CloudFront"
}

output "cloudfront_distribution_id" {
  value = module.edge.distribution_id
}

output "backend_eip" {
  value       = module.backend_host.eip
  description = "IP elástica del origen (solo acepta tráfico desde CloudFront en el puerto 80)"
}

output "spa_bucket_id" {
  value = module.frontend_hosting.bucket_id
}

output "ecr_repository_url" {
  value = module.ecr.repository_url
}

output "ecs_cluster_name" {
  value = module.ecs.cluster_name
}

output "ecs_service_name" {
  value = module.ecs.service_name
}

output "migration_task_definition_family" {
  value = module.ecs.migration_task_definition_family
}

output "github_deploy_role_arn" {
  value       = module.github_oidc.role_arn
  description = "Rol a configurar como AWS_DEPLOY_ROLE_ARN en GitHub Secrets/Variables"
}

output "alerts_topic_arn" {
  value = module.observability.alerts_topic_arn
}

variable "name" {
  type = string
}

variable "region" {
  type = string
}

variable "cluster_name" {
  type = string
}

variable "service_name" {
  type = string
}

variable "autoscaling_group_name" {
  type = string
}

variable "alert_email" {
  type        = string
  default     = ""
  description = "Correo opcional para suscribir a las alarmas SNS"
}

variable "api_log_group_name" {
  type    = string
  default = "/ecs/checkout-api"
}

variable "caddy_log_group_name" {
  type    = string
  default = "/checkout/caddy"
}

variable "retention_days" {
  type    = number
  default = 30
}

variable "tags" {
  type    = map(string)
  default = {}
}

resource "aws_cloudwatch_log_group" "api" {
  name              = var.api_log_group_name
  retention_in_days = var.retention_days
  tags              = var.tags
}

resource "aws_cloudwatch_log_group" "caddy" {
  name              = var.caddy_log_group_name
  retention_in_days = var.retention_days
  tags              = var.tags
}

resource "aws_sns_topic" "alerts" {
  name = "${var.name}-alerts"
  tags = var.tags
}

resource "aws_sns_topic_subscription" "email" {
  count     = var.alert_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# Filtro de métrica sobre los logs JSON de la API (pino-http): errores 5xx.
resource "aws_cloudwatch_log_metric_filter" "api_5xx" {
  name           = "${var.name}-api-5xx"
  log_group_name = aws_cloudwatch_log_group.api.name
  pattern        = "{ $.res.statusCode >= 500 }"

  metric_transformation {
    name          = "Api5xxErrors"
    namespace     = "CheckoutPlatform"
    value         = "1"
    default_value = "0"
    unit          = "Count"
  }
}

resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "${var.name}-api-5xx-high"
  alarm_description   = "Más de 10 respuestas 5xx en 5 minutos"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  metric_name         = "Api5xxErrors"
  namespace           = "CheckoutPlatform"
  period              = 300
  statistic           = "Sum"
  threshold           = 10
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  tags                = var.tags
}

resource "aws_cloudwatch_metric_alarm" "ecs_cpu_high" {
  alarm_name          = "${var.name}-ecs-cpu-high"
  alarm_description   = "CPU del servicio ECS > 80% sostenido 15 minutos"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 3
  metric_name         = "CPUUtilization"
  namespace           = "AWS/ECS"
  period              = 300
  statistic           = "Average"
  threshold           = 80
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  dimensions = {
    ClusterName = var.cluster_name
    ServiceName = var.service_name
  }
  tags = var.tags
}

resource "aws_cloudwatch_metric_alarm" "asg_in_service_low" {
  alarm_name          = "${var.name}-asg-instances-low"
  alarm_description   = "Menos de 1 instancia sana en el Auto Scaling Group"
  comparison_operator = "LessThanThreshold"
  evaluation_periods  = 2
  metric_name         = "GroupInServiceInstances"
  namespace           = "AWS/AutoScaling"
  period              = 60
  statistic           = "Average"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  dimensions = {
    AutoScalingGroupName = var.autoscaling_group_name
  }
  tags = var.tags
}

resource "aws_cloudwatch_metric_alarm" "instance_cpu_high" {
  alarm_name          = "${var.name}-instance-cpu-high"
  alarm_description   = "CPU de la instancia t3.micro > 85% sostenido 15 minutos"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 3
  metric_name         = "CPUUtilization"
  namespace           = "AWS/EC2"
  period              = 300
  statistic           = "Average"
  threshold           = 85
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  dimensions = {
    AutoScalingGroupName = var.autoscaling_group_name
  }
  tags = var.tags
}

resource "aws_cloudwatch_metric_alarm" "instance_cpu_credit_low" {
  alarm_name          = "${var.name}-instance-cpu-credit-low"
  alarm_description   = "Créditos de CPU de la instancia t3 agotándose (< 100)"
  comparison_operator = "LessThanThreshold"
  evaluation_periods  = 2
  metric_name         = "CPUCreditBalance"
  namespace           = "AWS/EC2"
  period              = 300
  statistic           = "Average"
  threshold           = 100
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  dimensions = {
    AutoScalingGroupName = var.autoscaling_group_name
  }
  tags = var.tags
}

resource "aws_cloudwatch_dashboard" "main" {
  dashboard_name = "${var.name}-overview"

  dashboard_body = jsonencode({
    widgets = [
      {
        type   = "metric"
        x      = 0
        y      = 0
        width  = 12
        height = 6
        properties = {
          title  = "API 5xx y CPU ECS"
          region = var.region
          view   = "timeSeries"
          metrics = [
            ["CheckoutPlatform", "Api5xxErrors", { stat = "Sum", label = "Errores 5xx" }],
            ["AWS/ECS", "CPUUtilization", "ClusterName", var.cluster_name, "ServiceName", var.service_name, { stat = "Average", label = "CPU ECS" }],
          ]
          period = 300
        }
      },
      {
        type   = "metric"
        x      = 12
        y      = 0
        width  = 12
        height = 6
        properties = {
          title  = "Instancias y créditos de CPU"
          region = var.region
          view   = "timeSeries"
          metrics = [
            ["AWS/AutoScaling", "GroupInServiceInstances", "AutoScalingGroupName", var.autoscaling_group_name, { stat = "Average", label = "Instancias sanas" }],
            ["AWS/EC2", "CPUCreditBalance", "AutoScalingGroupName", var.autoscaling_group_name, { stat = "Average", label = "Créditos CPU" }],
          ]
          period = 300
        }
      },
      {
        type   = "log"
        x      = 0
        y      = 6
        width  = 24
        height = 6
        properties = {
          title  = "Últimos errores de la API"
          region = var.region
          query  = "SOURCE '${aws_cloudwatch_log_group.api.name}' | fields @timestamp, level, msg, route, status | filter level = 'error' | sort @timestamp desc | limit 20"
          view   = "table"
        }
      },
    ]
  })
}

output "api_log_group_name" {
  value = aws_cloudwatch_log_group.api.name
}

output "caddy_log_group_name" {
  value = aws_cloudwatch_log_group.caddy.name
}

output "alerts_topic_arn" {
  value = aws_sns_topic.alerts.arn
}

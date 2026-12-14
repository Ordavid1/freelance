variable "security_owner_email" {
  type        = string
  default     = "or@ailead.work"
  description = "Owner-authorized destination for marketplace operational alerts."
}
resource "google_monitoring_notification_channel" "security_owner" {
  type         = "email"
  display_name = "Marketplace owner security alerts"
  labels       = { email_address = var.security_owner_email }
  enabled      = true
  depends_on   = [google_project_service.monitoring]
}
variable "security_notification_channels" {
  type        = list(string)
  default     = []
  description = "Existing verified Monitoring notification channel resource names. Configure before relying on paging."
}
variable "ai_generation_enabled" {
  type        = bool
  default     = true
  description = "Emergency switch for new AI generation; does not affect billing cancellation or reads."
}
resource "google_project_service" "monitoring" {
  service            = "monitoring.googleapis.com"
  disable_on_destroy = false
}
resource "google_monitoring_alert_policy" "security_events" {
  display_name          = "Marketplace billing or quota infrastructure failure"
  combiner              = "OR"
  notification_channels = distinct(concat(var.security_notification_channels, [google_monitoring_notification_channel.security_owner.name]))
  conditions {
    display_name = "Failed renewal batch or unavailable abuse limiter"
    condition_matched_log {
      filter = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"freelance-engine\" AND ((jsonPayload.event=\"billing_renewal_batch\" AND jsonPayload.failed>0) OR textPayload=\"security_rate_limit_unavailable\" OR (jsonPayload.event=\"upload_cleanup\" AND (jsonPayload.failed=true OR jsonPayload.review>0)))"
    }
  }
  alert_strategy {
    notification_rate_limit { period = "300s" }
    auto_close = "1800s"
  }
  documentation {
    content   = "Use docs/security-operations.md. Inspect only sanitized order outcomes; never retry a charge with a new gateway ID. Configure verified notification channels before relying on this policy."
    mime_type = "text/markdown"
  }
  depends_on = [google_project_service.monitoring]
}
resource "google_monitoring_alert_policy" "server_errors" {
  display_name          = "Marketplace sustained server errors"
  combiner              = "OR"
  notification_channels = distinct(concat(var.security_notification_channels, [google_monitoring_notification_channel.security_owner.name]))
  conditions {
    display_name = "More than five server errors per minute for five minutes"
    condition_threshold {
      filter          = "resource.type=\"cloud_run_revision\" AND metric.type=\"run.googleapis.com/request_count\" AND resource.labels.service_name=\"freelance-engine\" AND metric.labels.response_code_class=\"5xx\""
      comparison      = "COMPARISON_GT"
      threshold_value = 0.0833333333
      duration        = "300s"
      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_RATE"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }
  depends_on = [google_project_service.monitoring]
}
# Fires on the first structured ERROR event (jsonPayload.event, written by src/lib/observability/failure-log.ts), rate limited
# to one email per 30 minutes. Created by hand on 2026-12-05; import before the next apply:
# terraform import google_monitoring_alert_policy.first_error_event projects/<project>/alertPolicies/10031203218313919648
resource "google_monitoring_alert_policy" "first_error_event" {
  display_name          = "First integration or server error event"
  combiner              = "OR"
  notification_channels = distinct(concat(var.security_notification_channels, [google_monitoring_notification_channel.security_owner.name]))
  conditions {
    display_name = "Any structured ERROR event from freelance-engine"
    condition_matched_log {
      filter = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"freelance-engine\" AND severity>=ERROR AND jsonPayload.event:*"
    }
  }
  alert_strategy {
    notification_rate_limit { period = "1800s" }
    auto_close = "1800s"
  }
  documentation {
    content   = "A structured ERROR event fired (jsonPayload.event, e.g. integration_oauth_failed, integration_unconfigured, route_server_error). Open Logs Explorer with this filter; fields: provider, stage, providerStatus, operation, path, status."
    mime_type = "text/markdown"
  }
  depends_on = [google_project_service.monitoring]
}

# Weekly security review follow-up (approved by Or, 2026-12-14): audit trail and alerts for the control plane.
# Data Access logs are limited to identity and secret services. Firestore data reads are NOT logged: the runtime reads it on every request, so the volume and cost would dwarf the signal.
resource "google_project_iam_audit_config" "secrets" {
  project = var.project_id
  service = "secretmanager.googleapis.com"
  audit_log_config { log_type = "ADMIN_READ" }
  audit_log_config { log_type = "DATA_READ" }
}
resource "google_project_iam_audit_config" "iam" {
  project = var.project_id
  service = "iam.googleapis.com"
  audit_log_config { log_type = "ADMIN_READ" }
}
resource "google_project_iam_audit_config" "kms" {
  project = var.project_id
  service = "cloudkms.googleapis.com"
  audit_log_config { log_type = "DATA_READ" }
  audit_log_config { log_type = "DATA_WRITE" }
}
resource "google_monitoring_alert_policy" "iam_changes" {
  display_name          = "Security: IAM policy or service-account key change"
  combiner              = "OR"
  notification_channels = distinct(concat(var.security_notification_channels, [google_monitoring_notification_channel.security_owner.name]))
  conditions {
    display_name = "SetIamPolicy, service-account key created or deleted, or custom role changed"
    condition_matched_log {
      filter = "protoPayload.methodName=(\"SetIamPolicy\" OR \"google.iam.admin.v1.CreateServiceAccountKey\" OR \"google.iam.admin.v1.UploadServiceAccountKey\" OR \"google.iam.admin.v1.DeleteServiceAccountKey\" OR \"google.iam.admin.v1.CreateRole\" OR \"google.iam.admin.v1.UpdateRole\") AND protoPayload.serviceName=(\"cloudresourcemanager.googleapis.com\" OR \"iam.googleapis.com\") AND severity!=ERROR"
    }
  }
  alert_strategy {
    notification_rate_limit { period = "300s" }
    auto_close = "1800s"
  }
  documentation {
    content   = "Someone changed project IAM or created/deleted a service-account key. Expected when Or or an approved agent task did it; otherwise treat as a possible credential compromise (docs/security-operations.md)."
    mime_type = "text/markdown"
  }
  depends_on = [google_project_service.monitoring]
}
resource "google_monitoring_alert_policy" "secret_access" {
  display_name          = "Security: secret read by an identity other than the runtime"
  combiner              = "OR"
  notification_channels = distinct(concat(var.security_notification_channels, [google_monitoring_notification_channel.security_owner.name]))
  conditions {
    display_name = "AccessSecretVersion by a non-runtime principal"
    condition_matched_log {
      filter = "protoPayload.serviceName=\"secretmanager.googleapis.com\" AND protoPayload.methodName:\"AccessSecretVersion\" AND NOT protoPayload.authenticationInfo.principalEmail=(\"freelance-runtime@${var.project_id}.iam.gserviceaccount.com\" OR \"${data.google_project.current.number}-compute@developer.gserviceaccount.com\")"
    }
  }
  alert_strategy {
    notification_rate_limit { period = "1800s" }
    auto_close = "1800s"
  }
  documentation {
    content   = "A secret value was read by someone other than the Cloud Run runtime. Check the principal in the log entry; rotate the secret if it is not expected."
    mime_type = "text/markdown"
  }
  depends_on = [google_project_service.monitoring, google_project_iam_audit_config.secrets]
}

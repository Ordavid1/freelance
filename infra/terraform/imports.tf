# Adopt resources created during initial bootstrap; retain these blocks for audit.
import {
  for_each = local.initial_apis
  to       = google_project_service.api[each.key]
  id       = "${var.project_id}/${each.key}"
}
import {
  to = google_project_service.api["storage.googleapis.com"]
  id = "${var.project_id}/storage.googleapis.com"
}
import {
  for_each = local.accounts
  to       = google_service_account.account[each.key]
  id       = "projects/${var.project_id}/serviceAccounts/freelance-${each.key}@${var.project_id}.iam.gserviceaccount.com"
}
import {
  to = google_artifact_registry_repository.images
  id = "projects/freelance-514118/locations/me-west1/repositories/freelance"
}
# Adopt the support Slack sweep resources that were created with gcloud before Terraform managed them.
import {
  to = google_service_account.support_slack_scheduler
  id = "projects/${var.project_id}/serviceAccounts/freelance-support-slack@${var.project_id}.iam.gserviceaccount.com"
}
import {
  for_each = var.engine_image != null && var.support_slack_dispatch_enabled ? toset(["support-slack"]) : toset([])
  to       = google_cloud_scheduler_job.support_slack[0]
  id       = "projects/${var.project_id}/locations/${var.region}/jobs/freelance-${each.key}"
}
# Adopt the feature suggestion intake Firestore resources that were created with gcloud before Terraform managed them
# (docs/feedback-intake.md lists the commands). The TTL fields always exist in Firestore, so their imports are unconditional;
# the composite index has a generated id, so it is adopted only when product_backlog_index_id is set.
import {
  to = google_firestore_field.product_feedback_expiry
  id = "projects/${var.project_id}/databases/(default)/collectionGroups/productFeedback/fields/expiresAt"
}
import {
  to = google_firestore_field.product_feedback_digest_expiry
  id = "projects/${var.project_id}/databases/(default)/collectionGroups/productFeedbackDigests/fields/expiresAt"
}
import {
  for_each = var.product_backlog_index_id != null ? toset([var.product_backlog_index_id]) : toset([])
  to       = google_firestore_index.product_backlog_status_effort
  id       = "projects/${var.project_id}/databases/(default)/collectionGroups/productBacklog/indexes/${each.key}"
}
# Adopt the external listings refresh job that was created with gcloud before Terraform managed it (external-listings.tf).
import {
  to = google_service_account.external_ingest
  id = "projects/${var.project_id}/serviceAccounts/freelance-external-ingest@${var.project_id}.iam.gserviceaccount.com"
}
import {
  for_each = var.engine_image == null ? toset([]) : toset(["external-listings"])
  to       = google_cloud_scheduler_job.external_listings[0]
  id       = "projects/${var.project_id}/locations/${var.region}/jobs/freelance-${each.key}"
}

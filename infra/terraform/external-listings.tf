# Refresh job for the external listings (DrushimAvodot feed), docs/external-listings.md. Both resources below were created by
# hand with gcloud on 2026-12-14; imports.tf adopts them so an apply does not try to recreate them. The service account holds
# no project roles: the engine only checks the OIDC token's email against EXTERNAL_INGEST_SCHEDULER_EMAIL.
resource "google_service_account" "external_ingest" {
  account_id   = "freelance-external-ingest"
  display_name = "Freelance external listings refresh"
  description  = "Identity of the Cloud Scheduler job that calls /api/maintenance/external-listings. No project roles."
  depends_on   = [google_project_service.api]
}
# Hourly tick. The route skips a source that is not due, so the pull cadence is the source's own (daily once set with
# scripts/external/review.ts source <id> --cadence 1440), not this schedule. The attempt deadline is above the 150 second
# run cap plus the pull and the sweep (the Scheduler default of 180 s is too short).
resource "google_cloud_scheduler_job" "external_listings" {
  count            = var.engine_image == null ? 0 : 1
  name             = "freelance-external-listings"
  description      = "Refreshes the external listings (DrushimAvodot feed). Hourly tick; the feed is pulled only when the source is due (daily)."
  region           = var.region
  schedule         = "23 * * * *"
  time_zone        = "Etc/UTC"
  attempt_deadline = "320s"
  http_target {
    uri         = "https://${var.canonical_domain}/api/maintenance/external-listings"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.external_ingest.email
      audience              = "https://${var.canonical_domain}/api/maintenance/external-listings"
    }
  }
  retry_config { retry_count = 1 }
  depends_on = [google_cloud_run_v2_service.engine]
}

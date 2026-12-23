# Instagram auto-post of new projects

When a member publishes an open, public project, it is posted to the Freelance Place Instagram account as a feed
image (1080x1350, with the link in the caption and in a first comment) and a Story (1080x1920). Showcase/sample/AI-agent
projects and external listings are never posted. Shipped dark. Past projects can be backfilled once by an operator (below).

## Flow

1. `onProjectPublished` queues `instagramPosts/<slug>` with `nextAt = now + 10 minutes` (created once, so never twice).
2. `POST /api/maintenance/instagram` (Cloud Scheduler) publishes due entries. Eligibility and the owner's account state
   are checked again. At most 5 attempts with backoff; entries older than 48 hours are dropped.
3. Instagram downloads the images from `/social/instagram/<slug>/post` and `/story`.

Only projects published while the feature is switched on are queued.

## Backfill of past projects (one time)

```
gcp-auth
node --experimental-transform-types scripts/instagram/backfill.ts --project <gcp-project-id> --slugs a,b,c --spacing-minutes 30
# check the output, then run the same command with --commit
```

- **Deploy first.** An app without backfill support drops a closed project's entry for good.
- Accepted: open or closed, public, with a title and description, published by a real member. Refused (with the reason):
  showcase/sample/AI-agent, archived, deleted, private, external listings, and any project that already has an
  `instagramPosts` entry, in whatever state. The other slugs are still queued; the exit code is then 1.
- A project a member imported from XPlace is their own project and is accepted; the output marks it `NOTE`, so it can be
  left out of `--slugs`.
- The sweep publishes due entries oldest first, each project fully before the next, so the order of `--slugs` is the
  publishing order. A failed entry retries later with backoff and can then land after the ones that followed it.
- Each entry carries `backfill: true`. Its 48-hour expiry counts from its scheduled time, not from when it was queued.
- A closed project is not presented as new or open: "פרויקט שפורסם ב־Freelance Place" in the caption, the badge
  "פרויקט מהקהילה", and "view the project" wording instead of "submit a proposal". Its images answer only while its
  backfill entry is pending. To cancel a queued entry, set its `state` to `skipped` and delete `nextAt`.

## Turning it on (not done by the code)

1. The professional account @freelance_place_com (its numeric id is `INSTAGRAM_IG_USER_ID`), and a Meta app using Instagram API with Instagram Login with the permissions
   `instagram_business_basic`, `instagram_business_content_publish` and `instagram_business_manage_comments`.
2. Runtime variables: `INSTAGRAM_AUTOPOST_ENABLED=true`, `INSTAGRAM_IG_USER_ID`, `INSTAGRAM_ACCESS_TOKEN`
   (Secret Manager), `INSTAGRAM_SCHEDULER_EMAIL`.
3. A Cloud Scheduler job, for example every 5 minutes: `POST https://<site>/api/maintenance/instagram` with an OIDC
   token of the `INSTAGRAM_SCHEDULER_EMAIL` service account, audience equal to that URL, attempt deadline 180 s.

Turning off: unset `INSTAGRAM_AUTOPOST_ENABLED`, or, with no deploy, set the Firestore document
`runtimeSwitches/instagramAutopost` to `enabled: false` (publishing stops within 30 seconds and the changelog entry is
hidden; a missing document leaves it to the variables).

## Operating notes

- **The access token** (Instagram Login, long-lived) expires after 60 days. `INSTAGRAM_ACCESS_TOKEN` only seeds it: the
  scheduler run stores the current token in Firestore `instagramSecrets/token` (server-only) and refreshes it, first
  about a day after a new seed appears, then every 30 days. A new secret value replaces the stored token. This needs the
  Scheduler job to keep running; after 60 days without it, issue a new token. Failures log
  `instagram_token_refresh_failed` (ERROR from day 50).
- Links in captions and comments are not clickable on Instagram, and the publishing API cannot add a link sticker to a
  Story. The link is therefore also printed on the images.
- Instagram limits API publishing per 24 hours (100 posts; each project uses 2).
- Reels are not implemented (they need video rendering); add a step in `src/lib/instagram/publish.ts`.
- Logs: `instagram_publish_failed` (WARNING while retrying, ERROR on the last attempt), `instagram_enqueue_failed`,
  `instagram_image_failed`, `instagram_sweep_failed`, `instagram_comment_skipped`.

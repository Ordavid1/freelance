# Feature suggestion intake (Phase 2)

Visitors and signed-in members send free-text feature ideas from the support chat panel ("הצעת פיצ׳ר"). Each one is stored privately, announced to the team in Slack, and (Phase 3) triaged by the site's model and linked to a product backlog. Plan: `.claude/plans/25-11-26-Feature-Suggestions-Backlog-Changelog.md`.

## Switching it on

The feature is off until a person turns it on, with no deploy and no environment variable:

1. In the Firestore console create the document `runtimeSwitches/feedback` with the boolean field `enabled: true`.
2. Within 30 seconds every instance offers the form (the support chat reports the switch in `GET /api/support` as `feedback`) and `POST /api/feedback` accepts suggestions.

Off means: the document is missing, has no `enabled` field, `enabled` is anything but the boolean `true`, or Firestore cannot be read. While off the entry points are hidden and the endpoint answers 503 `FEATURE_OFF` before spending any budget. To stop it again set `enabled: false` or delete the document. Unlike `ai`, nothing in the app (budget guard included) writes this switch.

Slack: the card is posted only when the support Slack console is already configured (the same `SLACK_*` and `SUPPORT_SLACK_*` settings). Without them suggestions are still stored. The card goes to the channel in `runtimeSwitches/feedback.slackChannelId` (#feature-request), never to the support channel; with no valid id it is skipped. Since 03-12-26 (Or) it carries the suggestion text as written, but still no name, email or account id; the privacy policy says so.

## What a suggestion goes through

`POST /api/feedback` (operation `feedback.submit`, `src/lib/security/operations.ts`): same origin, optional sign-in, restricted and suspended accounts refused, reCAPTCHA action `feedback_submit` (fails closed when the provider is down), then validation, then the budgets.

| Limit | Signed-in account | Guest (per client address) |
| --- | --- | --- |
| per 10 minutes | 3 | 2 |
| per day | 10 | 5 |
| site-wide | 100 accepted per hour, for everyone (`FEEDBACK_SITE_HOURLY_LIMIT` in `src/lib/feedback/service.ts`) | |

Budgets are spent only for requests that passed validation. Text is 10 to 2,000 characters, JSON body at most 8 KB, a honeypot field `website` must be empty, `page` is a pathname only. An identical retry (same client UUID and text) stores nothing new and returns 200; the same text again from the same author (account, or address for guests) is refused with 409 `DUPLICATE`.

## Data kept

Collection `productFeedback/{client UUID}`, Admin SDK only (client rules deny everything):

- `text` (raw suggestion), `textDigest`, `kind` (`feature`), `page`, `language` (`he` or `en`), `status` (`new`)
- `author`: `{ uid | null, kind: 'account' | 'guest' }`. No name.
- `notify`: `{ optedIn: true, email }`, present only when the person ticked "update me by email".
- `consent`: `{ version, at }`, the version of the consent line shown (`src/lib/feedback/shared.ts`).
- `createdAt`, `updatedAt`, `expiresAt` (18 months after creation).

- `authorHash`: sha256 of the account id, or of the guest's address (the address itself is never stored). Used only to count one supporter per author per backlog item.
- Added by triage: `triage`, `backlogItemId`, `status` (`triaged` or `linked`), or `triageSkipped: { reason, at }` when triage could not run.

Support collections written in the same transaction: `productFeedbackDigests/{hash}` (duplicate detection: a hash of author and normalised text, with its own `expiresAt`; the address is never stored), `productFeedbackLimits/site-hour` (the hourly counter), one `supportSlackOutbox` job of type `feedback` (only when Slack is configured) and one of type `feedbackTriage` (always).

Retention: raw text for 18 months, enforced by Firestore TTL policies on `productFeedback.expiresAt` and `productFeedbackDigests.expiresAt` (see "Firestore resources" below). Account deletion: the site has no account deletion path yet (`docs/legal-data-audit.md`), so `eraseAccountFeedback(uid)` in `src/lib/feedback/service.ts` is ready but not wired. When a deletion or data-erasure path is built it must call it. It deletes the account's suggestions (text, notify email, author id), their digests and their supporter markers; the anonymous demand counters stay.

## Triage and linking (Phase 3)

Stage 1 of plan 6.1, in `src/lib/feedback/triage.ts`. No new scheduler job, no new infrastructure: the `feedbackTriage` job is written to the existing `supportSlackOutbox` in the same transaction as the suggestion, kicked after the response and picked up by the existing one-minute sweep if the kick was lost. It runs with or without Slack configured (every other job type still waits for Slack).

1. Only a suggestion in status `new` is processed, so a repeated job does nothing.
2. Gates, in order: Vertex configured, `featureEnabled('ai')` (the budget guard turns this switch off, so it covers the billing guard), then the site-wide budget `ai.feedbackTriage` (30 per hour, 150 per day, `GLOBAL_BUDGET_AI_FEEDBACK_TRIAGE_HOURLY` and `_DAILY` override). If any gate says no, or the model call fails, or its output is invalid, the status stays `new`, `triageSkipped` records why, and the job ends (it is not retried; Claude's curation pass reads `new` items by hand). Only Firestore errors are retried, with the outbox backoff.
3. The model is called only through `generateWithVertex` (model unchanged). Same injection-safe pattern as `support/ai-triage.ts`: the suggestion is inside `<untrusted_suggestion>` and the open backlog list inside `<backlog_items>`, both with the delimiter stripped from their text; the system rule says both blocks are data; strict JSON schema; enum validation (a value outside the enums rejects the whole output); length clamps. Input is the suggestion plus at most 50 open items (status candidate, proposed, approved, building or parked; highest demand first): id, title he/en, one-line summary.
4. Output: `category` (profile, projects, proposals, messaging, billing, search, notifications, integrations, other), `flags` (`abusive`, `contains_personal_data`, `not_a_feature`), `title` and `summary` as `{he, en}` written by the model (never verbatim), `matchItemId`, `confidence` 0..1. `matchItemId` is kept only if it is one of the offered ids. A title or summary containing an email, link, phone-like number or a long verbatim piece of the visitor's text adds `contains_personal_data` regardless of the model.
5. Stored under `productFeedback.triage` with `model` and `at`. Then, in one transaction:
   - any flag: status `triaged`, nothing linked, no backlog item, no demand.
   - match offered, confidence at least `FEEDBACK_MATCH_THRESHOLD` (0.75, `src/lib/feedback/shared.ts`) and the item still open: status `linked`, `backlogItemId` set, `demand.total` plus one unless this author already supports the item (`demand.members` plus one only for `author.kind === 'member'`, which is not produced yet).
   - otherwise: a new `productBacklog` item with status `candidate`, built from the AI title and summary, `effort` unset, `demand` 1; the suggestion is `linked` to it.

## Backlog schema (`productBacklog/{id}`, Admin SDK only)

`title` and `summary` as `{he, en}` (AI-written, never user text); `category`; `status` (`candidate`, `proposed`, `approved`, `building`, `shipped`, `declined`, `parked`); `effort` (absent until Claude sizes it: `{ size: 'S'|'M'|'L'|'XL', rationale, areas, estimatedBy, at }`); `demand` `{ total, members, lastAt }`; `risk` (list); `approval`, `pr`, `changelogEntryId` for Phase 4; `createdAt`, `updatedAt`. Supporter markers live in `productBacklogSupporters/{hash of item and author hash}` (`itemId`, `at`, `kind`): one per author per item, which keeps demand at one vote per author. The Slack card is unchanged (no category or link: it is posted independently of triage and has no stored message to update).

## Firestore resources (apply by hand, then Terraform adopts them)

Declared in `infra/terraform/main.tf` (`google_firestore_index.product_backlog_status_effort`, `google_firestore_field.product_feedback_expiry`, `google_firestore_field.product_feedback_digest_expiry`) with import blocks in `imports.tf`. To create them before the Terraform apply (project `freelance-514118`, database `(default)`):

```
gcloud firestore indexes composite create --project=freelance-514118 --database='(default)' \
  --collection-group=productBacklog --query-scope=collection \
  --field-config=field-path=status,order=ascending --field-config=field-path=effort.size,order=ascending
gcloud firestore fields ttls update expiresAt --project=freelance-514118 --database='(default)' \
  --collection-group=productFeedback --enable-ttl
gcloud firestore fields ttls update expiresAt --project=freelance-514118 --database='(default)' \
  --collection-group=productFeedbackDigests --enable-ttl
```

The two TTL fields are imported unconditionally. The index gets a generated id: read it with `gcloud firestore indexes composite list --project=freelance-514118 --database='(default)'` (last path segment of the `productBacklog` entry) and pass it as `-var product_backlog_index_id=<id>` for the first plan so it is adopted instead of recreated. Nothing in the app needs the index yet; it serves the backlog ordering of Phase 3's artifact.

## The Slack card

Plan 5.5 says nothing identifying leaves the private collections, so the card has no suggestion text either: a short id (first 8 characters), kind, signed in or guest, language, length, and the Firestore path to read the full text. No email, name or account id.

## Draft privacy paragraph (awaiting Or's approval)

Not published. It is not in the live legal pages; wording, date and placement are Or's call (decision D8).

> **הצעות לשיפור האתר.** כשאתם שולחים לנו הצעה לפיצ׳ר דרך צ׳אט התמיכה, אנחנו שומרים את תוכן ההצעה, ואם אתם מחוברים גם את מזהה החשבון שלכם. אם בחרתם לקבל עדכון כשההצעה עולה לאוויר, אנחנו שומרים גם את כתובת המייל שהזנתם, ומשתמשים בה רק לעדכון הזה. המטרה היא שיפור המוצר: הצוות קורא את ההצעות, ייתכן שנעזר בכלי בינה מלאכותית כדי לסווג אותן ולסכם אותן בלי פרטים מזהים, ונשתמש בסיכומים כדי לתעדף מה לבנות. הודעה על ההצעה, בלי תוכן ההצעה ובלי פרטים מזהים, נשלחת לצוות דרך Slack. השירותים שמעבדים את המידע בשמנו הם אלה שכבר מפורטים במדיניות זו (Google Cloud ו־Slack). את הטקסט הגולמי של ההצעה אנחנו שומרים עד 18 חודשים, ואחר כך הוא נמחק; הסיכומים נטולי הפרטים המזהים עשויים להישמר. מומלץ לא לכלול בהצעה פרטים אישיים או רגישים. אפשר לבקש עיון במידע או מחיקתו בפנייה אלינו.

# External listings

Freelance-style listings that other sites publish for reuse (slice 1 and 2 cover one source, `drushimavodot`) are fetched on a schedule, classified by the site's model, checked against a fixed decision table, and kept as `externalProjects` documents. They are shown beside our own projects with a link to the original. Plan: `07-12-26-External-Projects-Aggregation.md`; briefs: `08-12-26-External-Listings-Slice-1-Brief.md` and `...-Slice-2-Brief.md`. Nothing is visible to visitors yet: this document describes the dark state and how Or lights it.

Everything is general except `src/lib/external/sources/drushimavodot.ts`. The run is `runSource` in `src/lib/external/run.ts`; the Scheduler route, the script's `--commit` and the tests all call it with different effects.

## The four dark guards

Each one holds on its own and has its own test:

1. **Runtime switch.** `runtimeSwitches/externalListings` must have the boolean `enabled: true`. It is opt-in like `feedback`: a missing or unreadable document, or anything but `true`, is off. Off means the ingest route answers 200 `{ skipped: 'switch-off' }` and the reader returns no listings.
2. **Source flag.** Nothing is fetched unless `externalSources/<id>` exists with `enabled: true` (also not paused, and not before `nextDueAt`). `runSource` skips with `source-missing`, `disabled`, `paused` or `not-due`.
3. **Scheduler route.** `POST /api/maintenance/external-listings` (operation `external.ingest`) answers 503 `EXTERNAL_INGEST_NOT_CONFIGURED` until the environment variable `EXTERNAL_INGEST_SCHEDULER_EMAIL` names the service account of a Cloud Scheduler job. Only Or sets it.
4. **No reader import.** The reader (`src/lib/external/public.ts`) is a library function; no page, component or MCP tool imports it yet (slice 3).

The takedown report route (`POST /api/external/report`) is deliberately not behind any of these: a takedown must work whatever the switch says.

## Switching it on, in order

Or does these in this order; nothing here is done by the code.

1. Run the classifier eval against the real model: `external:eval` (see below) and read the numbers. It must pass before anything is published unattended.
2. Create and enable the source: `npm run external:review -- source drushimavodot --enable --project <id> --commit --actor <name>`.
3. First run by hand, dry then real: `npm run external:ingest -- drushimavodot --classify` (needs `VERTEX_MODEL_ID` and `GOOGLE_CLOUD_PROJECT`), then `npm run external:ingest -- drushimavodot --commit --project <id> --actor <name>`. Everything lands as `held`: with auto-publish off, row 9 of the decision table holds every good listing as `review-required`.
4. Review the held listings: `external:review list`, then `approve` (see below). Auto-publish stays off until at least 25 listings are reviewed and a stored eval for the current prompt version meets the thresholds (`source <id> --auto-publish on` refuses otherwise).
5. Create the Cloud Scheduler job (every 10 minutes: the route skips sources that are `not-due`, so the cadence is the source's own interval, the licence floor unless `source <id> --cadence` sets a slower one; set the attempt deadline to at least 300 seconds, because a run is capped at 150 seconds from its start and the pull and the sweep come on top, and the Scheduler default is 180) and set `EXTERNAL_INGEST_SCHEDULER_EMAIL` (guard 3), and create the `runtimeSwitches/externalListings` document with `enabled: true` (guard 1).
6. Later, slice 3 adds the pages that import the reader (guard 4).

To stop: set the switch to `enabled: false`, or `source <id> --disable`, or `source <id> --pause manual`. Instances notice the switch within 30 seconds.

## Data kept

All collections are written by the Admin SDK only.

- `externalProjects/{id}`: one listing per source and external id: public text (title, organisation, location, a scrubbed verbatim excerpt), `sourceUrl`, status (`held`, `active`, `expired`, `removed`, `claimed`), the stored classification (prompt version, model, answers, confidence), hold reasons, review mark, content hash and fingerprint. No contact details: emails, phones, links and handles are scrubbed before storage.
- `externalSources/{id}`: `enabled`, pause reason, failure count, lease, `nextDueAt`, last complete count, `trust` (reviewed count, `autoPublish`), `eval`, `lastRun` counts, attribution.
- `externalRuns/{id}`: counts and token totals of each run. No listing text.
- **Pay** is shown only when every figure the source published is at or above the source's `monthlyPayFloor` (DrushimAvodot 3000): the feed mixes hourly and per-job rates into its salary field, so a lower figure is dropped, never shown as "per month". The listing itself is kept; the dry-run report counts the dropped figures as `payDropped`.
- `externalSuppressions/{id}`: id, source, reason (`rejected`, `takedown`, `claimed`), time and who. A suppression blocks any later write of that listing and is not swept.
- `externalReports/{id}`: slug, kind (`removal`, `claim`, `correction`), the reporter's message and optional contact as typed, status.
- `securityAuditEvents`: one record per committed review action (`actorUid: script:<actor>`).

Retention (the sweep at the end of every run, `src/lib/external/store.ts`):

| Kept | For |
| --- | --- |
| Listings | until they end (expired, removed) plus 14 days |
| Runs | 90 days |
| Reports | 12 months |

A listing's own expiry is the feed's expiry, never later than 30 days after we first saw it. The sweep needs the run to execute; no Firestore TTL policy exists yet.

## Takedown

`POST /api/external/report` (operation `externalProject.report`): guests allowed, human check `external_report`, per-address limits of 3 per 10 minutes and 10 per day for the anonymous bucket. Body: `slug` (`ext:<source>:<id>`), `kind` (`removal`, `claim`, `correction`), `message` (10 to 1000 characters), optional `contact`, honeypot `website`.

- The answer is always 200 `{ ok: true }` for a well-formed request, whether or not the slug exists, so it cannot be used to probe. Malformed is 400; a store failure is 503.
- A `removal` report removes the listing at once: status `removed`, title, organisation, location, excerpt and link blanked, the id and hashes kept, a `takedown` suppression written, the public cache dropped immediately. `claim` and `correction` are stored for a person.
- **Way back from a report takedown.** One guest report removes a listing at once, by design (it fails closed). If the report was wrong, `review.ts restore <slug> --commit --actor <name>` removes the suppression and deletes the blanked shell; the listing returns on the next run if it is still in the feed.
- Circuit breaker: removal reports about three distinct existing listings of one source in 24 hours pause that source (`pausedReason: 'reports'`) and log `external_reports_circuit_open`. Reports about unknown slugs, `claim` and `correction` reports, and repeats about one listing are stored for the reviewer but never count. Residual risk: the slugs are public, so someone with three real ones can still trip it; `source <id> --resume` clears it after a person has looked, and the ERROR line makes it visible.
- No email, no Slack message, nobody is contacted. Reports are read with `external:review reports` and closed with `resolve-report`.

## The decision table

`decide()` in `src/lib/external/decide.ts`, first matching row wins. Pure; the run and the eval both call it. `skip` writes nothing, `reject` writes a `rejected` suppression and no listing.

| Row | Condition | Result |
| --- | --- | --- |
| 1 | the listing is suppressed | skip |
| 2 | no classification | held: `classification-failed` after 3 failed attempts, else `unclassified` |
| 3 | a flag among `discriminatory`, `scam`, `adult_or_illegal`, `cv_pool`, `spam` | reject |
| 4 | kind is not `freelance`, `contract` or `project` | held: `kind-mismatch` |
| 5 | category is `none` | held: `out-of-scope` |
| 6 | market is not `israel` | held: `market-not-israel` |
| 7 | the recipient is not named | held: `anonymous-recipient` |
| 8 | flag `personal_data` or `other_concern` (`flagged`), or confidence below 0.8 (`low-confidence`) | held with those reasons |
| 9 | the source is paused, or auto-publish is off and no person has reviewed the listing | held: `review-required` |
| 10 | otherwise | active |

A human mark (row 9) survives a content change only while rows 1 to 8 still pass. Prefilter holds appear as `prefilter:<reason>`. The review tool can release only `review-required`, `low-confidence` and `flagged` (`REVIEW_APPROVABLE`); every other hold encodes a rule and stays until the facts change.

## Scripts

All four run with `node --experimental-transform-types`; the npm names are `external:ingest`, `external:review` and `external:eval`. A script checks every argument before any network or Firestore access and exits 2 on a bad one. Authenticate first (`gcp-auth`) for anything that writes.

### `scripts/external/ingest.ts`

`ingest.ts <source> [--out <file>] [--classify]` is the dry run and writes to no store. It fetches, normalises, prefilters and prints the report (counts, the expiry plan, 30 sample cards). `--out <file>` also writes the report there and refuses any path inside the repository. `--classify` additionally calls the model for up to 60 candidates and prints, per outcome and per hold reason, what the decision would be (auto-publish assumed on); it needs `VERTEX_MODEL_ID` and `GOOGLE_CLOUD_PROJECT` and is refused without them.

`ingest.ts <source> --commit --project <gcp-project-id> --actor <name>` is the same `runSource` the route runs, with real effects, owner `script:<actor>`. It needs `--project` and `--actor` (letters, digits, `.`, `_`, `-`, `@`), `VERTEX_MODEL_ID` and `GOOGLE_CLOUD_PROJECT`, and `externalSources/<id>` with `enabled: true`; otherwise it exits 2 and says to run `review.ts source <id> --enable`. `--classify` and `--out` are not allowed with it. Output is one counts-only JSON line per log entry and a final `external_run_summary` line. The script does not spend the shared `external.classify` budget (an operator runs it); the per-run cap of 60 model calls still applies. The public cache refreshes by itself within two minutes.

### `scripts/external/review.ts`

`review.ts <subcommand> --project <gcp-project-id> [--source <id>] [--commit --actor <name>]`. Dry run unless `--commit --actor <name>`; a commit writes an audit record in the same transaction. `list` and `reports` print to the terminal only and cannot write a file.

| Subcommand | What it does |
| --- | --- |
| `list [--status held\|active] [--reason <code>] [--audit]` | listings for review; `--audit` shows the auto-published sample waiting for the weekly audit |
| `approve <slug...>` | publish held listings whose holds are all approvable; counts toward `trust.reviewed` |
| `reject <slug...>` | suppress and delete |
| `restore <slug>` | remove the suppression and delete a blanked takedown shell, so the listing starts clean; it returns on the next run if still in the feed |
| `remove <slug> --reason "..."` | take a listing down (blank text and pay, `removed`, suppression) |
| `audit <slug...> --result ok\|bad` | close the weekly audit sample: `ok` marks it; `bad` removes the listing and turns `trust.autoPublish` off in the same transaction (turning it back on stays behind the eval and 25-reviewed gate) |
| `reports` | open reports |
| `resolve-report <id> --action remove\|dismiss` | close a report, removing the listing or not |
| `stats` | counts by status, hold reason, suppression, open reports, trust, pause |
| `source <id> --enable \| --disable \| --pause <reason> \| --resume \| --reset-baseline \| --auto-publish on\|off \| --cadence <minutes>\|default` | exactly one per call; `--cadence` takes a whole number from the licence floor to 1440 (`default` clears it) and moves `nextDueAt` to the earlier of the current one and the last complete pull plus the new gap; `stats` prints the effective cadence and `visibleUntil`; `--reset-baseline` clears `lastCompleteCount` (see `external_source_shrink`); pause reasons are `failures`, `reports`, `source-refused`, `licence-invalid`, `manual` |

`--auto-publish on` is refused unless 25 listings are reviewed and the stored eval is for the current prompt version and meets the thresholds. `--project` may come from `GOOGLE_CLOUD_PROJECT`.

### `scripts/external/eval.ts`

`eval.ts [--source <id>] [--commit --project <gcp-project-id> --actor <name>]` runs the classifier over the synthetic gold set (`tests/fixtures/external/gold/gold.json`) with the real model, prints precision, market accuracy and unsafe-published counts, and exits 1 below the thresholds. It needs `VERTEX_MODEL_ID` and `GOOGLE_CLOUD_PROJECT`. `--commit` stores the result in `externalSources/<id>.eval`. It calls the real model: run it deliberately, never in CI.

## Log lines to alert on

Structured JSON lines; counts and ids only, never listing text.

| Event | Severity | Meaning |
| --- | --- | --- |
| `external_source_failed` | ERROR | a pull or run failed; the `reason` field says why (`licence-invalid`, `source-refused`, `failures`, `exception`, `sweep`, `record`, or the incomplete-pull reason). `paused: true` means the source stopped itself after five failures or a 403 or 410 |
| `external_source_shrink` | ERROR | a complete pull is suspiciously smaller than the last one; nothing was expired and the counters were not advanced. Look at the feed with the dry-run script (`external:ingest`). A real, lasting drop: `source <id> --reset-baseline --commit` (the next complete pull sets the new size and expires nothing; the one after expires what left). An outage: wait. Without the reset every later run is suspicious again and the reader hides the source once the last complete pull is older than three intervals |
| `external_parse_drop` | WARNING | more than 1% of the feed's records could not be read: the feed format may have changed |
| `external_reports_circuit_open` | ERROR | removal reports about three distinct existing listings in 24 hours paused the source; look at the reports before resuming |
| `external_listing_removed` | INFO | a takedown report removed a listing (slug, source and report id only). Not a fault; count it to see takedown volume |

Also logged, lower priority: `external_classify_failed` (model calls failed in a run), `external_item_failed` (one listing failed), `external_revalidate_failed`, `external_report_failed` and `external_ingest_failed` (route-level 503).

## Section and card (slice 3)

Where each piece is:

| Piece | File |
| --- | --- |
| Read route, signed-in, `Cache-Control: private, no-store`, `{ items, sources }` | `src/app/api/external/projects/route.ts` (operation `externalProject.list`, burst limit `external.list` 30 a minute and 120 per ten minutes) |
| Section (client; fetches once after mount; filters in the browser; 12 cards then "הצג עוד") | `src/components/external-opportunities.tsx`, pure helpers in `src/lib/external/section-model.ts` |
| Card | `src/components/external-project-card.tsx` |
| Report dialog (posts to `POST /api/external/report` with the `external_report` human check) | `src/components/external-report-dialog.tsx`, pure helpers in `src/lib/external/report-form.ts` |
| Every visible Hebrew string and every analytics id | `src/components/external-opportunities-copy.ts` |

What keeps it dark: the route answers `{ items: [], sources: [] }` while the `externalListings` switch is off, no source is live, a source is stale or its licence fails (the reader does all of that); the section renders nothing at all for an empty list, a failed fetch or a 401 (no heading, no live region); `workspace-home.tsx` adds one element, `{signedIn&&!viewingOwn&&<ExternalOpportunities/>}`, below the native list, so a guest never loads it and a crawler never sees it. The section never imports `@/lib/projects/feed`, so no counter includes it. Only the route imports the reader (isolation test).

Seeing it locally with synthetic data: the section accepts an `initialData` prop and skips the fetch. Render `<ExternalOpportunities initialData={{ items, sources }} />` in a throwaway page (not committed) with invented listings; the mock-ups of this slice were made that way. Never put real feed text in a repository.

**The Hebrew copy is a draft until Or approves it.** The file header says so. It uses the plan's sentences verbatim; the terms and privacy sentences are Or's and are not written there.

## Deliberately not built

- Navigation, landing page, footer, sitemap, `llms`, JSON-LD and MCP entries for the section (the section is only in the signed-in workspace).
- MCP tools for external listings.
- The Cloud Scheduler job, Terraform, secrets and environment variables, including `EXTERNAL_INGEST_SCHEDULER_EMAIL`.
- Firestore rules, composite indexes and TTL policies for the new collections.
- Terms and privacy text for the section.
- Any email or Slack message, to the source, to a reporter or to the team (Or, 08-12-26: nobody is contacted).
- AI-written summaries: the card shows the source's own text, scrubbed, as an excerpt.
- A second source.

## Pull cadence

The licence fixes a floor (`minIntervalMinutes`, 60 for DrushimAvodot, whose terms recommend one pull an hour). An operator may set a slower cadence per source with `source <id> --cadence <minutes>` (stored as `pollEveryMinutes` on `externalSources/<id>`; never read from the feed or the model). A missing, non-integer, below-floor or above-1440 value means the floor, so a bad value fails towards the faster, compliant cadence.

- After a complete pull the next one is due `max(floor, cadence - 5 min)` after the run start. The 5 minute slack lets a fixed-time Scheduler tick (every 10 minutes) run on time the next day instead of being skipped a few seconds early and drifting 10 minutes later each day. It must stay below the tick interval, and the gap never goes under the floor.
- Retries stay on the floor, whatever the cadence: the failure backoff (2 h, 4 h, 6 h cap), the retry after a suspicious shrink, and unfinished work (a listing deferred by the 60-call cap or held `unclassified` with model attempts left). An item whose processing threw (a Firestore error on one listing, `summary.itemFailures`) also retries at the floor. Once `CLASSIFICATION_ATTEMPTS` is used the listing is `classification-failed` and no longer counts.
- The reader hides a source whose last complete pull is older than `cadence + 2 x floor` (`staleAfterMs`): 180 minutes at the default, 1560 minutes (26 h) at 1440. A job that left the feed must not be shown, so past that window the section hides itself. At a daily cadence a closed job can stay on a card for up to a day.

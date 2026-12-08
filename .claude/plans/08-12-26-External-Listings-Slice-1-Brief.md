# Brief for the coding thread: external listings, slice 1 (WP1a, WP2, WP3c)

Written 08-12-26 by the planning thread (coordinator and plan validator). The plan is `07-12-26-External-Projects-Aggregation.md` (PR #103, branch `claude/project-thread-lx59rw`, also copied to `/mnt/project-files/plans/`). This file turns three of its work packages into one buildable slice. If this brief and the plan differ, this brief wins for slice 1, and section 23 of the plan says why.

## 0. Authority and what changed

- Or, 08-12-26 08:22: "i don't want any email sent just get the job done if its allowed". So nobody is emailed (the DrushimAvodot email of D16 is withdrawn), and the first source is used strictly under its own published terms (section 4 below). Nothing in this slice needs anyone's permission.
- Slice 1 is **library code, one adapter and a dry-run script**. It writes nothing to Firestore, adds no route, no page, no MCP tool, no scheduler job, no secret and no Terraform. Slices 2 and 3 (store, classification, publish, takedown, reader, UI) follow in later threads once this PR is reviewed.
- Project rules that apply: general, source-agnostic code (the only source-specific file is the adapter); no model change (none is used here); no deploy file, Terraform or secret; own URLs from `SITE_URL` / `absoluteUrl` in `src/lib/seo/site.ts`, never a hard-coded address of ours; do not use `git checkout` to undo changes; commit only your own work; fetch `main` before pushing, because it moves fast.
- `AGENTS.md` warns that this Next.js differs from older versions. Slice 1 touches no route or page, so read `node_modules/next/dist/docs/` only if you end up needing it.

## 1. Read first

1. Plan sections 2 (repo today), 5 (honesty model and apply modes), 6.1 to 6.4 (policy table, licence profile, pipeline, data model), 6.7 (expiry), 7 (what is held), 10 (the WP rows) and decisions D2, D3, D9, D13 in section 13.
2. Code to reuse or extend: `src/lib/imports/safe-fetch.ts`, `src/lib/imports/host-throttle.ts`, `src/lib/imports/errors.ts`, `src/lib/security/html-text.ts` (`untrustedHtmlToText`), `tests/html-parser-hardening.test.mjs` (the hostile-input style), `docs/xplace-import.md`.
3. Test conventions: `package.json` (`node --experimental-transform-types --experimental-test-module-mocks --test tests/*.test.mjs`), one test file per area, no network in tests, fixtures under `tests/fixtures/`.

## 2. What to build

Put everything under `src/lib/external/` unless a path is given.

1. **`types.ts`**: `ExternalProject` (public shape, `origin: 'external'` discriminant, `slug` prefixed `ext:`, not assignable to `Project`), `ExternalCandidate` (what the prefilter emits before any classification; `summaryHe` is optional, since this source has none and `excerpt` carries the verbatim text), `ExternalSourceId`, and the enums of plan section 6.4: `market` (`israel` | `abroad` | `unclear`), `workMode`, `applyMode`, `employmentKind`, `status`. Include a type-level test or a `// @ts-expect-error` check that an `ExternalProject` cannot be passed where a `Project` is expected.
2. **`policy.ts`**: `BLOCKED_SOURCES` and `APPROVAL_REQUIRED_SOURCES` exactly as plan section 6.2 lists them (each entry with its hosts and a one-line reason), `hostPolicy(host)` that returns `blocked` | `approval-required` | `allowed`, and the origin policy table of plan section 6.1 as data with a test per surface. Match hosts by dot-boundary suffix (`host === entry || host.endsWith('.' + entry)`, lower-cased, no port, no credentials), which needs no public-suffix list: a subdomain of a blocked host is blocked, while `drushimavodot.co.il`, `notdrushim.co.il` and `drushim.co.il.evil.example` are not mistaken for `drushim.co.il`.
3. **`licence.ts` and `registry.ts`**: the `SourceLicence` and `SourceAdapter` types of plan section 6.2 and a registry. Registry tests fail when an adapter lacks `evidenceUrl`, has `checkedOn` older than 90 days, lists a blocked host (or an approval-required host without a valid approval) in its allow-list, uses basis `owner-approved-minimal` without an approval record, or is `vendor-licence` without an original-source mapping.
4. **Safe fetch, generalised**: extend `src/lib/imports/safe-fetch.ts` (or extract a shared core) so the host allow-list and the accepted content type are parameters, add a JSON variant, and keep `safeFetchHtml` behaving exactly as today for XPlace (its tests stay green). Keep https only, manual redirects re-validated on each hop, 2 MB cap, 12 s timeout, one `acquireHostSlot` per request. Honest `User-Agent` (`FreelancePlaceListings/1.0 (+<SITE_URL>)`). It must refuse every host that `hostPolicy` does not call `allowed`, whatever an adapter declares.
5. **Pipeline pieces, pure functions**: `scrub.ts` (plain text only; remove emails, Israeli and international phone numbers in the usual spellings, URLs, social handles and chat links; remove control characters and bidi override or isolate characters U+202A to U+202E and U+2066 to U+2069; cap lengths; keep line breaks, normalised to `\n`, no more than one blank line in a row), `normalise.ts` (strict per-field schema with zod, which is already a dependency; canonical https URL on an allowed host; content hash), `prefilter.ts` (deterministic, with a stable machine-readable **reason** for every drop or hold, listed in section 3 below), `dedupe.ts` (key `(sourceId, externalId)`; cross-source fingerprint from normalised title and organisation).
6. **`sources/drushimavodot.ts`**: the adapter and its licence profile (section 3).
7. **`scripts/external/ingest.ts`** and `package.json` entries `"external:ingest"` and `"test:external"` (pattern of the headhunter scripts): `node --experimental-transform-types scripts/external/ingest.ts drushimavodot [--out <file>]`. In this slice it is **dry-run only**: fetch, normalise, prefilter, print the report (section 5) to stdout and, with `--out`, to a file that is never inside the repository tree. `--commit` exits with "not available in slice 1".

## 3. The DrushimAvodot adapter

**Where the rights come from.** The feed's own OpenAPI description (`https://www.drushimavodot.co.il/api/jobs/openapi.json`, title "פיד המשרות לשותפים", no key, no registration, read on 08-12-26) states the terms of use. Use the feed and nothing else on that site, never a page. Copy the evidence text into the licence profile (`evidenceUrl`, `checkedOn: 2026-12-08`).

| Stated term (paraphrased) | What the code does |
|---|---|
| Every job is shown with a link to its `url`; the application happens on DrushimAvodot | Store `sourceUrl` = the `url` exactly as given, including its `utm_source=partner&utm_medium=jobs_feed` query. `applyMode: 'external-link'`. Later, the card link uses `rel="noopener"` and **not** `noreferrer`, so the operator sees where the traffic comes from (slice 3) |
| The source is named on the page, from the `attribution` object returned in every response | Keep `{ name, url }` from the latest response on the source record, and render from it (slice 3). Reject a response whose `attribution` is missing or whose `url` host is not the allow-listed one |
| Body fields are plain text with line breaks, and the line breaks must be kept when displayed | `mayCacheText: true`, kept as a **verbatim** `excerpt` of at most 400 characters, cut at a word boundary, line breaks preserved. **No AI-written summary for this source** (the text is already Hebrew, and nothing in the terms covers a paraphrase). No `requirements`, `responsibilities` or `benefits` text is stored |
| No contact details in the feed | The scrubber still removes any that appear inside the text, and counts them |
| Poll about once an hour | `minIntervalMinutes: 60`; one full pull is 17 requests of 500, two seconds apart |
| A job that is no longer returned came down from the site and must not be shown | A listing is marked `expired` by the first **complete** pull that lacks it. A pull is complete only when every page was fetched without error, the pages chain through `next` until it is `null`, and the unique ids equal `total` (within a tolerance of 1% for listings that change during the pull). A partial pull expires nothing. If a complete pull returns less than half of the previous complete pull's ids, expire nothing and log an ERROR (a broken feed must not wipe the section) |

**Fetching.** `GET https://www.drushimavodot.co.il/api/jobs?limit=500`, then follow `next`. Use the `www.` host directly: the bare domain answers 307. Validate each `next` URL: same origin as the allow-listed host, path `/api/jobs`, https, no credentials; anything else aborts the pull. The allow-list is exactly `www.drushimavodot.co.il`. Hosts of `drushim.co.il` (the board that needs approval) must stay refused.

**Fields** (checked 08-12-26 against 8,451 listings; fixtures must be **synthetic**, shaped like these, and never real records): `id` (string, stable), `title`, `company` (empty string when the poster gave none, which is 69% of listings), `location` (free text, may name several places or a foreign city), `category` (Hebrew), `employment_type` (Hebrew; values seen: `משרה מלאה` 5,137, none 1,974, `משרה חלקית` 1,139, `פרילנס` 165, `משמרות` 21, `משרה זמנית` 3, `פרויקט` 1, `פרויקט זמני` 1), `experience_level`, `remote_work` (boolean, `true` on 343), `salary_min` and `salary_max` (monthly NIS, mostly absent), `tags`, `description`, `requirements`, `responsibilities`, `benefits`, `published_at`, `updated_at`, `expires_at` (always present), `url`.

**Prefilter reasons, in this order** (each listing gets exactly one outcome):

1. `expired`: `expires_at` is not in the future, or `published_at` is older than 90 days.
2. `not-freelance-type`: `employment_type` is not one of `פרילנס`, `פרויקט`, `פרויקט זמני`. Mapping: `פרילנס` to `freelance`, the two others to `project`. (Employee roles and part-time stay out, plan D2.)
3. `anonymous-recipient`: `company` is empty after scrubbing. **Held, never published** (Or's rule 3; the plan keeps it). Counted in the report.
4. `unsafe-text`: the scrubber removed more than 5 items from the excerpt text, or the title or company is empty after scrubbing.
5. `duplicate`: same `(sourceId, externalId)` or same fingerprint within the pull.
6. Otherwise `candidate`, with `employmentKind`, `organisation` (company, at most 80 characters), `workMode` (`remote` when `remote_work` is `true`, otherwise `unknown`: a missing flag does not mean on-site), `pay` (only when published, monthly NIS, never converted), `postedAt`, `expiresAt = min(expires_at, fetchedAt + 30 days)`, `marketHint: 'israel'` (the final `market` comes from the classifier in slice 2, because a few listings name a foreign city), `categoryHint` (the feed's own category string), `excerpt`, `contentHash`.

`surfaces: { feed: true, mcp: false }`. MCP stays off: the terms say nothing about delivery to members' AI clients.

## 4. Out of scope (do not build, do not stub)

Firestore collections or writes, the runtime switch, the budget key, classification or any model call, a route, a page or component, MCP, the scheduler operation, Terraform, secrets, the Job Listings API adapter (WP3b), the generic feed adapter (WP9), abroad sources, any Israeli board adapter, any email or message to anyone. Do not log or commit real feed records: fixtures are synthetic.

## 5. The dry-run report

Printed by `ingest.ts`, in plain text, no listing text beyond the 30 samples:

- pull facts: pages, listings, unique ids, `total`, whether the pull was complete, duration, requests;
- counts by `employment_type` and the outcome counts by reason of section 3;
- for the candidates: counts by `categoryHint`, remote count, age (at most 7, 30 and 90 days);
- 30 sample candidates exactly as a card would show them: title, organisation, location, work mode, kind, posted date, the first 160 characters of the excerpt, and the link;
- how many text items the scrubber removed, by type.

## 6. Tests (all offline, in `tests/external-*.test.mjs`)

Policy table per surface; blocked, approval-required and allowed hosts including look-alikes (`drushimavodot.co.il` against `drushim.co.il`, `notdrushim.co.il`, `drushim.co.il.evil.example`, a subdomain, an IP address, a port, credentials in the URL, a non-https URL); registry failure cases; safe fetch (redirect to a disallowed host is refused, 3 redirects refused, over-size body refused, wrong content type refused, XPlace behaviour unchanged); the scrubber on hostile input (HTML, scripts, bidi overrides, null bytes, a 1 MB string, phone and email spellings, Hebrew text that merely contains digits); the adapter against synthetic fixtures (each prefilter reason, `next` pointing off-host, a missing `attribution`, an incomplete pull expiring nothing, a half-size pull expiring nothing, ids unique and stable); and that `ExternalProject` is not assignable to `Project`.

## 7. Acceptance

- `npm run typecheck`, `npm test` (all of it) and `npm run test:external` pass; nothing in `src/app`, `infra/`, `.github/` or any secret or env file changed.
- A real dry run against the live feed prints the report within the polite limits above (run it once, not in a loop). Put the report summary (counts only) in the PR description.
- One PR from your own branch, ready for review, not a draft. Do not merge it. Assign and request review from `Ordavid1` as the session instructions say. Do not touch PR #103.
- When it is open, tell the planning thread (this thread's id is in your start message) so slice 2 can be briefed.

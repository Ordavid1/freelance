# Brief for the coding thread: external listings, slice 3 (WP6: the section, the card, the report dialog)

Written by the planning thread on 08-12-26 for the coding thread "Build external listings slice 1". Plan: `.claude/plans/07-12-26-External-Projects-Aggregation.md` (sections 5, 6.8 and 23). Earlier briefs: `08-12-26-External-Listings-Slice-1-Brief.md`, `08-12-26-External-Listings-Slice-2-Brief.md`. Where this brief and the plan differ, this brief wins for slice 3.

## 0. Authority and what slice 3 is

Or's rulings stand: no email of any kind from this work; no Terraform, deploy file, secret or LLM model change without Or's yes; legal copy and the final Hebrew wording are Or's; nothing is merged without Or; the section goes live only after Or has seen real cards.

Slice 3 is the first slice a person can see: one signed-in read route, the card, the section in the workspace, the report dialog, a copy module, analytics ids, docs and tests. **It stays dark.** While the `externalListings` switch is off, or no source is live, the route answers an empty list and the section renders nothing at all, so the workspace is the same as today for every user. Nothing is added to navigation, landing pages, footers, the sitemap, `llms` files, JSON-LD or the MCP server.

Not in slice 3: the Scheduler job, secrets, terms and privacy sentences (WP7, Or's), the MCP tool (WP8), notifications and digests, any change to `countAvailable`, the KPI tiles or the headhunter counters, a server-side filter parameter (the section filters the loaded list in the browser; WP8 brings its own validated input), a visible market filter row (built but hidden while every item is בישראל), skills chips (`skills` is empty for this source) and a preview mode for named users (Or decides that at go-live).

## 1. Branch and PR

Start after I confirm the slice 2 follow-up commit is in (I check it against `/mnt/project-files/external-listings/slice-2-review-08-12-26.md`). Branch `claude/external-listings-slice-3` from the head of `claude/external-listings-slice-2`; PR base is that branch (stacked, retargeted to main when #104 and #105 merge), ready for review, not merged, Or assigned, the two attribution lines at the top of the body. `src/components/workspace-home.tsx` is a large, long-lined file that other threads edit: change it by one added line, do not reformat it, and fetch main and re-check the diff right before every push.

Order of work: (1) copy module, card and section with synthetic data and tests; (2) the mock-ups of 2.1; (3) the route; (4) the report dialog; (5) analytics, docs, isolation test. Send me the mock-up paths as soon as step 2 is done, in a message, before step 3, because Or looks at them while you build.

## 2. What to build

### 2.1 Mock-ups first (real CSS, synthetic data)

Render the real components with synthetic listings (invented text only, never feed text) into a throwaway static page that loads the real workspace CSS (`src/app/studio.css`, `workspace-palette.css`, `workspace-responsive.css` and the module CSS), and screenshot it with the preinstalled Chromium at 390 px and 1440 px (deviceScaleFactor 2), in every theme the workspace has. Cases: a normal card; a long title; an English title inside the right-to-left card; a long organisation and a long location; a card with pay and one without; an excerpt with line breaks; a card with the market pill abroad (as it will look when WP11 opens); the section with 12 cards and its "show more"; the report dialog open; the empty state (which shows nothing). Save the images under `/mnt/project-files/external-listings/slice-3-mockups/` and list them in the PR body. The throwaway page is not committed.

### 2.2 The route

`GET /api/external/projects`, registry operation `externalProject.list` in `src/lib/security/operations.ts`: a signed-in session is required (a guest gets the standard 401); no membership or trial check (Or's rule: free and ungated); an in-memory burst limit in the way `feedback.ideas` has one (add the key to `burst-limit.ts` and update the registry assertions in `tests/security-policy.test.mjs`). Answer `{ items, sources }` from `listExternalProjects()` and nothing else: `items` are the public `ExternalProject` objects as the reader builds them, `sources` is `{ id, name, url }` per live source. `Cache-Control: private, no-store`. Nothing about the listings goes into logs. The switch off, a stale source or a licence problem all give `{ items: [], sources: [] }`, because the reader already does that; do not duplicate its checks. This route and the two components of 2.3 and 2.4 are the only new importers of the reader; update the isolation test's allow-list for exactly these files and no others.

### 2.3 The card, `src/components/external-project-card.tsx` (+ module CSS)

Plan section 5 is the specification; the points that bind the markup:
- Pills in the existing tag-row family: a neutral "מקור חיצוני · {sourceName}", the market pill (בישראל or מחוץ לישראל, always shown), and a work-mode chip (מרחוק, היברידי, במשרד; nothing when `unknown`). Never the red LIVE pill, never the "סוכן AI" badge.
- Title with `dir="auto"` and wrapped in `<bdi>`; organisation; location; pay as published when present (format with `Intl.NumberFormat('he-IL')`; min only, max only, a range and every period must read correctly; test them); the excerpt verbatim, keeping its line breaks (`white-space: pre-line`), rendered as a text node and never as HTML; if `summaryHe` is present, show it under the label "תקציר אוטומטי" (the type carries it for a later source).
- Dates: "פורסם {relative}" from `postedAt` and "נאסף {date}" from `fetchedAt` (the collection date must be visible, plan 5.3).
- One button, "לפרטים באתר המקור": an `<a>` to `sourceUrl`, `target="_blank"`, `rel="noopener noreferrer nofollow"`, an accessible name that says it opens a new tab. The card renders only when the URL parses and its protocol is `https:`; otherwise it is skipped.
- The plain disclosure sentence of plan 5.4 on every card, and the link "המודעה שלך? בקשת הסרה או שיוך לחשבון" that opens the dialog of 2.5.
- Never on the card: a proposal counter, client history, a bid or message control, a save control, a logo, a personal name, a contact detail, an apply form of our own.

### 2.4 The section, `src/components/external-opportunities.tsx`

A client component rendered from `workspace-home.tsx` by one added line, only for a signed-in session and only on the view that shows the project feed (the mock-ups of 2.1 settle the exact place; the default is below the native list, never in the personal home tiles). It fetches once after mount (`credentials: 'same-origin'`, `cache: 'no-store'`, an abort signal, the pattern of `feedback-ideas.tsx`) and never on the server, so nothing reaches a crawler or the page's server-rendered markup. Any failure, an empty list or `items: []` renders nothing: no heading, no placeholder, no live-region message.

With items: the heading "הזדמנויות מהרשת" (tentative, Or's) and one intro line saying these are listings from other sites; chips for work mode and category built from the loaded items, filtering in the browser over the stored enums; the market chip row exists but is hidden while every item is בישראל (a test shows it appears when one item says abroad); 12 cards first and a "הצג עוד" button for the rest (at most 120 arrive); a footer line naming each live source with a link to its own site from `sources` (`rel="noopener noreferrer nofollow"`). The section never imports `@/lib/projects/feed`, so the counters cannot include it; the "פרויקטים זמינים" figure and every KPI stay as they are.

### 2.5 The report dialog, `src/components/external-report-dialog.tsx`

Posts to the slice 2 route `POST /api/external/report` with `humanCheckHeaders('external_report')` (`@/lib/security/human-token-client`). Fields: kind (removal, claim for "שיוך לחשבון", correction), a message of 10 to 1,000 characters with a counter, an optional contact of at most 200 characters, and the honeypot input named `website` (empty, visually hidden, `tabIndex={-1}`, `autoComplete="off"`, `aria-hidden`). Client validation mirrors the server limits and the form never reveals whether a slug exists: every 200 shows the same confirmation. Plain Hebrew for a network failure, a 429 and a human-check failure. One line states what happens to the message and the contact (draft wording, Or approves). Keyboard and screen reader behaviour: focus moves to the dialog heading on open, stays inside it, Escape and the close button end it, focus returns to the link that opened it, the result is announced in a polite live region.

### 2.6 Copy, analytics, docs

- **Copy.** Every visible Hebrew string lives in one file, `src/components/external-opportunities-copy.ts`, with a header comment "DRAFT: Or approves this wording before the switch is turned on". Use the plan's sentences from section 5 and 6.8 verbatim as the drafts. The terms and privacy sentences are not written here.
- **Analytics.** The existing generic `ui_click` with a stable `data-analytics-id` per control: `external-open-<sourceId>` on the source button, `external-report-open-<sourceId>`, `external-report-send`, `external-show-more`. No new event family, no listing text, title or slug in any attribute that reaches analytics. Add the ids to `docs/analytics.md`.
- **Docs.** A "Section and card" part in `docs/external-listings.md`: where each piece is, what keeps it dark, how a developer sees it locally with synthetic data, and the rule that the copy is draft until Or approves it.

## 3. Facts the UI relies on

The public item is `ExternalProject` (`src/lib/external/types.ts`): `slug`, `sourceId`, `sourceName`, `sourceUrl`, `title`, `organisation`, `location`, `market` (`israel` or `abroad`), `workMode`, `applyMode`, `employmentKind`, `category` (a platform slug), `skills` (empty), `pay?`, `excerpt?` (at most 400 characters, scrubbed on the server), `summaryHe?`, `postedAt`, `fetchedAt`, `expiresAt`. The reader sorts newest first and caps at 120. Dates are epoch milliseconds. For DrushimAvodot every item is בישראל and has an excerpt, no `summaryHe` and no `skills`.

## 4. Tests (all offline)

- **Card.** Static markup (`renderToStaticMarkup`, the pattern of `tests/headhunter-ui.test.mjs` and `tests/helpers/load-ts.mjs`): every required element is present; none of the forbidden ones is (no LIVE, no "סוכן AI", no counter, no form); link attributes exactly as 2.3; `dir="auto"` and `bdi`; a non-https `sourceUrl` renders no card; pay formats; line breaks survive; markup in an excerpt is escaped.
- **Section.** An empty list, a failed fetch and a missing session each render nothing; the market chip row is hidden for all-Israel and shown with an abroad item; "show more" reveals the rest; the section module does not import `@/lib/projects/feed`.
- **Route.** A guest, a request with no session cookie and one with an expired or invalid session each get the standard 401; a signed-in user gets `{ items, sources }` with the no-store header; the switch off gives empty lists; the response keys are exactly the public ones (deep scan: no hold reason, hash, fingerprint, classification, audit mark); the registry and burst-limit tests are updated; no listing text in the logs.
- **Report dialog.** Validation messages; the honeypot is present, hidden and empty; the request shape and headers with a mocked `fetch`; the same confirmation on every 200; the 429 and failure messages.
- **Isolation.** The grep-style test's allow-list names the route and the two components, and still fails for any other importer of the reader; `workspace-home.tsx` imports only the section component.
- **Dark.** With the switch off, a render of the workspace path shows no trace of the section.

## 5. Acceptance

Typecheck and the full test run clean; no new dependency; no Terraform, deploy file, secret or model change; no email; nothing merged. The PR body lists the mock-up paths, every deviation from this brief, and what still waits for Or (copy approval, the legal sentences, the Scheduler job, the real-model eval, the first 25 cards, the switch). Report to the planning thread when the PR is open.

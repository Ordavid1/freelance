# External projects aggregation: research and plan (07-12-26)

Status: **research and design only. Nothing is implemented; no code, deploy file, Terraform, secret or LLM model was touched.** Owner thread: "Research an agent that aggregates open projects from other boards". Decisions for Or are in section 13, each with a recommended default, so work can start on the defaults.

Evidence labels: **[V]** I read the primary page or ran the call myself on 07-12-26 (listed in section 14). **[S]** secondary source (law-firm article, price catalogue, search snippet). **[I]** my inference or estimate. **[U]** not verified, do not rely on it.

Execution model (project rules): this thread coordinates and validates the plan at high reasoning; medium-reasoning sub-threads write the code, one work package each (section 10). Classification uses whatever `VERTEX_MODEL_ID` already says; no model change is proposed. Anything that touches Terraform, deploy files, secrets or legal wording waits for Or (section 13).

## 1. Recommendation in one page

**The ask.** A system that keeps fetching freelance and project-based positions from open boards (Drushim "and others", college boards, listing boards) and publishes each one as a project card, because the platform does not have enough open projects.

**What I found.**

1. The boards Or named cannot be used the way the ask assumes. Drushim and AllJobs forbid automated collection and republishing in their terms, with liquidated damages per violation; JobMaster and JobNet forbid copying and republishing, and JobNet any systematic collection. AllJobs' operator owns XPlace, our direct competitor (section 3.1, [V]). The 18-11-26 decision (no third-party XPlace import, no cold email to publishers) already points the same way.
2. Israeli case law is friendlier than the terms. Two first-instance rulings from 2010, both won by AllJobs' operator as the aggregator, held that the raw facts of job ads are not protected, that naming the source avoids passing-off, and that site terms cannot stop the copying of unprotected facts: *Maariv v. All U Need* (Tel Aviv District Court, [V]) and *JobMaster and Drushim v. All U Need* (Central District Court, between competing job boards, [S] since I read only a news summary). Limits: first instance, 2010, no appeal history or later case law found [U], privacy duties for personal data in ads were not in issue, and a commentator criticises the second ruling (section 4). It is a reason to prefer facts over text and to credit the source, not a licence to scrape.
3. The sources that *do* grant syndication rights (Jobicy, Himalayas, We Work Remotely) are English, mostly remote, mostly full-time employee roles. Measured today: about 35 contract roles a week from Jobicy that an Israel-based freelancer could plausibly take, plus a stock of about 540 worldwide-contractor listings on Himalayas (section 3.4, [V]). That is real but modest, and it is not Israeli client demand.
4. Nothing external can give freelancers a place to *apply inside* the platform. Only listings published by the publisher (or claimed by them) can.

**What I recommend.**

- **Track A, licensed external listings (small, safe, measured).** A source-adapter framework in which every source carries a machine-checked licence profile and unlicensed sources are blocked in code. MVP: two sources with explicit terms (Jobicy, Himalayas). Listings live in their own collection and appear as clearly labelled link-out cards in their own section ("הזדמנויות מהרשת"); they are not counted as projects, not indexed, and have no proposal flow. A scheduled job fetches, scrubs, de-duplicates, classifies with the existing `generateWithVertex`, and publishes or holds. It ships dark behind an opt-in runtime switch. Expected LLM cost is single-digit dollars a month (section 8).
- **Track B, publisher-side supply (where native demand comes from).** Claim-a-listing, partner and agency feeds through the existing headhunter accounts, and post-once-from-a-link (extends the XPlace link import). These produce native projects freelancers can apply to in-platform. Start the cheap parts in parallel with Track A.
- **Not recommended:** scraping Drushim, AllJobs, JobMaster, JobNet, XPlace, LinkedIn, Facebook, Upwork or Freelancer.com; any cold email to publishers; mixing external cards into the native list or its counters; indexing external listings. If Or wants an Israeli board anyway, the defensible routes are a written licence from that board or a counsel-backed risk acceptance, not an engineering workaround. Handing the fetching to a browser-automation or scraping service changes who clicks, not who is bound by the terms.
- **An "agent"?** I recommend a scheduled, auditable pipeline with an LLM as a schema-bound classifier, not an autonomous browsing agent. Autonomy adds cost and risk and makes licence gating impossible to prove.

First decision for Or: D1 in section 13 (go on Track A MVP plus Track B1/B2, and record the red-list).

## 2. What the repo looks like today (verified 07-12-26, main d705dd7)

| Area | Fact | Consequence |
|---|---|---|
| Project record and readers | `projects/{uuid}` with `title, category, description, budget, deadline, skills, ownerUid, clientName, status, proposals, createdAt, employmentType`, optional `importSource`, `sample/unreal/owner.kind` for AI showcase. Public readers in `src/lib/db/projects.ts` (`toPublicProject`, `listFeedProjects`, `listOpenProjects`, `getOpenProject`), cached 60 s, tags `projects`. | External listings must not be rows of this collection, or every reader, counter and predicate needs a patch. |
| Publication predicates | `src/lib/seo/publication.ts`: `isSyntheticProject`, `isListableProject`, `isDiscoverableProject`. Sitemap, IndexNow, JSON-LD, llms, MCP read model and notification matching all key off them. | The AI-showcase episode (closed cards, a badge, 19 closures, 15 seeds closed in prod) is the warning: a mixed collection means a predicate patch on every surface. |
| Cards and tags | `src/components/workspace-home.tsx` (feed, `BidForm`, KPI `countAvailable(browsable)`), `marketplace.tsx`, `discovery/project-cards.tsx`, pills from `src/lib/projects/presentation.ts` (`showsAiBadge`, `showsLiveBadge`), `employment-badge.tsx`, `headhunter-tag.tsx`. | A new card variant and a new pill; the native card, `BidForm` and KPI stay untouched. |
| Proposals | `src/app/api/marketplace/proposals/route.ts` runs a transaction that needs `projects/{slug}` to exist and be `open`; it rejects sample and own projects. | A listing that is not a `projects` document cannot receive a proposal. Structural, not a rule someone must remember. |
| Jobs pattern | Cloud Scheduler posts with an OIDC token to a route registered in `src/lib/security/operations.ts` as `scheduler(emailEnv, audiencePath)` (`notifications.dispatch`, `maintenance.uploads`, `support.slack.dispatch`); leases and a time budget (dispatch: 4-minute lease, 2-minute budget). No Cloud Run Jobs. Terraform in `infra/terraform/project-notifications.tf` shows the shape; the Slack dispatch job was created by hand with gcloud. | One new scheduler operation on the existing service; no new deployment architecture. The Scheduler job and its service account need Or's approval. |
| Kill switches | `src/lib/security/runtime-switch.ts`: `RuntimeFeature` union, exhaustive `STOPPED_BY_BUDGET`, opt-in Firestore documents (`runtimeSwitches/<feature>`). Budget guard turns `ai` and `mcp` off at the spend cap. Headhunters use a Firestore `config/` document so merging ships dark. | A new feature starts off and is a compile error until someone decides about the budget. |
| Fetch toolkit | `src/lib/imports/safe-fetch.ts` (https only, manual redirect re-validation, 2 MB cap, 12 s timeout, descriptive User-Agent; the host allow-list is hard-wired to XPlace), `host-throttle.ts` (`acquireHostSlot`, per-host spacing in `securityRateLimits`, which has a Firestore TTL), `src/lib/security/html-text.ts` (`untrustedHtmlToText`), `logFailure` structured logs, hostile-input tests (`tests/html-parser-hardening.test.mjs`). | Reuse, with the allow-list passed in by each adapter instead of hard-wired. |
| LLM | `generateWithVertex` in `src/lib/ai.ts`: JSON-schema output, `systemInstruction`, diagnostics with token counts, kill switch `featureEnabled('ai')`; model from `VERTEX_MODEL_ID` (default `gemini-3.8-flash`). `src/lib/feedback/triage.ts` is the injection-safe precedent (untrusted delimiter block, enum schema, clamps, `consumeGlobalBudget`). | Classification copies that pattern. No model constant is added or changed. |
| Owner-initiated import | XPlace project-link and extension import with attestation, `importSource`, per-account and per-host limits (`docs/xplace-import.md`). | Template for Track B3. |
| Legal pages | `/terms`, `/privacy`; `docs/legal-data-audit.md` lists the maintenance triggers; the legal date moves when they change. | A new data category and a third-party-content clause mean a copy change that needs Or's wording. |
| Terraform TTL | `google_firestore_field ... ttl_config {}` exists for rate limits, revoked sessions, feedback. | A TTL policy on `externalProjects` would be new Terraform; the MVP uses a sweep instead and needs none. |

## 3. Source discovery: what is usable, what is not

### 3.1 Israeli boards and communities (the sources Or named)

| Source | What it is | Terms and technical limits | Risk | Verdict |
|---|---|---|---|---|
| Drushim | Largest Hebrew job board, mostly employee roles | Terms ("תקנון דרושים", updated 2026): personal use only, no commercial use, automatic collection banned, no copying, republishing or framing without a written licence, ₪50 liquidated damages per violation [V]. robots.txt disallows its job-search and job-detail API URLs that carry query strings [V]. Its operator, with JobMaster's, lost a 2010 suit to stop AllJobs copying ads (section 4) [S]. | High | **No.** Only with a written licence. |
| AllJobs | Second big board, itself an aggregator | Terms (updated July 2026): §4 no copying or publishing of content, whole or part, without written permission; §5 personal use only, ₪1,000 per violation, no framing [V]. §26.10: XPlace is wholly owned by AllJobs' operator and AllJobs listings may be cross-published there [V]. | High, and the same group runs our direct competitor | **No.** |
| XPlace | Freelance marketplace, direct competitor | 18-11-26 decision: no third-party import, no cold email. robots.txt `Crawl-delay: 10` and `Disallow: /*rest/` [V]. | High | **No** (already policy). Owner-initiated import stays as built. |
| JobMaster | Other Hebrew board | Terms (`takanon.asp`): §10 no copying, distributing, public display or passing to a third party of any part of the site's content, "including the information", without prior written consent; job-seeker terms §14 no commercial use or publishing of the information in whole or part, §15 private job search only, §16 no use for others [V]. robots.txt blocks only `/api/` and one script, so job pages are technically open [V]. | High | **No** until a written licence. |
| JobNet | Other Hebrew board | Terms (`content.aspx?Category=875`): §8 the content is the company's exclusive property, private use only, "any attempt to collect content or information from the site in any systematic way (manually or automatically) is absolutely prohibited", and copying jobs to another site for commercial use is "a first-degree moral offence"; §9 the company claims the copyright in the ads [V]. robots.txt blocks only management, click-tracking and error pages [V]. | High | **No** until a written licence. |
| LinkedIn, Facebook groups, WhatsApp and Telegram groups | Where much Israeli freelance work really circulates | LinkedIn robots.txt: automated access prohibited without express permission [V]. Group content is private and personal data; Meta bars automated collection [I]. | High | **No.** |
| Jooble (il.jooble.org) | Aggregator with a publisher REST API | One key per country, free plan 100 requests a day, returns a snippet and a Jooble link, mostly employee roles [V]. Full API terms not read; robots.txt unreachable [U]. | Medium | **Later, maybe:** live keyword passthrough only, never bulk storage. Read the terms first. |
| Careerjet | Aggregator with a partner API | Terms forbid bulk collection, building "an independent job database, search index, or competing job search service", and AI/ML use; fixed outbound IPs required [V]. | High | **No.** |
| Employment Service (שירות התעסוקה) | Statutory placement body | 8 datasets on data.gov.il, no live vacancy feed found [S]; employee roles. | Low | **Explore:** ask whether a vacancies feed exists [U]. |
| Government tenders | Public procurement | data.gov.il holds a retrospective annual report (14,205 rows, last updated 16 Feb 2021), not a live feed [S]. The live portal (mr.gov.il) did not load for me [U]. Supplier registration makes the fit for individual freelancers low [I]. | Low | **Phase 3 idea.** |
| Colleges, universities, communities, agencies | Real freelance demand, many small boards | Need a partnership; no access problem. | Low with a licence | **Track B4 (business development).** |

### 3.2 Global freelance marketplaces

| Source | Terms | Risk | Verdict |
|---|---|---|---|
| Upwork | User Agreement (8.2, July 2026): no robot, spider or scraper without written permission, no copying "information you found on Upwork". API terms: no product that competes with Upwork, no scraping, no aggregating content "in a manner that obscures Upwork as the source". robots.txt disallows job search and RSS [V]. | High | **No.** |
| Freelancer.com | User Agreement clause 11: no downloading and aggregating listings "for display with listings from other websites without our express written permission", no framing or mirroring [V, from the clause as indexed]. API T&Cs: may not "replicate or compete with" Freelancer, cache at most 24 h, no other storage [V]. | High | **No.** |
| Fiverr, PeoplePerHour, Guru, Toptal, Contra | Not reviewed [U]. | Treat as high | **No.** |

### 3.3 Open feeds and official APIs for remote work

| Source | Terms | Verdict |
|---|---|---|
| **Jobicy** (free API) | Commercial use and aggregators allowed; caching, storing and AI processing allowed if Jobicy is credited and apply links point to the Jobicy listing URL; closed jobs must be marked unavailable. 7-day window, 3-hour delay, 30 requests a second per IP, a batch status endpoint [V, docs and live calls]. | **Yes, MVP.** Best terms, and the status endpoint makes expiry honest. |
| **Himalayas** (free API) | Key optional (with a key: 60 requests a minute, 10,000 a day). Visible credit; Apply must use the API's `applicationLink`; may be shown on our own site or app; must not be passed to other boards, aggregators, Google Jobs or LinkedIn, structured data included [V, docs]. Keyless calls from this container hit the shared allowance (HTTP 429) [V]. | **Yes, MVP**, with a free API key (a secret, so Or). |
| We Work Remotely RSS | "Anyone can use the feed, all we ask is that you attribute the links back" [V]. Each item carries `expires_at`. In today's 100-item snapshot all items were Full-Time and 83 "Anywhere in the World" [V]. | Optional later; low yield for contract work. |
| RemoteOK | API notice requires a link back and a mention, no logo; content signal `ai-train=no`; mostly US full-time roles [V]. | No. |
| Remotive | Free API returned 14 jobs (5 contract, none Israel-specific); at most 4 requests a day, 24-hour delay, "displaying listings to collect sign-ups" is a breach; paid API from about $5k a month [V]. | No. |
| Arbeitnow | European ATS-sourced; commercial use needs contact and a monthly fee [V]. | No. |

### 3.4 Yield, measured 07-12-26

| Source | Sample | Relevant to an Israel-based freelancer |
|---|---|---|
| Jobicy | 7-day window: 1,671 jobs, 1,465 full-time, 164 contract (about 10%) [V] | about 35 contract jobs plausibly open to Israel (about 2%); 30 mention Israel [V, my keyword count of the geo field] |
| Himalayas | 123,838 jobs in total; 17,372 Contractor, mostly country-restricted; 542 Contractor and worldwide [V] | the 542 worldwide-contractor listings are the stock; the Israel-eligible count could not be measured without a key [U] |
| We Work Remotely | 100 items, 0 contract [V] | about none |
| Remotive, RemoteOK | 14 and 99 jobs, almost all employee or US-only [V] | about none |

Reading of the numbers [I]: tens of new relevant listings a week at the start, and low hundreds at most as sources are added. The mix is software, sales, support and AI-training gigs in English, with few creative briefs. It suits the subset of Israeli freelancers who work for foreign clients in English. It will make the section feel less empty, but it will not create proposals, revenue or Hebrew-market demand, so the plan treats Track A as a measured experiment with a 4-week gate (section 10).

## 4. Legal frame

| Topic | What I verified | Consequence for the design |
|---|---|---|
| Copyright and unjust enrichment | The Copyright Law 2007 §5 gives no protection to "a fact or datum", only to its expression. In *Maariv v. All U Need*, T.A. 1074-05 (Tel Aviv District Court, Dr. Agmon-Gonen, published 10 Oct 2010) [V, the published key holdings and extracts, not the full judgment]: AllJobs' operator took the raw details of Maariv's job ads (type, area, requirements), rewrote them in its own words and named the newspapers as its sources. Maariv had waived its copyright claim and sued for unjust enrichment, passing-off and breach of its terms. The court held that the raw information is not protected; refused unjust-enrichment relief because copyright law deliberately leaves such data in the public domain, the data belongs to the advertiser (who gains from more exposure) and the two businesses were not direct competitors; refused passing-off because naming the source prevents confusion; and held that the newspaper's and the site's no-copying terms, which presuppose a copyright in the data, do not bind as to the raw information. ₪45,000 plus VAT costs against Maariv. | We take facts, write our own short summary, never republish the ad wording beyond a short excerpt where a licence allows it, and always name the source. Limits: first instance, 2010; the defendant rewrote the facts, so the ruling is about facts and not about copying text; the court stressed that the two businesses were not direct competitors; I did not check for an appeal [U]. |
| Site terms against copying facts | *Job Master Ltd. v. All U Need Ltd.*, motions ה"פ 11359-03-09 and 11022-03-09 (Central District Court, Judge Avraham Yaakov, reported 31 Dec 2010) [S, a law-firm news article by Adv. Tal Kaplan, also cited in a 2019 Legal 500 / Mondaq article and an academic article; I did not read the judgment]. The operators of JobMaster and Drushim asked the court to stop AllJobs' operator from copying their ads in breach of their terms. Dismissed: the ads hold data and facts supplied by employers, without creativity and outside copyright, and a restriction on legitimate use of information that belongs to the public, imposed through a standard-form contract, cannot stand. ₪100,000 costs against each plaintiff (₪200,000 in all). | The closest Israeli authority to our situation, since it was between competing job boards. It supports using facts and rewriting them. It does not make scraping safe: first instance, 2010, no appeal or later case law found [U]; one commentator criticises it, noting that a contract binds its parties and that foreign courts enforce database terms (*ProCD v. Zeidenberg*) [S]; and the boards still publish the same bans, now with liquidated damages (section 3.1). |
| Database rights | As of a 2014 academic survey, Israel has no EU-style sui generis database right: a compilation is protected only for the originality of its selection and arrangement (Copyright Law 2007 §4(b)), and the Supreme Court adopted the US *Feist* originality test for databases in *Premier League v. Sports Betting Council*, C.A. 8485/08 (2010) [S, M. Bitton, Mizanei Mishpat 2014, via SSRN; later developments not checked [U]]. | A board cannot claim a database right in its listings, and neither can we in ours. What binds us is contract, so the terms of the sources we do use are followed literally (section 6.2). Counsel to confirm that nothing newer changes this [U]. |
| Contract and competitor risk | Drushim and AllJobs terms ban automation and set liquidated damages (₪50 and ₪1,000 per violation); JobMaster's terms (§10, and job-seeker terms §14 to §16) and JobNet's (§8 and §9) ban copying, public display and commercial use, and JobNet bans any systematic collection "manual or automatic" [V]. Their robots.txt files do not block job pages, so nothing technical stops a crawler; the terms are what stand in the way [V]. The two rulings above point against enforcing such terms against a non-user as to unprotected facts, but that is an inference from first-instance case law [I]. | The practical risk is a competitor group's complaint, a block, and the cost of defending even a case that is won: the first case ran from 2005 to October 2010 and the second from March 2009 to late 2010 [I, from the case numbers and the dates the rulings were published]. Unlicensed sources are blocked in code (section 6.2); any exception needs a written licence or counsel's sign-off (D9). |
| Spam law | Communications Law §30A bans advertising messages by email, SMS, fax or auto-dialler without prior explicit written consent, with a narrow one-time carve-out for a first approach to a business and a customer exception; knowing breach allows damages up to ₪1,000 per message without proof of harm, class actions, and criminal fines (Ministry FAQ, 2019 figures) [V]. | No outreach to publishers of external listings, consistent with 18-11-26. The takedown and claim flows are inbound only; a one-time code goes only to an address the requester typed. |
| Privacy | Amendment 13 to the Privacy Protection Law took effect 14 Aug 2025: wider notice duties, data-subject rights, stronger enforcement; the Authority's draft guidance restricts scraping personal data without a legal basis [S]. Ads can carry names, emails and phone numbers of natural persons. | The scrubber removes every email, phone number, personal name and social handle at normalisation; only the organisation name is kept. Tests prove it. Privacy-policy sentence for Or's wording. Whether `externalProjects` counts as a registrable database is a counsel question [U]. |
| Employment ads | The Equal Employment Opportunities Law reaches how job offers are published: no ads that discriminate by sex, age, personal status and similar grounds [S]. | The classifier flags discriminatory requirements; flagged items are held, not published; our own Hebrew summaries are gender-neutral. |
| Placement rules | The Employment Service Law requires a licence for a private placement bureau and bars such a bureau from charging job seekers (§63(a), §66 per the statute text indexed on nevo.co.il; other sources number the sections differently) [S]. | We only link out: no mediation, no application through us, no fee, and the link-out is free and ungated. Counsel to confirm that this is outside "placement" [U]. |
| Consumer protection | Our paid membership unlocks proposals. | Copy never suggests that membership buys access to, or applications on, external listings. |
| Source terms | Per-source conditions in section 3.3 (credit, link target, no Google Jobs, no sign-up gating, 24 h cache). | Encoded as the licence profile each adapter must declare (section 6.2). |
| Computer misuse | Unauthorised access to computer material is an offence [I, Computers Law 1995]. | Adapters never log in, never bypass a technical measure, only call documented API or feed endpoints. |
| Abroad (context only) | US and EU scraping cases (hiQ v. LinkedIn, Meta v. Bright Data, Ryanair v. PR Aviation) exist [U, from search results, not read]. | Not relied on. |

## 5. Honesty model: what an external card is and is not

Non-negotiables, enforced by types and tests rather than by memory:

1. **Always labelled.** A neutral pill "מקור חיצוני · {source}" in the existing tag-row family. Never the red LIVE pill (that marks open real projects), never the "סוכן AI" badge.
2. **Never a platform project.** No LIVE pill, proposal counter, client history, "לקוח/ה פעיל/ה" line, bid form, messages or saved-project stats. The listing is not a `projects` document, so a proposal cannot even be written.
3. **Always a link out.** "לפרטים באתר המקור" opens the exact target the licence requires (`rel="noopener noreferrer nofollow"`, new tab) with the source name and the collection date visible.
4. **Plain disclosure on the card:** "המודעה לא פורסמה ב־Freelance Place ואין לנו קשר למפרסם. הגשה, שיחה ותשלום מתנהלים מחוץ לפלטפורמה."
5. **Automatic content is labelled.** The Hebrew summary carries "תקציר אוטומטי"; category and skills are shown as automatic classification; titles stay as published and are not translated.
6. **Identity.** Organisation name only, as published. No personal name, no contact data, no logo (RemoteOK forbids logos; the rest are not needed).
7. **Not counted.** "פרויקטים זמינים", headhunter counters, owner lists, notification digests and the MCP read model never include external listings.
8. **Free and ungated.** The link-out needs no membership; membership copy never mentions external cards.
9. **Removal.** Every card carries "המודעה שלך? בקשת הסרה או שיוך לחשבון".

## 6. Architecture

### 6.1 Principle: separate collection, discriminated model, origin policy table

External listings live in `externalProjects`, with a public type whose `origin: 'external'` is a discriminant. `ExternalProject` is deliberately not assignable to `Project`, its slugs are prefixed `ext:`, and its reader has its own cache tag (`external-projects`). One origin policy table, tested, states what each origin may do on each surface:

| Surface | Native project | Showcase (AI) card | External listing |
|---|---|---|---|
| Workspace feed | yes | yes, closed, labelled | own section, link-out card |
| "פרויקטים זמינים" and other counters | open ones | no | **no** |
| Proposals, messages | yes | demo only | **none** (no `projects` document) |
| Detail page `/projects/<slug>` | yes | 404 | **none** (no page exists) |
| Sitemap, IndexNow, llms, JSON-LD | discoverable ones | no | **no** |
| MCP read model, notification digests | yes | no | **no** (MVP) |
| Headhunter counters, owner lists | yes | no | **no** |

### 6.2 Source adapters and the licence profile ("policy as data")

Each source is a code adapter that must declare its legal basis, so adding a source cannot skip the review:

```
SourceLicence
  basis        'official-api' | 'syndication-feed' | 'open-data-licence' | 'partner-agreement' | 'publisher-submission'
  evidenceUrl  the terms page or the signed agreement reference
  checkedOn    ISO date; the registry test fails when it is older than 90 days
  attribution  { text, linkTo: 'source-listing' | 'apply-link', logo: false }
  storage      { maxAgeHours, mayCacheText }       derived from the terms (Freelancer.com: 24 h; Jobicy: unlimited)
  display      { scope: 'signed-in' | 'public' }   (Remotive-style "no sign-up gating" would force 'public')
  forbids      ('search-engine-feed' | 'signup-gating' | 'bulk-redistribution')[]
  minIntervalMinutes                               never below what the terms allow

SourceAdapter
  id, name, licence
  hosts        https allow-list handed to safe fetch
  fetchBatch({ cursor, since }) -> { items: RawListing[], nextCursor }
  checkOpen?(ids) -> open | closed per id           expiry through the source when it offers it
```

- **Registry tests** fail when an adapter lacks evidence, has stale `checkedOn`, enables a source with no code adapter, or lists a host on the red-list.
- **Red-list** (`BLOCKED_SOURCES` with a reason each): drushim, alljobs, xplace, jobmaster, jobnet, upwork, freelancer, linkedin, facebook, careerjet. Safe fetch refuses these hosts, so the policy survives a future contributor.
- **Documented endpoints only.** No HTML crawling in the MVP. A host whose robots.txt disallows the endpoint path is refused unless the licence evidence explicitly grants API use.
- **Cadence follows the licence, not the wish.** Jobicy's data is 3 hours delayed and 7 days deep, so polling every 3 to 6 hours loses nothing; Himalayas caches for 1 to 2 hours. "Constantly" means every few hours.

### 6.3 Pipeline

```
scheduler tick (every 30 min)
  -> runtime switch 'externalListings' on? per-source enabled and due? lease taken?
  -> FETCH      adapter.fetchBatch through safe fetch (https, allow-list, 2 MB, 12 s, host spacing, conditional requests)
  -> NORMALISE  strict schema per field; HTML to text; strip every email, phone, personal name, social handle;
                canonical https URL on an allowed host; length caps; content hash
  -> PREFILTER  free and deterministic: employment kind from the source, geo eligibility, language, age, blocklist,
                minimum length, de-duplication by (source, externalId) and by cross-source fingerprint
  -> CLASSIFY   one schema-bound model call per new or changed listing (section 6.6); skipped when contentHash is unchanged
  -> DECIDE     publish automatically only when every gate passes (section 7); otherwise hold; discriminatory or scam
                flags reject
  -> EXPIRE     source status endpoint, feed disappearance, expiresAt (section 6.7); sweep deletes 14 days after expiry
  -> RECORD     per-run ledger and structured logs; rebuild nothing by hand
```

### 6.4 Data model

New server-only collections (the existing deny-all `firestore.rules` already cover them [I]); no migration, no composite index (the reader runs a single-field `status == 'active'` query, capped, sorted in memory, cached 5 minutes, the same trick as the headhunter plan).

```
externalSources/{sourceId}
  enabled (default false), pausedReason?, lease { owner, until } | null, cursor?, nextDueAt,
  lastRun { at, ok, fetched, kept, classified, published, held, expired, errors }, failures (consecutive),
  trust { reviewed, autoPublish }, licenceCheckedOn

externalProjects/{sourceId__sha1(externalId)}
  origin 'external', sourceId, externalId, sourceUrl (listing page at the source), applyUrl? (only if the licence allows)
  title (verbatim, no HTML, <= 120), organisation? (<= 80, never a person), summaryHe (<= 240, our paraphrase),
  excerpt? (<= 400, verbatim, only if licence.storage.mayCacheText)
  employmentKind 'freelance' | 'contract' | 'project' | 'part_time', category (platform id), skills[<= 8] (platform vocabulary)
  geo { eligibility 'worldwide' | 'israel' | 'region', label }, pay? (as published, never converted), language 'he' | 'en'
  postedAt, fetchedAt, lastSeenAt, expiresAt
  status 'held' | 'active' | 'expired' | 'removed' | 'claimed'
  classification { promptVersion, model (the configured id string), confidence, flags[], decidedAt }
  contentHash, fingerprint, duplicateOf?

externalSuppressions/{sourceId__sha1(externalId)}   reason 'takedown' | 'claimed' | 'rejected', at  (re-ingest never republishes)
externalReports/{id}    removal | claim | correction requests: listingId, kind, requester contact as typed, message, status, handledBy
externalRuns/{runId}    counts, duration, token totals, estimated cost (the sweep deletes runs older than 90 days)
```

Retention: listings until expiry plus 14 days; reports 12 months (privacy policy line); runs 90 days.

### 6.5 Scheduling and runtime

- New operation `external.ingest` in `src/lib/security/operations.ts`: `scheduler('EXTERNAL_INGEST_SCHEDULER_EMAIL', '/api/maintenance/external-listings')`, handler `src/app/api/maintenance/external-listings/route.ts` through `route(...)`, so the route-policy test already covers it.
- Per-source lease in a transaction (4-minute lease), 2-minute time budget per tick, page and classification caps per run; the rest waits for the next tick.
- New `RuntimeFeature` `'externalListings'`: opt-in (the Firestore document must say `enabled: true`, no environment variable), so merging ships dark. `STOPPED_BY_BUDGET.externalListings = false`: its only cost is the model call, which already stops with `'ai'`; without AI nothing is auto-published (listings wait as `held`).
- New global budget key `external.classify` (hourly and daily ceilings) next to `import.xplace` in `rate-limit.ts`, consumed before every model call.
- **Infra, needs Or (D4):** one Cloud Scheduler job plus its service account and the env var `EXTERNAL_INGEST_SCHEDULER_EMAIL`, modelled on `project-notifications.tf` (or created by hand with gcloud like the Slack dispatch, persisted in Terraform later). The Himalayas key is a Secret Manager secret. Until approved, a script `scripts/external/ingest.ts` (dry run by default, `--commit`) calls the same library functions, like the seed and headhunter scripts, so development and the first review need no deploy change.
- Before writing route or page code, read `node_modules/next/dist/docs/` as `AGENTS.md` requires (this Next.js differs from older versions).

### 6.6 Classification with the existing LLM configuration

- `generateWithVertex` with `responseJsonSchema` and a `systemInstruction`; the model is `process.env.VERTEX_MODEL_ID`, unchanged. The model id string used and a `promptVersion` are stored with each decision for audit.
- Input: the cleaned title and description (at most about 4,000 characters), the source's own type and geo hints, and the platform's category and skill vocabularies (`src/lib/seo/categories.ts`, `src/lib/projects/skills.ts`), so the model can only answer from our enums.
- Output (strict): `kind` (`freelance`, `contract`, `project`, `part_time`, `employee`, `other`), `israelEligible` (`yes`, `no`, `unclear`), `language`, `category`, up to 8 `skills`, `summaryHe` (at most 240 characters, own words, gender-neutral, no links), `flags`, `confidence`.
- **Injection-safe**, same pattern as `feedback/triage.ts`: the listing sits in an untrusted delimiter block, the system rule says it is data only, the model has no tools, the output is validated against the schema, enums are clamped, URLs are stripped from the summary.
- **Cheap.** Deterministic prefilter first; a model call only for new or changed listings; a per-run cap and the global budget key.
- **Measured before it publishes anything.** A gold set of about 100 labelled listings in `tests/fixtures` and `scripts/external/eval.ts`; auto-publish stays off for a source until precision on "freelance, contract, project" is at least 95% on that set; re-run on every prompt change.

### 6.7 Expiry, takedown, suppression

- **Expiry:** `expiresAt = min(the source's own expiry, fetchedAt + 30 days)`. Sources with a status endpoint (Jobicy's batch status, Himalayas' single-job lookup) are asked about active listings older than 24 hours; feed sources expire a listing after it is missing from two consecutive full-window polls. Expired listings disappear from readers at once and are deleted 14 days later by the same job; no Firestore TTL policy, so no Terraform.
- **Takedown:** `POST /api/external/report` (public, human check and per-address limit) plus a dedicated alias. A valid removal sets `removed` immediately and writes a suppression record, so a later poll can never republish it. Target response time 2 business days (D5).
- **Kill switches:** disabling `externalSources/{id}` hides all of its listings at the next cache cycle (the reader joins against source state, the same derived-visibility idea as the headhunter tag); the `externalListings` switch hides the section.
- **Circuit breaker:** 3 or more reports on one source in 24 hours pauses new publication for it and logs an ERROR for the owner.

### 6.8 Surfaces

- **Feed.** A new reader `src/lib/db/external-projects.ts` and a registry operation `externalProject.list` (signed-in, in-memory burst limit, like `feedback.ideas`). `WorkspaceHome` renders a separate section "הזדמנויות מהרשת" with its own chips (category, remote or Israel, source) and its own `ExternalProjectCard`. The shared `filterFeed` can power search because it is generic, but `countAvailable` is never called on external items, and a test asserts it. Exact placement is a design step with real-CSS mock-ups before code, as was done for the headhunter tag.
- **Mixed-language cards.** English titles inside RTL cards use `dir="auto"` and `<bdi>`; tested at 390 px and 1440 px.
- **SEO and AEO policy.** External listings have no URL on our site, so there is nothing to index and no thin or duplicate page to defend: no sitemap entry, no IndexNow ping, no llms entry, no JSON-LD, never `JobPosting` (also a repo policy and a Himalayas condition). The section renders only for signed-in sessions, so crawlers see nothing. If Or later wants search value from this, the only acceptable form is an editorial hub that links out and holds no copied listing text; revisit with data, not before.
- **MCP and notifications.** Excluded by construction in the MVP. A separate MCP tool or a digest block is a later decision (D10).
- **Analytics.** Click-out is measured with the existing generic `ui_click` event on a stable `data-analytics-id` per source (the pattern in `docs/analytics.md`), so no new event family and no server redirect. The click-out rate for the 4-week gate is those clicks over `page_view` of the workspace path; an explicit section-view event, documented in the same file, is added only if that proxy turns out too coarse.
- **Legal copy.** A short "listings from other sites" clause in `/terms` and a line in `/privacy` (report data, retention); legal date moves; Or approves wording (D6).

## 7. Moderation and quality

- **Auto-publish only when all hold:** the source is enabled and trusted, kind is `freelance`, `contract` or `project`, `israelEligible` is not `no`, no flags, confidence is at least 0.8, the listing is not a duplicate, the scrubber removed nothing it should not have, and the title and organisation pass the length and character rules.
- **Hold for review:** `part_time` (D2), confidence below the bar, `unclear` geography, any personal-data flag.
- **Reject:** discriminatory requirements, scam patterns (pay-to-apply, advance fees, crypto schemes, multi-level marketing), adult or illegal work, spam reposts.
- **Trust ramp:** the first 25 listings of each new source are always reviewed by a human; after that 5% are sampled into the review queue each week; any source whose weekly audit falls below 95% precision goes back to review-only.
- **Review tool:** script-first (`scripts/external/review.ts`, dry run by default, `--commit`), the same way as the seed and headhunter tools; a moderator API (`moderation.external.queue` and `.decide`, moderator claim plus recent MFA, audit events) when volume needs it.
- **Observability:** `logFailure` events with stable names (`external_source_failed`, `external_source_empty`, `external_parse_drop`); an ERROR when a source returns zero items for three runs while its average is above zero, since silence usually means a changed source, not a quiet market.

## 8. Cost

| Item | Estimate | Basis |
|---|---|---|
| Model calls | about $0.003 per classified listing; about $5 a month at 50 a day, about $50 a month at 500 a day | Vertex price for the configured model $0.75 per million input and $3.75 per million output tokens [S, third-party catalogue 07-12-26; confirm on Google's page]; assumed 1,800 input and 500 output tokens per listing including some thinking [I] |
| Cloud Run | well under $1 a month | At most 48 ticks a day, typically 5 to 20 seconds each, inside the existing service (1 vCPU, concurrency 4, `cpu_idle`); no new instance [I] |
| Firestore | under $1 a month | Hundreds of writes a day; the feed read is cached 5 minutes [I] |
| Cloud Scheduler | cents | One job [I] |
| Guard rails | spend is capped | `featureEnabled('ai')`, the budget guard and the new `external.classify` ceiling |
| People | the real cost | Seven work packages (section 10), a counsel review of one to two hours, and weekly moderation during the ramp |

## 9. The owner-initiated alternative (Track B): where native supply comes from

- **B1. Claim a listing.** "המודעה שלך? שייכו אותה לחשבון". The publisher signs in and proves control: a code sent to a work email they type on the listing's company domain (they initiated it, so it is transactional, not advertising), or a moderator check. The listing becomes a native `projects` document with `importSource` and an attestation, and the external record is `claimed` and suppressed. This turns every external card into an acquisition channel with a hook already attached.
- **B2. Partner and agency feeds through headhunter accounts.** An approved headhunter (the 22-11-26 feature) publishes through an authenticated bulk endpoint or a feed URL; each listing is a native project of that account, idempotent by external id, with a moderation hold for the first batch. Proposals stay in-platform. This is the quickest route to real volume where recruiters already post.
- **B3. Post once from a link.** Extends the XPlace project-link import: the owner pastes the public URL of their own listing, the server reads its `JobPosting` JSON-LD or OpenGraph data, prefills the form, and the owner attests authorship before publishing. Needs the fetch allow-list opened to arbitrary public hosts, which requires SSRF hardening (private and link-local ranges, metadata addresses, DNS pinning) and a security review first.
- **B4. Partnerships (business development).** Approach colleges, community boards, agencies and smaller Israeli boards for a one-page syndication licence; each signed partner becomes a `partner-agreement` adapter in Track A. A licensed data vendor is another option [U, not researched].

## 10. Phased rollout and MVP cut

**Phase 0, decisions (no code).** Or answers D1 to D10; counsel reviews the Employment Service and privacy questions; the takedown address is chosen; the Scheduler approach is approved.

**Phase 1, Track A MVP (Jobicy and Himalayas), shipped dark.**

| WP | Content | Size |
|---|---|---|
| 1 | Foundations: `ExternalProject` types, origin policy module and tests, adapter and licence registry with red-list and age tests, runtime switch, budget key, collections, reader | M |
| 2 | Pipeline: safe fetch with per-adapter allow-list, scrubber and hostile-input tests, normaliser, prefilter, dedupe | M |
| 3 | Adapters: Jobicy and Himalayas with recorded fixtures from the real samples | M |
| 4 | Classification: prompt, schema, gates, gold set, eval script, cost counters | M |
| 5 | Publish, expiry, takedown, suppression, moderation script, report endpoint | M |
| 6 | UI: `ExternalProjectCard`, section in `WorkspaceHome`, Hebrew copy constants, RTL and accessibility, analytics events, real-CSS mock-ups first | M |
| 7 | Ops (after approval): Scheduler job, secret, `docs/external-listings.md` runbook, terms and privacy sentences | S |

Go-live sequence: merge dark, run the script against production in dry-run, review the first 50 by hand, turn the switch on for the section, then enable the Scheduler job.

**4-week gate (D8).** Add sources only if: an average of at least 60 active cards; at least 95% precision in a weekly audit of 30 cards; unresolved takedown requests older than 2 business days = 0; model spend at most $10 a month; no drop in native proposals per day; and a click-out rate that justifies the section (target to be set from the first two weeks of data).

**Phase 2.** Track B1 (claim) and B2 (partner feeds); We Work Remotely or other green feeds if contract yield justifies them; read Jooble's terms for a live keyword passthrough.

**Phase 3.** Partnership adapters with Israeli boards, an employee-roles decision, public editorial hubs only if data supports them, an MCP tool and digest block for external opportunities, a licensed data vendor.

**The MVP does not:** scrape any Israeli board, send any email to a publisher, create any URL for an external listing, change any native counter, or add a model, a deploy file or a Terraform resource without approval.

## 11. Alternatives considered

1. Scrape the Israeli boards: rejected (section 3.1 and 4); fragile as well, since markup and anti-bot rules change.
2. Buy a licensed job-data feed: possible for volume later; coverage of Israeli freelance work and price not researched [U].
3. Live federated search against aggregator APIs (Jooble): legal only as a query-time passthrough without storage; low freelance relevance; Phase 2 reading.
4. Editorial curation by hand: legal when the terms allow it, but does not scale and has the same labelling duties.
5. Do nothing external and put all effort into Track B: viable; Track A is cheap enough to run as an experiment alongside.

## 12. Risks

| Risk | Mitigation |
|---|---|
| A source changes terms or withdraws its API | Per-source `checkedOn` and a 90-day re-verification test; zero-items alert; kill switch per source |
| Low relevance makes the section look spammy | 95% precision gate, separate section, 4-week review, no mixing with native cards |
| Visitors think they apply on our site | Section 5 copy, no bid form, a render test on every card variant, UX review |
| Legal complaint from a publisher or competitor | Licensed sources only, suppression list, 2-day takedown, counsel review (D6) |
| Personal data inside ads | Scrubber with tests, model flag, review hold |
| Prompt injection through listing text | Delimiter block, no tools, schema and enum validation, URL stripping |
| Model cost drift | Prefilter, content-hash skip, per-run cap, `external.classify` ceiling, budget guard |
| Cloud Run contention | 2-minute budget, one lease per source, 30-minute cadence |
| Scope creep toward scraping Israeli boards | Red-list in code, decision D9 recorded in project memory |
| Dependence on a third-party key (Himalayas) | Secret Manager, keyless low-rate fallback, source can be paused alone |

## 13. Decisions for Or (each with a recommended default)

| # | Decision | Recommendation |
|---|---|---|
| D1 | Go on Track A MVP (Jobicy, Himalayas) and start Track B1 and B2, instead of scraping Israeli boards | Yes. Record the red-list in code and in project memory. |
| D2 | Which roles to show | Freelance, contract and project only. Part-time held for review. Employee roles stay out. |
| D3 | Where external cards live | A separate section "הזדמנויות מהרשת" in the workspace, signed-in only, outside every counter and outside SEO. |
| D4 | Infra and secrets | Approve one Scheduler job, its service account and `EXTERNAL_INGEST_SCHEDULER_EMAIL` as a separate small Terraform PR, and register a free Himalayas API key as a secret. Until then, manual script only. |
| D5 | Takedown and claim channel | A dedicated alias plus the in-app report form, answered within 2 business days. Who answers is Or's call. |
| D6 | Legal review and copy | A one-to-two-hour counsel check on the Employment Service and privacy points; I draft the terms and privacy sentences; the legal date moves. |
| D7 | Hebrew summaries generated by AI from English listings | Yes, labelled; email Himalayas support to confirm derivative summaries are fine (Jobicy allows AI processing). |
| D8 | Success gate before adding sources | The 4-week gate in section 10. |
| D9 | Hard rule: never scrape Drushim, AllJobs, JobMaster, JobNet, XPlace, LinkedIn, Facebook, Upwork or Freelancer.com | Yes; any exception needs a written licence or counsel's sign-off. The 2010 rulings make a facts-only exception for a non-competing board arguable, which is a legal call, not an engineering one. |
| D10 | External opportunities in MCP and digests | No in the MVP; decide after the gate. |
| D11 | Business development with Israeli boards, colleges and communities | Yes, Or-led, using the one-page licence; each signed partner becomes an adapter. |
| D12 | Section name | "הזדמנויות מהרשת" (alternative: "פרויקטים מאתרים אחרים"). |

**Could not close in this research [U]:** Himalayas' Israel-eligible count (needs the key); Jooble's full API terms; the live government tender portal and its licence; whether the two 2010 rulings (*Maariv* and *JobMaster*) were appealed, followed or overtaken by later case law, and whether Amendment 13 changes the position for personal data inside ads (I read the *Maariv* key holdings and extracts, and only a news summary of the *JobMaster* ruling); whether Himalayas permits derivative AI summaries.

## 14. Sources (checked 07-12-26)

- Drushim terms: https://www.drushim.co.il/article/2/ ; AllJobs terms: https://www.alljobs.co.il/useragreement.aspx ; JobMaster terms: https://www.jobmaster.co.il/code/all/takanon.asp ; JobNet terms: https://www.jobnet.co.il/content.aspx?Category=875 ; robots.txt of Drushim, AllJobs, JobMaster, JobNet, XPlace, Freelancer.com, Upwork, LinkedIn, RemoteOK, Himalayas, Jobicy, Remotive.
- Maariv v. All U Need (T.A. 1074-05), key holdings and extracts: https://www.the7eye.org.il/verdicts/50152
- JobMaster and Drushim v. All U Need (ה"פ 11359-03-09, 11022-03-09), news summary: https://www.law.co.il/news/2010/12/31/websites-terms-cant-limit-legitimate-use-of-job-ads/ ; commentary on both rulings (T. Greenman, 2019): https://www.legal500.com/intelligence/israel/intellectual-property/the-balance-between-copyright-and-contract-an-israeli-perspective ; a related 2010 Tel Aviv ruling on advertisement listings (Hoogel v. Raviv, T.A. 1379/06), described at https://blog.ericgoldman.org/archives/2010/04/in_aggregation.htm
- Database protection in Israel (M. Bitton, Mizanei Mishpat 2014): https://sites.biu.ac.il/sites/default/files/inline-files/34%20-%20Database%20Protection%20in%20Israel.pdf
- Communications Law §30A, Ministry of Communications FAQ: https://www.gov.il/he/pages/17052018_7
- Privacy, Amendment 13 and scraping: https://barlaw.co.il/2025-year-end-review-privacy-protection-and-artificial-intelligence/ ; https://lexology.com/library/detail.aspx?g=b2767d07-39b6-40ff-80eb-084e1fb1a24d ; https://loc.gov/item/global-legal-monitor/2025-11-17/israel-amendment-to-privacy-protection-law-goes-into-effect
- Equal Employment Opportunities and job ads: https://kolzchut.org.il/he/%D7%90%D7%99%D7%A1%D7%95%D7%A8_%D7%A2%D7%9C_%D7%90%D7%A4%D7%9C%D7%99%D7%99%D7%94_%D7%91%D7%A4%D7%A8%D7%A1%D7%95%D7%9D_%D7%94%D7%A6%D7%A2%D7%AA_%D7%A2%D7%91%D7%95%D7%93%D7%94 ; Employment Service Law text: https://www.nevo.co.il/law_html/law01/p222_001.htm
- Open data: https://data.gov.il/about ; tender dataset description: https://alma-ai.co.il/he/blog/public-tender-monitoring-alerts-workflow
- Source terms: Jobicy https://jobicy.com/jobs-rss-feed ; Himalayas https://himalayas.app/docs/remote-jobs-api ; We Work Remotely https://weworkremotely.com/remote-job-rss-feed ; Remotive API readme; RemoteOK API notice; Arbeitnow https://www.arbeitnow.com/blog/job-board-api ; Upwork https://www.upwork.com/legal/api-terms-of-use ; Freelancer.com https://www.freelancer.com/about/apiterms and https://freelancer.com/about/terms ; Careerjet https://careerjet.si/partners/api/terms-and-conditions ; Jooble https://help.jooble.org/en/support/solutions/articles/60001448238-rest-api-documentation
- Price catalogue (secondary): https://www.getmaxim.ai/bifrost/llm-cost-calculator/provider/vertex_ai/model/gemini-3.8-flash ; model page: https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/gemini/3-8-flash
- Live samples taken 07-12-26 from the Jobicy, Himalayas, We Work Remotely, Remotive and RemoteOK endpoints (counts in section 3.4).

## 15. Progress log

- 07-12-26: research and plan written. No code, no deploy, no infra, no secret, no model change. Next step on Or's go (D1): work package 1 in a medium-reasoning sub-thread, coordinated by this thread; Track B1 and B2 designs can start in parallel.
- 07-12-26: plan checked against the primary pages once more. JobMaster and JobNet terms read (both ban copying; their robots.txt files do not block job pages), the second 2010 ruling and an Israeli database-protection survey added to section 4, the analytics line aligned with `docs/analytics.md`. Still open: counsel review (D6), appeal history of the 2010 rulings.

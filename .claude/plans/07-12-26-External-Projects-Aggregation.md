# External projects aggregation: research and plan (07-12-26)

Status: **research and design only. Nothing is implemented; no code, deploy file, Terraform, secret or LLM model was touched.** Owner thread: "Research an agent that aggregates open projects from other boards". Decisions for Or are in section 13, each with a recommended default, so work can start on the defaults. **Updated 07-12-26 14:47 after Or's reply:** Or acts as counsel and approves low-key minimal use, set rules by how a card is applied for, and asked for Israel and abroad to be marked apart in the feed and in MCP. Section 16 answers it, and sections 1, 3.1, 5, 6, 7, 10, 12 and 13 are amended to match. **Updated 07-12-26 after Or's second question (15:07), about using the sites' own channels, APIs and MCP servers:** section 3.5 assesses each service, section 6.2 gains the original-source rule for vendor feeds, section 9 gains B5, section 10 gains M1 and WP3b, section 13 gains D15, and section 17 answers it in plain terms.

Evidence labels: **[V]** I read the primary page or ran the call myself on 07-12-26 (listed in section 14). **[S]** secondary source (law-firm article, price catalogue, search snippet). **[I]** my inference or estimate. **[U]** not verified, do not rely on it.

Execution model (project rules): this thread coordinates and validates the plan at high reasoning; medium-reasoning sub-threads write the code, one work package each (section 10). Classification uses whatever `VERTEX_MODEL_ID` already says; no model change is proposed. Anything that touches Terraform, deploy files, secrets or legal wording waits for Or (section 13).

## 1. Recommendation in one page

**The ask.** A system that keeps fetching freelance and project-based positions from open boards (Drushim "and others", college boards, listing boards) and publishes each one as a project card, because the platform does not have enough open projects.

**What I found.**

1. The boards Or named cannot be used the way the ask assumes. Drushim and AllJobs forbid automated collection and republishing in their terms, with liquidated damages per violation; JobMaster and JobNet forbid copying and republishing, and JobNet any systematic collection. AllJobs' operator owns XPlace, our direct competitor (section 3.1, [V]). The 18-11-26 decision (no third-party XPlace import, no cold email to publishers) already points the same way.
2. Israeli case law is friendlier than the terms. Two first-instance rulings from 2010, both won by AllJobs' operator as the aggregator, held that the raw facts of job ads are not protected, that naming the source avoids passing-off, and that site terms cannot stop the copying of unprotected facts: *Maariv v. All U Need* (Tel Aviv District Court, [V]) and *JobMaster and Drushim v. All U Need* (Central District Court, between competing job boards, [S] since I read only a news summary). Limits: first instance, 2010, no appeal history or later case law found [U], privacy duties for personal data in ads were not in issue, and a commentator criticises the second ruling (section 4). It is a reason to prefer facts over text and to credit the source, not a licence to scrape.
3. The sources that *do* grant syndication rights (Jobicy, Himalayas, We Work Remotely) are English, mostly remote, mostly full-time employee roles. Measured today: about 35 contract roles a week from Jobicy that an Israel-based freelancer could plausibly take, plus a stock of about 540 worldwide-contractor listings on Himalayas (section 3.4, [V]). That is real but modest, and it is not Israeli client demand.
4. Nothing external can give freelancers a place to *apply inside* the platform. Only listings published by the publisher (or claimed by them) can.
5. **The sites' own channels (Or's question of 07-12-26 15:07).** I found no Israeli board that offers outsiders an API, feed or MCP server. The services that sell their listings (Techmap, API.SH Drushim) crawl the boards, so the boards' terms travel with the data. One licensed feed reads employers' own applicant-tracking systems (the Job Listings API: free to try, 2,877 Israeli postings, terms that allow caching and showing postings with a link to the original), but its postings are mostly employee roles. The marketplaces' MCP servers and APIs are per-member or buyer-side tools (sections 3.5 and 17) [V].

**What I recommend.**

- **Track A, licensed external listings (small, safe, measured).** A source-adapter framework in which every source carries a machine-checked licence profile, and a source with no licence is blocked in code unless Or records a minimal-use approval for it (section 6.2). MVP: two sources with explicit terms (Jobicy, Himalayas), plus the Job Listings API as the Israeli source if a one-off count (M1, section 3.5) shows enough freelance-type postings; HR and college feeds follow. Listings live in their own collection and appear as clearly labelled link-out cards in their own section ("הזדמנויות מהרשת"); they are not counted as projects, not indexed, and have no proposal flow. A scheduled job fetches, scrubs, de-duplicates, classifies with the existing `generateWithVertex`, and publishes or holds. It ships dark behind an opt-in runtime switch. Expected LLM cost is single-digit dollars a month (section 8).
- **Track B, publisher-side supply (where native demand comes from).** Claim-a-listing, partner and agency feeds through the existing headhunter accounts, and post-once-from-a-link (extends the XPlace link import). These produce native projects freelancers can apply to in-platform. Start the cheap parts in parallel with Track A.
- **Not recommended:** any cold email to publishers; mixing external cards into the native list or its counters; indexing external listings; and, as automated sources, XPlace and other private-message marketplaces, LinkedIn, Facebook, Upwork, Freelancer.com and Careerjet (login walls or explicit bans on aggregators, and an apply path a card cannot serve). The four Israeli open boards (Drushim, AllJobs, JobMaster, JobNet) forbid copying in their terms and are **not licensed**, so they stay off by default; each can be turned on only as an owner-approved minimal pilot (section 6.2), one at a time, after a read-only dry run. Handing the fetching to a browser-automation or scraping service changes who clicks, not who is bound by the terms, and buying the same listings from a reseller does the same: the original source of each record decides (section 3.5).
- **Or's reply of 07-12-26 14:47, now part of the plan.** Or acts as counsel and approves low-key minimal use, and set four rules by how a card is applied for. (1) Private-message marketplaces such as XPlace are a technical blocker, because the response is a private message there: not published automatically. (2) Cards whose apply button leads to a site's own application link are fine. (3) Cards that submit a CV are a problem when the recipient is unknown: held or rejected. (4) HR sites, college sites and the like are fine. Separately, every external card and every MCP result is marked **בישראל** or **מחוץ לישראל**. Section 16 explains each case in plain terms.
- **An "agent"?** I recommend a scheduled, auditable pipeline with an LLM as a schema-bound classifier, not an autonomous browsing agent. Autonomy adds cost and risk and makes licence gating impossible to prove.

First decision for Or: D1 in section 13 (go on the amended Track A MVP plus Track B1/B2), after confirming the definition of "minimal" in section 6.2. D15 (vendor feeds, and a free key so that M1 can run) can be answered at the same time.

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
| MCP server | `src/lib/mcp/`: a tool is `defineTool({ name, operation, run })` (`policy.ts`), which refuses registry operations whose auth kind is `user`, `moderator` or `scheduler`, or that need an active account, a membership or a human check. Callers are already signed-in members with an active trial or membership. The operations MCP uses today are `project.list` (`optionalUser`), `catalog.read` and `agency.list` (`public`, each with a stated reason). DTOs are built field by field with `sanitizeUntrustedText` (`read-model.ts`) and never carry owner uid, contact details, client names or proposal counts. `MCP_SERVER_VERSION` is `'1.0.0'` and `mcpInstructions()` tells clients how to use the tools (`server.ts`). | An external tool needs its own MCP-only registry operation declared `public` with a reason, a field-by-field DTO, a version bump and a line in the instructions. It cannot reuse the feed's signed-in operation, and it does not touch `search_projects`. |
| Owner-initiated import | XPlace project-link and extension import with attestation, `importSource`, per-account and per-host limits (`docs/xplace-import.md`). | Template for Track B3. |
| Legal pages | `/terms`, `/privacy`; `docs/legal-data-audit.md` lists the maintenance triggers; the legal date moves when they change. | A new data category and a third-party-content clause mean a copy change that needs Or's wording. |
| Terraform TTL | `google_firestore_field ... ttl_config {}` exists for rate limits, revoked sessions, feedback. | A TTL policy on `externalProjects` would be new Terraform; the MVP uses a sweep instead and needs none. |

## 3. Source discovery: what is usable, what is not

### 3.1 Israeli boards and communities (the sources Or named)

| Source | What it is | Terms and technical limits | Risk | Verdict |
|---|---|---|---|---|
| Drushim | Largest Hebrew job board, mostly employee roles | Terms ("תקנון דרושים", updated 2026): personal use only, no commercial use, automatic collection banned, no copying, republishing or framing without a written licence, ₪50 liquidated damages per violation [V]. robots.txt disallows its job-search and job-detail API URLs that carry query strings, and offers a sitemap [V]. The sitemap of active jobs held 5,000 job URLs in the one file I opened, and a job page shows organisation, location, scope and age [V]; the apply flow was not checked [U]. Its operator, with JobMaster's, lost a 2010 suit to stop AllJobs copying ads (section 4) [S]. | High | **Not by default.** Owner-approved minimal pilot only, after a dry run (section 6.2). |
| AllJobs | Second big board, itself an aggregator | Terms (updated July 2026): §4 no copying or publishing of content, whole or part, without written permission; §5 personal use only, ₪1,000 per violation, no framing [V]. §26.10: XPlace is wholly owned by AllJobs' operator and AllJobs listings may be cross-published there [V]. robots.txt blocks some paths and offers a sitemap of active jobs [V]. | High, and the same group runs our direct competitor | **Not by default, and last in line.** Pilot only with Or's recorded approval. |
| XPlace | Freelance marketplace, direct competitor | 18-11-26 decision: no third-party import, no cold email. robots.txt `Crawl-delay: 10`, and it disallows `/*SearchProjects.xpl`, `/*SearchProviders.xpl` and `/*rest/` [V], so discovering projects is off-limits. Responding means a private message inside XPlace (Or, 07-12-26), which a card cannot serve. | High | **No.** Hard block: a technical blocker, as Or put it, on top of the 18-11-26 reasons. Owner-initiated import stays as built. |
| JobMaster | Other Hebrew board | Terms (`takanon.asp`): §10 no copying, distributing, public display or passing to a third party of any part of the site's content, "including the information", without prior written consent; job-seeker terms §14 no commercial use or publishing of the information in whole or part, §15 private job search only, §16 no use for others [V]. robots.txt blocks only `/api/` and one script, so job pages are technically open [V]. | High | **Not by default.** Owner-approved minimal pilot only. |
| JobNet | Other Hebrew board | Terms (`content.aspx?Category=875`): §8 the content is the company's exclusive property, private use only, "any attempt to collect content or information from the site in any systematic way (manually or automatically) is absolutely prohibited", and copying jobs to another site for commercial use is "a first-degree moral offence"; §9 the company claims the copyright in the ads [V]. robots.txt blocks only management, click-tracking and error pages [V]. | High | **Not by default.** Owner-approved minimal pilot only. |
| LinkedIn, Facebook groups, WhatsApp and Telegram groups | Where much Israeli freelance work really circulates | LinkedIn robots.txt: automated access prohibited without express permission [V]. Group content is private and personal data; Meta bars automated collection [I]. | High | **No.** |
| Jooble (il.jooble.org) | Aggregator with a publisher REST API | One key per country, free plan 100 requests a day, returns a snippet and a Jooble link, mostly employee roles [V]. Full API terms not read; robots.txt unreachable [U]. | Medium | **Later, maybe:** live keyword passthrough only, never bulk storage. Read the terms first. |
| Careerjet | Aggregator with a partner API | Terms forbid bulk collection, building "an independent job database, search index, or competing job search service", and AI/ML use; fixed outbound IPs required [V]. | High | **No.** |
| Employment Service (שירות התעסוקה) | Statutory placement body | 8 datasets on data.gov.il, no live vacancy feed found [S]; employee roles. | Low | **Explore:** ask whether a vacancies feed exists [U]. |
| Government tenders | Public procurement | data.gov.il holds a retrospective annual report (14,205 rows, last updated 16 Feb 2021), not a live feed [S]. The live portal (mr.gov.il) did not load for me [U]. Supplier registration makes the fit for individual freelancers low [I]. | Low | **Phase 3 idea.** |
| HR sites, colleges, universities, communities, agencies | Real freelance demand, many small boards; Or approved this type on 07-12-26 | Usually a simple feed or public pages; terms differ per site and are read per source. Each needs a one-line approval by Or and a dry run, or a one-line written permission from the site. | Low | **Yes, as simple feed sources** (RSS, JSON feed or the page's JobPosting data); partnerships stay Track B4. |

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

### 3.5 Vendor feeds, official APIs and MCP servers (Or's question of 07-12-26 15:07)

Or asked whether the sites' own channels (APIs, feeds, MCP servers) could supply the cards instead of fetching their pages, and pasted a list of candidates. I read each service's terms and, where a free sample existed, looked at its data. The verdicts are per service; the reasoning follows the table.

| Service | What it is and where its data comes from | What its terms let us do | Verdict |
|---|---|---|---|
| The Israeli boards' own channels (Drushim, AllJobs, JobMaster, JobNet, HRjobs, HRAI, the Employment Service, college boards) | I found no public API, feed or MCP server for any of them [S, the pasted list; the four boards' own terms and robots.txt, which I read, mention none]. | Nothing beyond section 3.1 | **No public channel.** The only "own channel" is a negotiated partner feed, Track B4, which Or opens. |
| **Job Listings API** (joblistingsapi.com; operator MORT, UK) | First-party reads of 13 applicant-tracking systems (Greenhouse, SmartRecruiters, Teamtailor, Workable, JazzHR, Ashby, BambooHR, Recruitee, Lever, Personio, Comeet, Pinpoint, Y Combinator): 297,456 active postings from 29,236 companies, re-read every 30 minutes. It says it never includes LinkedIn or scraped aggregators, and every record carries the original posting URL on the employer's own system [V, the vendor's statements]. Israel: 2,877 active postings, 40% of them remote [V, vendor page]. | Terms of 12 June 2026: a revocable, non-exclusive licence to use the data in our own products, cache responses and display individual postings to our users, attributing each to the original posting URL. Banned: wholesale republication or resale as a competing data product, sharing keys, evading limits, and using the data to contact applicants or employers. English law; liability capped at twelve months' fees [V]. Free plan ("evaluate and build proofs of concept"): 500 requests a month, 10 a minute, 100 records a page, a `country` filter and delta sync, no description text. Starter $99 a month ("production apps that need descriptions"); Growth $299 adds salary and role filters and cursor paging [V]. | **Yes, as the Israeli source, once a count shows enough freelance-type postings (M1, below).** The apply link is the employer's own page, so every record is `external-link` with a named recipient. |
| JobDataAPI (jobdataapi.com) | "Direct ATS-sourced" data from 100+ applicant-tracking platforms and 84,000+ companies [V, vendor statement]. Flat plans from $345 a month [V]. Its API refused my test call from this container (HTTP 403), so I could not count Israeli postings or read its data terms [U]. | Not read [U] | **Not now.** Same class as the Job Listings API at a higher price; revisit if the first source runs short of volume. |
| Techmap / JobDataFeeds (via RapidAPI and AWS Data Exchange) | 270+ sources: applicant-tracking career pages, job boards, job aggregators and employment offices. Its own Israel pages name AllJobs and Drushim among its largest Israeli sources and say it collects about 477 new Drushim postings a day; a documented sample record carries `portal: linkedin` [V]. | Its FAQ allows public display and storing postings in our own database, and bars reselling the raw postings. The purchase terms sit in the RapidAPI and AWS agreements, which I did not read [V for the FAQ, U for the agreements]. Free tier 1,000 postings a month, then about $1 per 1,000 [V]. | **Not for Israeli board data.** Under the original-source rule below, its AllJobs and Drushim records are as approval-required as the boards, and its LinkedIn records are blocked. What is left is applicant-tracking data like the row above [I]. |
| API.SH Drushim API, and Apify-style scrapers of Israeli boards | A paid API that fetches Drushim for each call (a sample response shows `cached: false`); $1 per 1,000 calls, 1,000 free credits a month [V]. The Apify listings scrape AllJobs, Drushim, JobMaster and JobNet [S]. API.SH's terms not read [U]. | The data is the board's, taken without the board's consent [I] | **No.** It changes who clicks, not who is bound (section 1). |
| Jobfinder AI | A public read-only REST API and MCP server that needs no key; it indexes public jobs, among them 21 academic sources [S, the pasted list]. | Agents may index its pages, quote brief snippets and link to its canonical pages; an agent "must not extract, reproduce, redistribute, or use" its job-page data to answer a user outside Jobfinder, except for a verified subscriber [V] | **No as a source.** Usable by hand as a research lens, or as a plain outbound link [I]. |
| Upwork MCP server and API | A per-member MCP server (OAuth with the member's own account; API keys not accepted) [V]. | Results are "for your own use" for the task the member asked; the API terms bar competing products and aggregating that hides Upwork as the source; the reply to a job is a proposal inside Upwork (sections 3.2 and 5) [V] | **Blocked** (already in `BLOCKED_SOURCES`). |
| Fiverr MCP server | A buyer-side connector: tools to find freelancers for a brief, read seller profiles, gigs and reviews, and hand a brief to Fiverr's assistant; no feed of buyers' projects [S, the connector listing and a help article]. | Not applicable | **Not a source:** it lists sellers, not work. |
| Freelancer.com MCP server and API | A "Community" connector with 61 tools, of which I saw nine, all account actions such as awarding a bid or editing a project [S]. | The API terms bar replicating or competing with Freelancer.com and cap caching at 24 hours; the reply to a project is a bid inside the platform (section 3.2) [V] | **Blocked.** |
| LinkedIn Job Posting API | Partner-only [S, the pasted list] | Not applicable | **Blocked.** |
| Comeet (an applicant-tracking system) | **Job Board API:** a partner program in which recruiters using Comeet choose to publish all or selected jobs to a partner board; the board gets a dedicated feed URL listing the positions to publish and reads it at least every 24 hours, adding, updating and removing positions. **Careers API:** needs one customer's UID and token, so it is not a public feed [V]. | Whether Comeet accepts a new board, and on what terms, I could not tell [U] | **Track B5:** a partnership Or opens; the supply is chosen by the employer. |

**What a vendor feed changes, and what it does not (the original-source rule).** A vendor never has more rights than its source has given it. A board's ban on automated collection binds whoever collects its pages; with a reseller, the reseller collects and we never touch the board's site. That removes our own automated access to the board, but not the republishing (the terms of Drushim, AllJobs, JobMaster and JobNet all ban copying or republishing a listing), and not the board's view of its own listing, with its name and link, on our card. It also makes us depend on the reseller's right to the data, which we cannot check [I]. So the plan checks the original source of every record, not the vendor (section 6.2): a record from a blocked board is dropped, one from an approval-required board waits for that board's approval exactly as a direct pilot would, and one whose original source is unknown is dropped. The vendor's own terms become its licence profile.

**Yield, and the one measurement it needs (M1).** Applicant-tracking postings are mostly employee roles. The vendor's public frozen sample (100 global records) holds 78 full-time, 11 internship, 6 contract, 3 part-time and 2 other values, and `employment_type` is free text that the source declares [V]. The Israeli share is not published, and I could not measure it without a key [U]. M1 is a one-off count that commits no code: with a free key, pull the 2,877 Israeli postings (29 requests of 100, inside the free 500 requests a month), count them by employment type, remote policy and role category, and read about 100 titles by hand to estimate how many are freelance, contract or project work. Build the adapter only if about 30 or more such Israeli listings would be active at once [I], so that the "בישראל" filter is not an empty state. The free plan carries no description text, so the Hebrew summary and the classification would rest on the title and the structured fields; that suits "facts only" and lowers confidence, and Starter adds descriptions if the count passes but the confidence does not [I]. The free plan is labelled for evaluation, so a production section probably belongs on Starter at $99 a month [I], after the terms are re-read for that plan; the vendor's acceptable-use page invites asking first, which is what the one email in D15 does.

**What this changes.** Sections 6.2 (the original-source rule), 6.3, 6.4, 6.8, 8, 9 (B5), 10 (M1, WP3b), 11, 12, 13 (D4, D11, D15) and 14 are amended, and section 17 explains it in plain terms.

## 4. Legal frame

| Topic | What I verified | Consequence for the design |
|---|---|---|
| Copyright and unjust enrichment | The Copyright Law 2007 §5 gives no protection to "a fact or datum", only to its expression. In *Maariv v. All U Need*, T.A. 1074-05 (Tel Aviv District Court, Dr. Agmon-Gonen, published 10 Oct 2010) [V, the published key holdings and extracts, not the full judgment]: AllJobs' operator took the raw details of Maariv's job ads (type, area, requirements), rewrote them in its own words and named the newspapers as its sources. Maariv had waived its copyright claim and sued for unjust enrichment, passing-off and breach of its terms. The court held that the raw information is not protected; refused unjust-enrichment relief because copyright law deliberately leaves such data in the public domain, the data belongs to the advertiser (who gains from more exposure) and the two businesses were not direct competitors; refused passing-off because naming the source prevents confusion; and held that the newspaper's and the site's no-copying terms, which presuppose a copyright in the data, do not bind as to the raw information. ₪45,000 plus VAT costs against Maariv. | We take facts, write our own short summary, never republish the ad wording beyond a short excerpt where a licence allows it, and always name the source. Limits: first instance, 2010; the defendant rewrote the facts, so the ruling is about facts and not about copying text; the court stressed that the two businesses were not direct competitors; I did not check for an appeal [U]. |
| Site terms against copying facts | *Job Master Ltd. v. All U Need Ltd.*, motions ה"פ 11359-03-09 and 11022-03-09 (Central District Court, Judge Avraham Yaakov, reported 31 Dec 2010) [S, a law-firm news article by Adv. Tal Kaplan, also cited in a 2019 Legal 500 / Mondaq article and an academic article; I did not read the judgment]. The operators of JobMaster and Drushim asked the court to stop AllJobs' operator from copying their ads in breach of their terms. Dismissed: the ads hold data and facts supplied by employers, without creativity and outside copyright, and a restriction on legitimate use of information that belongs to the public, imposed through a standard-form contract, cannot stand. ₪100,000 costs against each plaintiff (₪200,000 in all). | The closest Israeli authority to our situation, since it was between competing job boards. It supports using facts and rewriting them. It does not make scraping safe: first instance, 2010, no appeal or later case law found [U]; one commentator criticises it, noting that a contract binds its parties and that foreign courts enforce database terms (*ProCD v. Zeidenberg*) [S]; and the boards still publish the same bans, now with liquidated damages (section 3.1). |
| Database rights | As of a 2014 academic survey, Israel has no EU-style sui generis database right: a compilation is protected only for the originality of its selection and arrangement (Copyright Law 2007 §4(b)), and the Supreme Court adopted the US *Feist* originality test for databases in *Premier League v. Sports Betting Council*, C.A. 8485/08 (2010) [S, M. Bitton, Mizanei Mishpat 2014, via SSRN; later developments not checked [U]]. | A board cannot claim a database right in its listings, and neither can we in ours. What binds us is contract, so the terms of the sources we do use are followed literally (section 6.2). Counsel to confirm that nothing newer changes this [U]. |
| Contract and competitor risk | Drushim and AllJobs terms ban automation and set liquidated damages (₪50 and ₪1,000 per violation); JobMaster's terms (§10, and job-seeker terms §14 to §16) and JobNet's (§8 and §9) ban copying, public display and commercial use, and JobNet bans any systematic collection "manual or automatic" [V]. Their robots.txt files do not block job pages, so nothing technical stops a crawler; the terms are what stand in the way [V]. The two rulings above point against enforcing such terms against a non-user as to unprotected facts, but that is an inference from first-instance case law [I]. | The practical risk is a competitor group's complaint, a block, and the cost of defending even a case that is won: the first case ran from 2005 to October 2010 and the second from March 2009 to late 2010 [I, from the case numbers and the dates the rulings were published]. Unlicensed sources are blocked in code (section 6.2); any exception needs a written licence or counsel's sign-off (D9). |
| Who decides | Or acts as counsel and approves low-key minimal use (07-12-26 14:47). | The plan asked for a written licence or counsel's sign-off before any Israeli-board use (D9). Or's recorded approval, per source and within the limits of section 6.2, is the sign-off the plan asked for. It is the owner's acceptance of a business risk, which is Or's to give; it is not a legal opinion that the use is lawful. It does not change what the boards' terms say: the realistic downside is a cease-and-desist letter, an IP block or a claim under the clause (₪50 per violation at Drushim, ₪1,000 at AllJobs, as written in their terms). A short review by an outside lawyer is recommended before the first live Israeli pilot (not before the read-only dry run) and is Or's call; the registry keeps the approval record either way. |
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
10. **We never touch an application.** No CV upload, no message relay, no email sent for a user, no applicant data stored. The button only opens the source.
11. **The recipient must be identifiable.** A card is published only when the organisation is named and the apply path is the source's own page or the employer's application link. Confidential employers, agency CV pools ("send your CV to our database") and personal email addresses are held or rejected (Or's rule, 07-12-26).
12. **The market is always marked.** Every card shows **בישראל** or **מחוץ לישראל**. A card marked abroad is shown only when the work is open to a freelancer in Israel (remote worldwide, or a region that includes Israel).

How a card is applied for decides whether it is published (the `applyMode` field, section 6.4):

| Apply mode | What it means | Examples | Card copy (for Or's wording) | Pipeline |
|---|---|---|---|---|
| `external-link` | The apply button opens the employer's or organisation's own application page, or a source page that links to it | Jobicy and Himalayas (`applicationLink`), HR and college sites | "הגשת מועמדות באתר המקור" | publish |
| `source-form` | A form or CV upload on the source site, and the recipient is a named organisation | A board-hosted "send CV" for a named employer | "ההגשה מתבצעת באתר המקור. אנחנו לא מקבלים קורות חיים." | publish |
| `anonymous-recipient` | The recipient cannot be identified: confidential employer, agency CV pool, personal email only | "חברה חסויה", unnamed recruiters | none | hold, rejected by default for CV pools |
| `private-message` | The response is a private message or bid inside a marketplace | XPlace, Upwork, Freelancer.com | only if a platform ever offers a feed: "התגובה נשלחת בהודעה פרטית באתר המקור (נדרש חשבון שם)" | not published automatically (hard block) |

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
| MCP read model | yes | no | **own tool, marked by origin and market** (section 6.8) |
| Notification digests | yes | no | **no** (MVP) |
| Headhunter counters, owner lists | yes | no | **no** |
| Market marker | not stored; native projects count as Israeli-market | no | **always**: `market` is `israel` or `abroad` |
| Apply flow | proposal in the platform | demo only | **link out only**; `applyMode` decides whether a card is published (section 5) |

### 6.2 Source adapters and the licence profile ("policy as data")

Each source is a code adapter that must declare its legal basis, so adding a source cannot skip the review:

```
SourceLicence
  basis        'official-api' | 'syndication-feed' | 'open-data-licence' | 'partner-agreement' | 'publisher-submission'
               | 'vendor-licence'                  an applicant-tracking aggregator's licence; needs the original-source rule below
               | 'owner-approved-minimal'          Or acts as counsel; never for a source on the hard block list
  evidenceUrl  the terms page, the signed agreement, or (owner-approved-minimal) the recorded approval
  checkedOn    ISO date; the registry test fails when it is older than 90 days
  approval     { by, on, ref, expiresOn }          owner-approved-minimal only; expires after 90 days; ref = a thread or PR link
  attribution  { text, linkTo: 'source-listing' | 'apply-link', logo: false }
  storage      { maxAgeHours, mayCacheText }       derived from the terms (Freelancer.com: 24 h; Jobicy: unlimited)
  display      { scope: 'signed-in' | 'public' }   (Remotive-style "no sign-up gating" would force 'public')
  surfaces     { feed: boolean, mcp: boolean }     where the source's data may appear (Himalayas: feed only until it confirms MCP in writing)
  forbids      ('search-engine-feed' | 'signup-gating' | 'bulk-redistribution')[]
  minIntervalMinutes                               never below what the terms allow
  fetch        { discovery, maxPagesPerDay, minSecondsBetweenRequests }   'documented-endpoint' | 'sitemap' | 'filtered-listing'; the minimal-v1 limits below
  originalSource   vendor-licence only: how each record's own host is found (the vendor's source field and the posting URL host)

SourceAdapter
  id, name, licence
  hosts        https allow-list handed to safe fetch
  fetchBatch({ cursor, since }) -> { items: RawListing[], nextCursor }
  checkOpen?(ids) -> open | closed per id           expiry through the source when it offers it
```

- **Registry tests** fail when an adapter lacks evidence, has a stale `checkedOn` or an expired approval, enables a source with no code adapter, enables a hard-blocked source, has an `owner-approved-minimal` profile without an approval record, or is a `vendor-licence` adapter with no original-source mapping.
- **Two lists in code, each entry with a reason.** `BLOCKED_SOURCES` can never be enabled, by anyone: xplace and other private-message marketplaces, upwork, freelancer, linkedin, facebook, careerjet (a response we cannot serve, a login wall, or an explicit ban on aggregators). `APPROVAL_REQUIRED_SOURCES`: drushim, alljobs, jobmaster, jobnet. They stay off until Or records an `owner-approved-minimal` approval for that one source. Safe fetch refuses the hosts of `BLOCKED_SOURCES` unconditionally, so no licence profile can override it (a registry test fails if a blocked host appears in any adapter's allow-list), and refuses the hosts of `APPROVAL_REQUIRED_SOURCES` unless the source carries a valid, unexpired approval. That is how the policy survives a future contributor.
- **The original-source rule for vendor feeds (section 3.5).** A vendor never has more rights than its source, so the check runs on each record, not on the vendor. A `vendor-licence` adapter derives the record's original host from the vendor's source field and from the posting URL; the record is dropped and counted when that host is on `BLOCKED_SOURCES`, when it is on `APPROVAL_REQUIRED_SOURCES` and that source has no valid approval, or when no original host can be found (default-deny). The card links to the original listing and names it, and the vendor's own terms (display scope, caching, no resale, no contacting employers) are the licence profile. The check is code that runs on every vendor record before anything is stored (the first step of the prefilter, section 6.3), and the same predicate runs again when listings are read, so a later change to either list hides records that are already stored. Tests cover both levels: the registry test fails a vendor adapter that declares no original-source mapping, and a pipeline test feeds each vendor adapter one fixture record per blocked, approval-required and unknown original source and expects every one to be dropped and counted.
- **Licensed tiers use documented endpoints only.** Jobicy, Himalayas and any partner feed: no HTML crawling. **The owner-approved tier** reads public pages only, only paths that robots.txt allows, found through the site's own sitemap or a filtered listing page and never by a full crawl: no login, no bot-protection bypass, no undocumented API. A host whose robots.txt disallows the path is refused.
- **Cadence follows the licence, not the wish.** Jobicy's data is 3 hours delayed and 7 days deep, so polling every 3 to 6 hours loses nothing; Himalayas caches for 1 to 2 hours. "Constantly" means every few hours.

**Minimal, version 1: what Or's approval covers (Or confirms this definition in D1).**

1. Facts only: title as published, organisation name, location and market, employment kind, pay if published, posted date, our own summary of at most 240 characters, our own category and skills. No description text, logo, image, contact detail or personal name.
2. One link to the exact listing page at the source, with the source's name beside it. The application happens there.
3. Low volume: one request per 10 seconds per host (or the site's `Crawl-delay` when longer), at most about 200 page fetches per source per day, polling every 6 to 24 hours, and only pages likely to be freelance, contract or project work.
4. Public pages that robots.txt allows, fetched with an honest `User-Agent` that names us and points to a takedown page.
5. Stop on signal: a complaint, a burst of 403 or 429 responses, or a change in robots.txt disables the source until Or re-approves it.
6. Takedown within 2 business days, with a suppression record so a listing never comes back.
7. Approval per source, recorded, expiring after 90 days.
8. Never: login-walled pages, private-message marketplaces, an API whose licence forbids aggregators, or a listing whose recipient cannot be identified.

These limits are enforced in code and covered by tests, not left to configuration: the approval expiry, each stop-on-signal rule (complaint, 403 or 429 burst, robots.txt change), the request limits, the unconditional deny for blocked sources, and the hold of `anonymous-recipient` listings.

### 6.3 Pipeline

```
scheduler tick (every 30 min)
  -> runtime switch 'externalListings' on? per-source enabled and due? approval still valid (owner-approved sources)? lease taken?
  -> FETCH      adapter.fetchBatch through safe fetch (https, allow-list, 2 MB, 12 s, host spacing, conditional requests;
                owner-approved sources also: robots.txt re-read, the minimal-v1 limits of section 6.2, stop on 403/429 bursts)
  -> NORMALISE  strict schema per field; HTML to text; strip every email, phone, personal name, social handle;
                canonical https URL on an allowed host; length caps; content hash; keep only the fields the source's licence allows
  -> PREFILTER  free and deterministic: original-source check for vendor feeds (section 6.2), employment kind from the source,
                geo eligibility and market, language, age, blocklist,
                apply mode and recipient (an unnamed recipient or a CV pool never reaches the model), minimum length,
                de-duplication by (source, externalId) and by cross-source fingerprint
  -> CLASSIFY   one schema-bound model call per new or changed listing (section 6.6); skipped when contentHash is unchanged
  -> DECIDE     publish automatically only when every gate passes (section 7); otherwise hold; discriminatory or scam
                flags reject; a `private-message` apply mode never publishes
  -> EXPIRE     source status endpoint, feed disappearance, expiresAt (section 6.7); sweep deletes 14 days after expiry
  -> RECORD     per-run ledger and structured logs; rebuild nothing by hand
```

### 6.4 Data model

New server-only collections (the existing deny-all `firestore.rules` already cover them [I]); no migration, no composite index (the reader runs a single-field `status == 'active'` query, capped, sorted in memory, cached 5 minutes, the same trick as the headhunter plan).

```
externalSources/{sourceId}
  enabled (default false), pausedReason?, lease { owner, until } | null, cursor?, nextDueAt,
  lastRun { at, ok, fetched, kept, classified, published, held, expired, errors }, failures (consecutive),
  trust { reviewed, autoPublish }, licenceCheckedOn,
  approval? { by, on, ref, expiresOn, scope 'dry-run' | 'pilot' }   owner-approved sources only; an expired approval pauses the source
  surfaces { feed, mcp }                                             copied from the licence profile; the reader joins on it
  stoppedBy?  'complaint' | 'rate-limit' | 'robots-change' | 'approval-expired'   set by the signal rules of section 6.2

externalProjects/{sourceId__sha1(externalId)}
  origin 'external', sourceId, externalId, sourceUrl (listing page at the source), applyUrl? (only if the licence allows)
  originalHost (host of the listing's own page, checked against both source lists), via? (vendor adapter id, when a vendor supplied the record)
  title (verbatim, no HTML, <= 120), organisation? (<= 80, never a person), summaryHe (<= 240, our paraphrase),
  excerpt? (<= 400, verbatim, only if licence.storage.mayCacheText)
  employmentKind 'freelance' | 'contract' | 'project' | 'part_time', category (platform id), skills[<= 8] (platform vocabulary)
  market 'israel' | 'abroad' | 'unclear'   the base of the hiring organisation (D13); only israel and abroad can be active; unclear exists on held rows only
  workMode 'remote' | 'hybrid' | 'onsite' | 'unknown'
  geo { eligibility 'worldwide' | 'israel' | 'region', label }, pay? (as published, never converted), language 'he' | 'en'
  applyMode 'external-link' | 'source-form' | 'anonymous-recipient' | 'unclear'   only the first two can be active; the others exist on held rows (rejected
            listings are written to externalSuppressions; a private-message source never reaches this collection)
  recipientNamed boolean                         true only when the organisation is named in the listing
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
- Input: the cleaned title and description (at most about 4,000 characters), the source's own type, geo and apply-link hints, and the platform's category and skill vocabularies (`src/lib/seo/categories.ts`, `src/lib/projects/skills.ts`), so the model can only answer from our enums.
- Output (strict): `kind` (`freelance`, `contract`, `project`, `part_time`, `employee`, `other`), `israelEligible` (`yes`, `no`, `unclear`), `market` (`israel`, `abroad`, `unclear`), `workMode` (`remote`, `hybrid`, `onsite`, `unknown`), `applyMode` (`external-link`, `source-form`, `anonymous-recipient`, `private-message`, `unclear`), `recipientNamed`, `language`, `category`, up to 8 `skills`, `summaryHe` (at most 240 characters, own words, gender-neutral, no links), `flags`, `confidence`.
- **What is deterministic and what the model decides.** The adapter knows its own apply path (Jobicy and Himalayas always give an apply link to the source), so for feeds `applyMode` and the source's default market are set in code and the model only confirms or flags. For page-based sources the model reads the apply wording and the organisation line; anything it calls `unclear` or `anonymous-recipient` is held. The market starts from the source (Israeli boards `israel`, English remote feeds `abroad`) and is overridden only by an explicit signal in the listing (an Israeli company on a foreign feed, a foreign employer on an Israeli board); a conflict or no signal means `unclear`, which holds the listing.
- **Injection-safe**, same pattern as `feedback/triage.ts`: the listing sits in an untrusted delimiter block, the system rule says it is data only, the model has no tools, the output is validated against the schema, enums are clamped, URLs are stripped from the summary.
- **Cheap.** Deterministic prefilter first; a model call only for new or changed listings; a per-run cap and the global budget key.
- **Measured before it publishes anything.** A gold set of about 100 labelled listings in `tests/fixtures` and `scripts/external/eval.ts`, labelled for kind, market, apply mode and whether the recipient is named; auto-publish stays off for a source until precision on "freelance, contract, project" is at least 95% on that set, the market label is right on at least 95%, and not one anonymous-recipient or private-message listing is published; re-run on every prompt change.

### 6.7 Expiry, takedown, suppression

- **Expiry:** `expiresAt = min(the source's own expiry, fetchedAt + 30 days)`. Sources with a status endpoint (Jobicy's batch status, Himalayas' single-job lookup) are asked about active listings older than 24 hours; feed sources expire a listing after it is missing from two consecutive full-window polls. Expired listings disappear from readers at once and are deleted 14 days later by the same job; no Firestore TTL policy, so no Terraform.
- **Takedown:** `POST /api/external/report` (public, human check and per-address limit) plus a dedicated alias. A valid removal sets `removed` immediately and writes a suppression record, so a later poll can never republish it. Target response time 2 business days (D5).
- **Kill switches:** disabling `externalSources/{id}` hides all of its listings at the next cache cycle (the reader joins against source state, the same derived-visibility idea as the headhunter tag); the `externalListings` switch hides the section. An owner-approved source whose approval has expired, or whose `stoppedBy` is set (complaint, 403/429 burst, robots.txt change), is hidden the same way until Or re-approves it.
- **Circuit breaker:** 3 or more reports on one source in 24 hours pauses new publication for it and logs an ERROR for the owner.

### 6.8 Surfaces

- **Feed.** A new reader `src/lib/db/external-projects.ts` and a registry operation `externalProject.list` (signed-in, in-memory burst limit, like `feedback.ideas`). `WorkspaceHome` renders a separate section "הזדמנויות מהרשת" with its own chips and its own `ExternalProjectCard`. **Israel and abroad are marked apart (Or, 07-12-26):** every card carries a market pill, **בישראל** or **מחוץ לישראל**, beside the source pill and a work-mode chip (מרחוק, היברידי, במשרד); the first chip row is the market filter "הכול · בישראל · מחוץ לישראל" (default הכול, the choice is remembered in the browser only), followed by work mode, category and source. The reader filters on the stored `market`, so a filter never guesses, and the filter parameter is a closed enum validated on the server like the MCP input. Until an Israeli source is on, the "בישראל" chip shows an honest empty state instead of disappearing. The shared `filterFeed` can power search because it is generic, but `countAvailable` is never called on external items, and a test asserts it. Exact placement is a design step with real-CSS mock-ups before code, as was done for the headhunter tag.
- **Mixed-language cards.** English titles inside RTL cards use `dir="auto"` and `<bdi>`; tested at 390 px and 1440 px.
- **SEO and AEO policy.** External listings have no URL on our site, so there is nothing to index and no thin or duplicate page to defend: no sitemap entry, no IndexNow ping, no llms entry, no JSON-LD, never `JobPosting` (also a repo policy and a Himalayas condition). The section renders only for signed-in sessions, so crawlers see nothing. If Or later wants search value from this, the only acceptable form is an editorial hub that links out and holds no copied listing text; revisit with data, not before.
- **MCP (Or asked for market-marked results, 07-12-26).** A separate read-only tool `search_external_opportunities`, never merged into `search_projects` or `get_project`, so native results, counters and the existing contract do not change.
  - Input: optional `query`, `market` (`israel`, `abroad`, `any`; default `any`; a closed enum validated with zod), `workMode`, `category`, `skills`, `limit` (at most 20).
  - Output per item: `id`, `title`, `organisation`, `summary`, `market`, `workMode`, `employmentKind`, `category`, `skills`, `pay` as published, `postedAt`, `source { name, url }` (the listing at the source), `origin: 'external'`, and a fixed notice that it is not a Freelance Place project, has no proposals here, and is applied for on the source's site. Built field by field like `toProjectSummary`, all text through `sanitizeUntrustedText`, and nothing else: no description text, no apply internals, no classification internals.
  - New registry operation `externalProject.mcp`, auth `public` with the stated reason "the MCP transport already requires an active member; mirrors `catalog.read`", rate-limited. It must be separate from the feed's signed-in operation because `defineTool` refuses `user` operations.
  - Only sources whose licence says `surfaces.mcp: true` appear (Himalayas and the Job Listings API stay out until each confirms in writing that delivery to members' AI clients is allowed).
  - `MCP_SERVER_VERSION` goes to `1.1.0` and `mcpInstructions()` gets two lines: external opportunities are not projects, say which market each belongs to, link to the source, and leave the decision to apply to the person.
  - Ships behind the same dark switch as the feed (WP8, after the feed section has proved itself).
- **Notifications and digests.** Excluded by construction in the MVP; a digest block is a later decision (D10).
- **Analytics.** Click-out is measured with the existing generic `ui_click` event on a stable `data-analytics-id` per source (the pattern in `docs/analytics.md`), so no new event family and no server redirect. The click-out rate for the 4-week gate is those clicks over `page_view` of the workspace path; an explicit section-view event, documented in the same file, is added only if that proxy turns out too coarse.
- **Legal copy.** A short "listings from other sites" clause in `/terms` and a line in `/privacy` (report data, retention); legal date moves; Or approves wording (D6).

## 7. Moderation and quality

- **Auto-publish only when all hold:** the source is enabled, trusted and (if owner-approved) inside its approval window; kind is `freelance`, `contract` or `project`; `market` is `israel` or `abroad`; for an `abroad` listing `israelEligible` is `yes`; `applyMode` is `external-link` or `source-form` and the recipient is named (Or's rules, section 5); no flags; confidence is at least 0.8; the listing is not a duplicate; the scrubber removed nothing it should not have; and the title and organisation pass the length and character rules.
- **Hold for review:** `part_time` (D2), confidence below the bar, `unclear` market or geography, `anonymous-recipient` or `unclear` apply mode (a confidential employer, an unnamed recruiter), any personal-data flag.
- **Reject:** discriminatory requirements, scam patterns (pay-to-apply, advance fees, crypto schemes, multi-level marketing), adult or illegal work, spam reposts, agency CV-pool ads ("send your CV to our database"). A `private-message` source is not rejected listing by listing: it is a hard block at source level (section 6.2).
- **Trust ramp:** the first 25 listings of each new licensed source are always reviewed by a human, and the first 50 of each owner-approved source; after that 5% (10% for owner-approved sources) are sampled into the review queue each week; any source whose weekly audit falls below 95% precision goes back to review-only.
- **Owner-approved sources start with a dry run.** `scripts/external/dryrun.ts <source>` fetches at most about 200 pages within the minimal-v1 limits and writes a report to a file: counts, the split by apply mode, recipient and market, the share that is freelance, contract or project, and 30 sample cards exactly as they would show. It writes nothing to Firestore and publishes nothing. Or reads the report, and only then records the pilot approval. The dry run is itself a use of the source, so it carries its own recorded approval (`scope: 'dry-run'`).
- **Review tool:** script-first (`scripts/external/review.ts`, dry run by default, `--commit`), the same way as the seed and headhunter tools; a moderator API (`moderation.external.queue` and `.decide`, moderator claim plus recent MFA, audit events) when volume needs it.
- **Observability:** `logFailure` events with stable names (`external_source_failed`, `external_source_empty`, `external_parse_drop`); an ERROR when a source returns zero items for three runs while its average is above zero, since silence usually means a changed source, not a quiet market.

## 8. Cost

| Item | Estimate | Basis |
|---|---|---|
| Model calls | about $0.003 per classified listing; about $5 a month at 50 a day, about $50 a month at 500 a day | Vertex price for the configured model $0.75 per million input and $3.75 per million output tokens [S, third-party catalogue 07-12-26; confirm on Google's page]; assumed 1,800 input and 500 output tokens per listing including some thinking [I] |
| Each owner-approved Israeli pilot | about $5 to $10 a month in model calls at 50 to 100 classified listings a day; fetching stays inside the minimal-v1 ceiling of about 200 pages a day | Same price basis; the prefilter drops most employee roles before the model sees them [I]. The gate's $10 spend line (section 10) is for the two MVP sources; each pilot adds its own line and is approved together with it. |
| Vendor plan (Job Listings API), only if M1 passes | free to evaluate; about $99 a month on Starter for a production section | The vendor's pricing page [V]; that Starter is the right plan for production is my inference [I] |
| Cloud Run | well under $1 a month | At most 48 ticks a day, typically 5 to 20 seconds each, inside the existing service (1 vCPU, concurrency 4, `cpu_idle`); no new instance [I] |
| Firestore | under $1 a month | Hundreds of writes a day; the feed read is cached 5 minutes [I] |
| Cloud Scheduler | cents | One job [I] |
| Guard rails | spend is capped | `featureEnabled('ai')`, the budget guard and the new `external.classify` ceiling |
| People | the real cost | Seven work packages (section 10), a counsel review of one to two hours, and weekly moderation during the ramp |

## 9. The owner-initiated alternative (Track B): where native supply comes from

- **B1. Claim a listing.** "המודעה שלך? שייכו אותה לחשבון". The publisher signs in and proves control: a code sent to a work email they type on the listing's company domain (they initiated it, so it is transactional, not advertising), or a moderator check. The listing becomes a native `projects` document with `importSource` and an attestation, and the external record is `claimed` and suppressed. This turns every external card into an acquisition channel with a hook already attached.
- **B2. Partner and agency feeds through headhunter accounts.** An approved headhunter (the 22-11-26 feature) publishes through an authenticated bulk endpoint or a feed URL; each listing is a native project of that account, idempotent by external id, with a moderation hold for the first batch. Proposals stay in-platform. This is the quickest route to real volume where recruiters already post.
- **B3. Post once from a link.** Extends the XPlace project-link import: the owner pastes the public URL of their own listing, the server reads its `JobPosting` JSON-LD or OpenGraph data, prefills the form, and the owner attests authorship before publishing. Needs the fetch allow-list opened to arbitrary public hosts, which requires SSRF hardening (private and link-local ranges, metadata addresses, DNS pinning) and a security review first.
- **B4. Partnerships (business development).** Approach colleges, community boards, agencies and smaller Israeli boards for a one-page syndication licence; each signed partner becomes a `partner-agreement` adapter in Track A. Licensed data vendors are assessed in section 3.5: only an applicant-tracking aggregator qualifies, and resellers of the boards' pages do not.
- **B5. Applicant-tracking partner feeds (Or-led).** Applicant-tracking vendors let employers publish to partner boards. Comeet's Job Board API gives a partner board a dedicated feed of the positions its recruiters chose to send, read at least every 24 hours, with additions, updates and removals (section 3.5) [V]. That is employer-chosen supply with a named recipient, so it fits Track A as a `partner-agreement` source (the apply link comes from the feed), and an employer that wants proposals in the platform can claim a listing through B1. It needs an approach to the vendor's partner team; whether a new board is accepted, and on what terms, is unknown [U]. Employee roles will dominate, so the same freelance-type prefilter applies.

## 10. Phased rollout and MVP cut

**Phase 0, decisions (no code).** Or answers D1, D4, D5, D12, D13, D14 and D15 and confirms the "minimal, version 1" definition of section 6.2. **M1** (section 3.5), the one-off count of Israeli postings in the Job Listings API, runs in this phase once there is a free key; it commits no code. D6 and D9 are answered in principle by Or's reply of 07-12-26 14:47 (Or as counsel); the rest start on their recommended defaults. The takedown address is chosen and the Scheduler approach is approved.

**Phase 1, Track A MVP (Jobicy, Himalayas and, if M1 passes, the Job Listings API for Israel), shipped dark.**

| WP | Content | Size |
|---|---|---|
| 1 | Foundations: `ExternalProject` types (with `market`, `workMode`, `applyMode`), origin policy module and tests, adapter and licence registry with the two source lists and the age and approval tests, runtime switch, budget key, collections, reader | M |
| 2 | Pipeline: safe fetch with per-adapter allow-list, scrubber and hostile-input tests, normaliser, prefilter (market, apply mode, recipient), dedupe | M |
| 3 | Adapters: Jobicy and Himalayas with recorded fixtures from the real samples | M |
| 3b | Job Listings API adapter, only if M1 passes: `country=IL`, market from the record's country code, a daily `updated_since` sync plus a weekly full reconcile inside the free 500 requests a month (or whichever plan D15 settles on), the original-source rule, an employment-type prefilter, fixtures from the vendor's public sample | S |
| 4 | Classification: prompt, schema (market, work mode, apply mode, recipient), gates, gold set, eval script, cost counters | M |
| 5 | Publish, expiry, takedown, suppression, moderation script, report endpoint | M |
| 6 | UI: `ExternalProjectCard` with the market pill and work-mode chip, section in `WorkspaceHome` with the market filter, Hebrew copy constants, RTL and accessibility, analytics events, real-CSS mock-ups first | M |
| 7 | Ops (after approval): Scheduler job, secret, `docs/external-listings.md` runbook, terms and privacy sentences | S |
| 8 | MCP: `search_external_opportunities`, registry operation `externalProject.mcp`, field-by-field read model, version bump, instructions line; tests for the market filter, `surfaces.mcp` and that no other field leaks | S |

Go-live sequence: merge dark, run the script against production in dry-run, review the first 50 by hand, turn the switch on for the section, then enable the Scheduler job. WP8 follows once the feed section has run for a week without a quality problem.

**4-week gate (D8).** Add sources only if: an average of at least 60 active cards; at least 95% precision in a weekly audit of 30 cards; unresolved takedown requests older than 2 business days = 0; model spend at most $10 a month; no drop in native proposals per day; and a click-out rate that justifies the section (target to be set from the first two weeks of data). The weekly report also splits active cards and click-outs by market (בישראל, מחוץ לישראל), which is the evidence for or against the first Israeli pilot.

**Phase 2, Israeli supply, one source at a time (Or's 07-12-26 14:47 approvals).** Each step needs its own recorded approval and passes the same gate as the MVP sources.

| WP | Content | Size |
|---|---|---|
| 9 | A generic feed adapter for HR, college and community sites (RSS or Atom, a JSON feed, or `JobPosting` data on public pages), configured per source from its licence profile, so most such sites need no new code | M |
| 10 | The owner-approved page adapter and the dry-run command: robots check, discovery through the sitemap or a filtered listing, the minimal-v1 limits, stop-on-signal, `scripts/external/dryrun.ts`; one adapter per board, written only after Or approves that board | M each |

Order: HR and college feeds first; then a read-only dry run on one Israeli board (D14), the pilot only after Or reads the report; then the next board. AllJobs is last, or never: its operator owns XPlace, our direct competitor, which weakens the "not direct competitors" reasoning of the 2010 rulings in our case [I]. In parallel: Track B1 (claim), B2 (partner feeds) and B5 (the Comeet partner route, Or-led); We Work Remotely or other green feeds if contract yield justifies them; read Jooble's terms for a live keyword passthrough.

**Phase 3.** Partnership adapters with Israeli boards, an employee-roles decision, public editorial hubs only if data supports them, a digest block for external opportunities, and a bigger plan or a second applicant-tracking aggregator if the first one proves the yield (section 3.5). Reseller-derived board data is never a shortcut: it needs the same per-board approval as the board.

**The MVP (Phase 1) does not:** scrape any Israeli board, send any email to a publisher, create any URL for an external listing, change any native counter, take in any record whose original source is a blocked or approval-required board (even through a vendor), publish any listing whose recipient is unknown or whose reply is a private message, or add a model, a deploy file or a Terraform resource without approval.

## 11. Alternatives considered

1. Scrape the Israeli boards in full: rejected (section 3.1 and 4); fragile as well, since markup and anti-bot rules change. What remains is a minimal, owner-approved pilot per board (section 6.2): facts only, low volume, one link out, a stop on any complaint. That narrower form is what Or's reply of 07-12-26 14:47 allows.
2. Buy or use a job-data feed: assessed in section 3.5. Only an applicant-tracking aggregator qualifies (the Job Listings API, free to try); resellers of the boards' pages carry the boards' terms. The open question is freelance yield (M1), not price.
3. Live federated search against aggregator APIs (Jooble): legal only as a query-time passthrough without storage; low freelance relevance; Phase 2 reading.
4. Editorial curation by hand: legal when the terms allow it, but does not scale and has the same labelling duties.
5. Do nothing external and put all effort into Track B: viable; Track A is cheap enough to run as an experiment alongside.

## 12. Risks

| Risk | Mitigation |
|---|---|
| A source changes terms or withdraws its API | Per-source `checkedOn` and a 90-day re-verification test; zero-items alert; kill switch per source |
| Low relevance makes the section look spammy | 95% precision gate, separate section, 4-week review, no mixing with native cards |
| Visitors think they apply on our site | Section 5 copy, no bid form, a render test on every card variant, UX review |
| Legal complaint from a publisher or competitor | Licensed sources by default, owner-approved pilots only with a recorded approval (D6, D9), suppression list, 2-day takedown |
| Personal data inside ads | Scrubber with tests, model flag, review hold |
| Prompt injection through listing text | Delimiter block, no tools, schema and enum validation, URL stripping |
| Model cost drift | Prefilter, content-hash skip, per-run cap, `external.classify` ceiling, budget guard |
| Cloud Run contention | 2-minute budget, one lease per source, 30-minute cadence |
| Scope creep from a minimal pilot toward full scraping of an Israeli board | The two source lists in code, the minimal-v1 limits as adapter configuration with a test, a 90-day approval expiry, decision D9 recorded in project memory |
| An owner-approved pilot draws a cease-and-desist, an IP block or a claim (the terms still ban it) | Stop on signal (complaint, 403/429 burst, robots change), one board at a time after a dry run, takedown and suppression within 2 business days, the board's own link and name on every card. The realistic downside is a letter, a block or a claim (the terms state ₪50 per violation at Drushim and ₪1,000 at AllJobs [V]); a court order is possible in principle [I] |
| A card sends a visitor to a CV pool or an unnamed recipient | The recipient and apply-mode gates (sections 5 and 7), a gold-set rule of zero such cards published, a weekly audit, the card disclosure that we do not receive CVs |
| The Israel or abroad label is wrong | The market starts from the source and is overridden only by an explicit signal; a conflict is held; market accuracy of at least 95% is a gate; the filter uses the stored value, never a guess |
| An MCP client mixes external opportunities with native projects | A separate tool, `origin: 'external'` and a fixed notice on every item, instructions that say so, `search_projects` untouched |
| Dependence on a third-party key or vendor (Himalayas, Job Listings API) | Secret Manager, keyless low-rate fallback where the source allows one, the 90-day `checkedOn` re-verification, each source can be paused alone; a plan's request limit is a hard ceiling that the delta sync stays inside |
| A vendor feed carries records from a blocked or approval-required board | The original-source rule (sections 3.5 and 6.2): every record's own host is checked against both lists, an unknown source is dropped, fixture tests per original source, and the card names the original source |
| The applicant-tracking feed fills the section with employee roles | Employment-type prefilter, `employee` rejected by the classifier, M1 and the bar of about 30 Israeli freelance-type listings before the adapter is built, the 4-week gate |

## 13. Decisions for Or (each with a recommended default)

| # | Decision | Recommendation |
|---|---|---|
| D1 | Go on the Track A MVP (Jobicy, Himalayas), start Track B1 and B2, and confirm the "minimal, version 1" definition of section 6.2. Israeli boards follow only as owner-approved pilots (D14). | Yes. Record the two source lists in code and in project memory. **Open: this is the go-ahead.** |
| D2 | Which roles to show | Freelance, contract and project only. Part-time held for review. Employee roles stay out. |
| D3 | Where external cards live | A separate section "הזדמנויות מהרשת" in the workspace, signed-in only, outside every counter and outside SEO. |
| D4 | Infra and secrets | Approve one Scheduler job, its service account and `EXTERNAL_INGEST_SCHEDULER_EMAIL` as a separate small Terraform PR, and register free API keys for Himalayas and, if M1 passes, the Job Listings API as secrets. Until then, manual script only. |
| D5 | Takedown and claim channel | A dedicated alias plus the in-app report form, answered within 2 business days. Who answers is Or's call. |
| D6 | Legal review and copy | **Answered in principle (Or acts as counsel, 07-12-26 14:47).** Remaining: Or approves the terms and privacy sentences and the card disclosure lines (I draft them; the legal date moves). A short outside-lawyer review is recommended before the first live Israeli pilot (not before the read-only dry run); Or's approval is the owner's risk acceptance, not a legal opinion. |
| D7 | Hebrew summaries generated by AI from English listings | Yes, labelled; email Himalayas support to confirm derivative summaries are fine (Jobicy allows AI processing). |
| D8 | Success gate before adding sources | The 4-week gate in section 10. |
| D9 | Rule for sources without a licence: default-deny. **Hard block in code:** XPlace and other private-message marketplaces, LinkedIn, Facebook, Upwork, Freelancer.com, Careerjet. **Off until Or records a minimal-use approval for that one source:** Drushim, AllJobs, JobMaster, JobNet. | **Answered by Or's reply (07-12-26 14:47), in this amended form.** It replaces my earlier "never scrape" wording: Or's recorded approval, per source and expiring after 90 days, is the counsel sign-off the plan asked for. The 2010 rulings make a facts-only use arguable; the terms still ban it, and that residual risk is Or's to carry (section 4). |
| D10 | External opportunities in MCP and digests | **MCP: yes, as a separate tool marked by origin and market** (Or's request; WP8, after the feed section has run for a week). **Digests and notifications: no** until the gate. |
| D11 | Business development with Israeli boards, colleges and communities | Yes, Or-led, using the one-page licence; each signed partner becomes an adapter. The applicant-tracking partner route (B5, Comeet first) belongs here. |
| D12 | Section name, card copy and the two market labels | "הזדמנויות מהרשת" (alternative: "פרויקטים מאתרים אחרים"); the four apply-mode lines of section 5; "בישראל" and "מחוץ לישראל" (section 6.8). |
| D13 | What "in Israel" and "abroad" mean | The base of the hiring organisation, as published, with the work mode (remote, hybrid, on-site) shown beside it. So an Israeli company hiring remotely is בישראל, and a US company hiring remotely is מחוץ לישראל. A listing whose market is unclear is held. Alternative: where the work is done, which makes every remote job "abroad" or "everywhere". |
| D14 | The first Israeli-board pilot | Approve a read-only dry run of **Drushim only**, now, in parallel with the MVP build: about 200 pages, nothing stored, nothing published, a report for Or. The dry run is still automated access that Drushim's terms forbid, so approving it is a knowing, recorded choice of the same kind as the pilot, only smaller. I rank Drushim first because its terms state the lowest per-violation sum (₪50, against ₪1,000 at AllJobs), its robots.txt offers a sitemap of active jobs, and its job pages show organisation, location, scope and age [I]. The pilot is decided after Or reads the report. Then JobMaster; JobNet after it (the strictest wording: any systematic collection is "absolutely prohibited"); AllJobs last, or never. |
| D15 | Vendor feeds and the first Israeli source (Or's question of 07-12-26 15:07) | Use only applicant-tracking aggregators as vendor sources: the Job Listings API first, built only if M1 passes. Apply the original-source rule (section 6.2): never take in a blocked or approval-required board through a reseller, and a board-derived record needs the same per-board approval as the board. Or signs up for a free key (or names an address and I do) so that M1 can run, and decides who sends the one email to the vendor that I draft (MCP delivery, AI-written Hebrew summaries, production use of the free plan). **Open.** |

**Could not close in this research [U]:** Himalayas' Israel-eligible count (needs the key); Jooble's full API terms; the live government tender portal and its licence; whether the two 2010 rulings (*Maariv* and *JobMaster*) were appealed, followed or overtaken by later case law, and whether Amendment 13 changes the position for personal data inside ads (I read the *Maariv* key holdings and extracts, and only a news summary of the *JobMaster* ruling); whether Himalayas permits derivative AI summaries; how each Israeli board's apply flow works (an employer link, a board-hosted CV form, or an anonymous CV pool), whether their pages carry `JobPosting` data (my fetch tool strips scripts), what share of their ads is freelance, and whether they block datacenter addresses. The dry run of D14 answers these for one board. From the vendor-feed research: the Israeli freelance share of the Job Listings API (M1 answers it); JobDataAPI's Israeli count and data terms (its API refused my test call); Techmap's RapidAPI and AWS data agreement; whether Comeet accepts a new board; and each applicant-tracking system's own terms for the public job endpoints that the vendor reads.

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
- Vendor and official-channel pages read 07-12-26 (Or's 15:07 question): Job Listings API https://joblistingsapi.com/legal/terms , /legal/aup , /pricing , /sources , /data/countries/il and its public sample https://joblistingsapi.com/sample.json ; JobDataAPI https://jobdataapi.com/accounts/pricing/ ; Techmap https://jobdatafeeds.com/job-api , /terms , /faq , /data/countries/il , /data/portals/drushim and https://api.techmap.io/quickstart ; API.SH https://api.sh/drushim-api ; Jobfinder AI https://www.jobfinder-ai.com/terms , /developers and /auth.md ; Upwork https://www.upwork.com/ai/mcp ; Fiverr https://help.fiverr.com/hc/en-us/articles/52715474121361-Using-Fiverr-MCP-in-your-AI-agent ; Comeet https://developers.comeet.com/reference/job-board-api-overview and /careers-api-overview ; the pasted Codex answer (secondary: the list of candidates, and LinkedIn, HRjobs, HRAI and the Employment Service).
- Or's reply in the project thread, 07-12-26 14:47 (the counsel role, the four apply cases and the Israel and abroad marker); read in full in section 16.
- Repo files read for the MCP and operations design (section 2): `src/lib/mcp/policy.ts`, `server.ts`, `read-model.ts`, `tools/projects.ts`, `src/lib/security/operations.ts`, `docs/analytics.md`.

## 15. Progress log

- 07-12-26: research and plan written. No code, no deploy, no infra, no secret, no model change. Next step on Or's go (D1): work package 1 in a medium-reasoning sub-thread, coordinated by this thread; Track B1 and B2 designs can start in parallel.
- 07-12-26: plan checked against the primary pages once more. JobMaster and JobNet terms read (both ban copying; their robots.txt files do not block job pages), the second 2010 ruling and an Israeli database-protection survey added to section 4, the analytics line aligned with `docs/analytics.md`. Still open: counsel review (D6), appeal history of the 2010 rulings.
- 07-12-26 14:47 reply from Or folded in: Or acts as counsel and approves low-key minimal use; four apply cases mapped to apply modes (section 5); a new `owner-approved-minimal` licence basis with a recorded, expiring approval and two source lists in code (section 6.2); an Israel or abroad market marker on every card and every MCP result (sections 6.4, 6.8); a separate MCP tool (WP8); a read-only dry run before any Israeli-board pilot (WP10); D6, D9 and D10 amended, D13 and D14 added. Still no code, deploy file, infra, secret or model change. Section 16 explains it in plain terms.
- 07-12-26 15:07 question from Or (the sites' own channels, with a Codex list): every listed service read (section 3.5); an original-source rule (checked per record before storage and again when listings are read), a `vendor-licence` basis and an `originalHost` field added (sections 6.2 to 6.4); MCP stays off for vendor data until confirmed in writing (6.8); B5 (applicant-tracking partner feeds) added; M1 (a one-off count of Israeli postings) and WP3b added (section 10); cost, alternatives, risks and sources updated; D4 and D11 amended and D15 added; plain-terms answer in section 17. Still no code, deploy file, infra, secret or model change. Open: D15, and a free key for M1.

## 16. Or's reply of 07-12-26 14:47: how and what

**What Or said.** "I'm the counsel, I approve low-key minimal stuff, but I need to understand how and what." Four cases by how a card is applied for, and: differentiate jobs outside Israel from jobs inside it; both are good, though different, and each should be marked for user filtering and for Or's MCP-driven results.

**How: the four cases (Or's numbering).** My reading, to confirm in D1:

| Or's case | Apply mode | What happens | Which sources |
|---|---|---|---|
| 1. A board like XPlace: replying needs a private message there | `private-message` | Never published. A hard block in code, whatever any licence says. A technical blocker, not a legal one. | XPlace, Upwork, Freelancer.com, any marketplace where the reply is a bid or a private message |
| 2. The apply button leads to a site's own application link | `external-link` | Published as a link-out card: "הגשת מועמדות באתר המקור". | Jobicy, Himalayas, HR and college sites, employer pages |
| 3. The card submits a CV and we do not know the recipient | `anonymous-recipient` | Not published: held for review, or rejected when it is a CV pool. The recipient must be identifiable. | Confidential employers, "send your CV to our database" ads |
| 3b. The card submits a CV and the recipient is a named organisation (my reading of Or's "if we don't have information about the recipient") | `source-form` | Published as a link-out card that says we do not receive CVs. | A board-hosted form for a named employer |
| 4. HR websites, college websites and similar | mostly `external-link` | As case 2, through a generic feed adapter; each site gets a one-line approval or permission. | Phase 2, WP9 |

**Why cases 1 and 3 are the real problem.** A card never takes part in an application: no CV upload, no message relay, no applicant data stored; the button only opens the source. A CV sent to a recipient nobody can identify puts personal data in unknown hands, and a private-message reply cannot be served from a card at all.

**What: "low-key minimal" in concrete terms (section 6.2).** Facts only (title, organisation, place, kind, pay if published, date, our own 240-character summary); one link to the exact listing at the source; a slow pace (one request per 10 seconds per host, about 200 pages a day per source, every 6 to 24 hours); public pages that robots.txt allows, with an honest User-Agent; a stop on any complaint, 403 or 429 burst, or robots.txt change; takedown within 2 business days with a suppression record; approval per source that expires after 90 days. It never means logging in, bypassing bot protection, copying ad text, logos or contact details, or applying for anyone.

**Israel and abroad.**

- **Where it shows.** A pill **בישראל** or **מחוץ לישראל** and a work-mode chip on every card; a market filter (הכול, בישראל, מחוץ לישראל) at the top of the section; a `market` field and a `market` filter in the MCP tool `search_external_opportunities`; a split in the weekly gate report.
- **How it is decided.** The market is the base of the hiring organisation (D13). It starts from the source (an Israeli board is `israel`, an English remote feed is `abroad`) and is overridden only by an explicit signal in the listing. A conflict or no signal means `unclear`, and an unclear listing is held, never guessed.
- **Which abroad cards appear.** Only work open to someone in Israel (remote worldwide, or a region that includes Israel).
- **Why not merge it into `search_projects`.** Native projects stay untouched, so counts and the existing MCP contract do not move. External results come from their own tool, each marked `origin: 'external'` and with a fixed notice, and the MCP instructions tell clients to say which market each result belongs to.

**What changed in the plan.** Sections 1, 2, 3.1, 4, 5, 6.1 to 6.8, 7, 8, 10, 11, 12 and 13. Nothing was built.

**What still needs Or.** D1 (go, and confirm the minimal definition), D13 (what "in Israel" means), D14 (a read-only Drushim dry run now), D4 (one Scheduler job and a Himalayas key), D5 (who answers takedowns), D12 (Hebrew copy).

**The risk Or accepts by approving an Israeli board.** The boards' terms still ban automated collection, and that covers a read-only dry run too. Two 2010 first-instance rulings favour using the facts of job ads, but they are old, I found no appeal history, and a commentator disagrees with one. The realistic downside is a cease-and-desist letter, an IP block or a claim (the terms state ₪50 per violation at Drushim and ₪1,000 at AllJobs). The design limits that exposure with low volume, facts only, stop on signal and fast takedown, and cannot remove it. AllJobs carries the most, because its operator owns XPlace, our direct competitor.

## 17. Or's question of 07-12-26 15:07: the sites' own channels, in plain terms

**What Or asked.** "What about using the sites' own communication channels to extract?", with a Codex list of APIs, feeds and MCP servers. I read their terms and looked at their data (section 3.5).

**The answer, by case.**

| Case | Is there an official channel? | What happens in the plan |
|---|---|---|
| Israeli job boards (Drushim, AllJobs, JobMaster, JobNet) and the HR and college boards | No public API, feed or MCP server found. The services that sell their listings (Techmap, API.SH Drushim) collect them by crawling the boards. | Nothing changes: still off by default, one board at a time as an owner-approved pilot. A reseller does not remove the board's terms, so the plan checks the original source of every record, and a board listing that arrives through a vendor needs the same approval as the board itself. |
| Employers' own applicant-tracking systems | Yes, through an aggregator that reads them first-party: the Job Listings API (free to try, 2,877 Israeli postings, terms that allow caching and showing postings with a link to the original). | The one clean Israeli source. The apply link is the employer's own page (Or's case 2) and the recipient is named. The catch is that most of these are employee roles, so M1 counts the freelance-type ones before anything is built. |
| Freelance marketplaces (Upwork, Fiverr, Freelancer.com) | Official MCP servers and APIs exist, but they are per-member or buyer-side tools, and a reply there is a private message (Or's case 1). | Blocked, as before. Fiverr's server lists sellers, not work. |
| A real "own channel": a feed a site gives us on purpose | Only through a partnership. Comeet's partner program feeds job boards with jobs that employers chose to send. | Track B5, opened by Or. Employer-chosen supply with a named recipient is the strongest basis there is. |

**What changed in the plan.** Section 3.5 (the assessment), 6.2 to 6.4 (the original-source rule, a `vendor-licence` basis and the `originalHost` field), 6.8 (MCP stays off for vendor data until confirmed in writing), 8 (vendor plan cost), 9 (B5), 10 (M1 and WP3b), 11, 12, D4, D11 and the new D15. Nothing was built.

**What needs Or.** D15: confirm the rule, and sign up for a free Job Listings API key (or name an address and I do) so that M1 can run. One short email to the vendor, which I draft, asks whether MCP delivery to members' AI clients and AI-written Hebrew summaries count as displaying postings to our users, and whether a production section can run on the free plan; Or decides who sends it.

**What I could not settle [U].** The Israeli freelance share (M1); JobDataAPI's Israeli count and data terms (its API refused my call); Techmap's RapidAPI and AWS data agreement; whether Comeet takes a new board; each applicant-tracking system's own terms for the public job endpoints the vendor reads.

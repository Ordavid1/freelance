# Brief: show listings whose employer is not named, always held for a person (14-12-26)

Owner of the decision: Or. On 14 Dec 2026 at 18:32 Israel time he chose "Yes, show them" on the card "Show DrushimAvodot listings that hide the employer's name?" in the planning thread "Add open projects from other boards". The planning thread wrote this brief and validates the PR against it. Or merges.

## Why

Today a listing with no named employer never reaches the section: the prefilter drops it (step 3, `anonymous-recipient`) and the decision table holds it (row 7). A read-only measurement on 14 Dec at 18:12 (one complete pull, 8,400 listings, the production classifier) found 104 freelance or project listings without an employer name; 16 of them pass every other rule (14 writing and marketing, 2 video, 1 design; no CV pool or scam flag). The list and the method are in `/mnt/project-files/external-listings/14-12-26-unnamed-employer-preview.md`. The section has 7 cards today and no new named match since 8 Dec.

## What to build (general, not a DrushimAvodot exception)

1. **A per-source setting, set by an operator, never by the feed or the model.** `StoredSource.unnamedEmployer?: 'hold' | 'review'`; absent means `hold`, so nothing changes until someone sets it. Set it with the review tool, the same way as `--cadence`: `review.ts source <id> --unnamed-employer review|hold --project <p>` is a dry run, `--commit --actor <name>` writes it with an audit record. Changing it makes the source due at once (`nextDueAt = min(current, now)`), because it changes which listings qualify; the existing hourly Scheduler tick then applies it.

2. **The rule it opens is narrow and generic.** An unnamed employer is allowed only when the setting is `review` AND the candidate's `applyMode` is `external-link` to the source's own hosts, that is, the application happens on the source platform itself. Any other apply mode (a form or a CV sent to an unknown recipient) keeps today's hold. Put this condition in one exported helper that the prefilter, the decision table and the review tool all call.

3. **Prefilter step 3.** It drops `anonymous-recipient` unless the helper allows the listing. Keep `prefilter()` pure: the run passes the source's setting in (merged into the policy or the context), and the code-level `DRUSHIMAVODOT_PREFILTER_POLICY` stays as it is. The dry-run script (`scripts/external/ingest.ts`) may take an optional `--unnamed-employer review` flag so a dry run can show the effect; its default stays `hold`.

4. **Fingerprint for an empty organisation.** `fingerprint(title, organisation)` with an empty organisation keys on the title alone, so different jobs with the same generic title ("מנהל/ת סושיאל") would collapse as duplicates, here and across sources. When the organisation is empty, add the normalised excerpt (or a fixed-length prefix of it) to the basis, so only true reposts collide. Fingerprints of named listings must not change (no stored document needs a migration).

5. **One decision table, and a person always decides an unnamed employer.** Row 7 becomes: not named and not allowed, `held('anonymous-recipient')` as today (not approvable). Not named and allowed: rows 8 and 9 still apply, but row 9 treats such a listing as if auto-publish were off, whatever `trust.autoPublish` says, and holds it as `unnamed-employer` until a human mark exists (`existing.reviewed`). So turning auto-publish on later never publishes an unnamed employer by itself. A human mark keeps working exactly as it does for named listings (see the `reviewed` comment in `buildListing`). Add `unnamed-employer` to `HOLD_REASONS` and to `REVIEW_APPROVABLE`.

6. **Remove the duplicated rules in the review tool (root cause).** `src/lib/external/review.ts` keeps its own `INDEPENDENT_KINDS` and `REJECT_FLAGS` lists and its own rows 3 to 8 in `classificationProblem`. Export the rule check from `decide.ts` and call it from `classificationProblem`, passing the source's setting, which `approve` already reads in its transaction. Approving an unnamed-employer listing then succeeds when the setting is `review` and fails with `RULES_FAIL` when it is `hold`.

7. **The card needs no new copy.** `src/components/external-project-card.tsx` already leaves out the advertiser row when `organisation` is empty. Add a UI test that pins it. Do not add or change any user-facing text (copy is Or's).

8. **Stats and listing.** `stats` shows the setting, and `holdReasons` counts `unnamed-employer`; `list --reason unnamed-employer` works.

## Tests (node test files under `tests/`, next to the existing `external-*` ones)

- Decision table: unnamed and not allowed, `anonymous-recipient`; unnamed and allowed with auto-publish off and on, `unnamed-employer` in both; with a human mark, active; allowed but `applyMode` not `external-link`, `anonymous-recipient`; flags and low confidence still add their reasons; a named listing behaves exactly as before.
- Prefilter: step 3 with the setting `hold` and `review`; the fingerprint for an empty organisation differs for two jobs with the same title and different text and matches for a repost; a named fingerprint is unchanged (pin one known value).
- Review tool: approve an `unnamed-employer` listing with the setting `review` (ok) and `hold` (`RULES_FAIL`); `anonymous-recipient` stays `NOT_APPROVABLE`; the `--unnamed-employer` source op: dry run, commit with an audit record, refusal of other values, `nextDueAt` made due.
- Run: a fake feed with one unnamed listing ends held `unnamed-employer` with auto-publish on; the same listing with the setting `hold` is dropped at the prefilter, as today.
- UI: a card with an empty organisation renders no advertiser row.
- The six required checks stay green.

## Out of scope

No change to the classifier prompt, the model or `VERTEX_MODEL_ID`. No change to the kind, category or market gates. No new copy, no MCP surface, no deploy file, Terraform or secret. No production write from the coding thread: setting the source and the first run are done by the planning thread after the merge and deploy.

## The plan file rides on this PR

Add this brief as `.claude/plans/14-12-26-external-listings-unnamed-employer.md`, and update `.claude/plans/07-12-26-External-Projects-Aggregation.md` (a dated status line at the top, the decisions in section 13, and a progress-log entry in section 15) with these facts, as written:

- Section live since 13-12-26 23:26 Israel for every signed-in member; Or: "Keep it on until told otherwise".
- D4: the Scheduler job was created on 14-12-26 between 11:38 and 11:44 Israel (service account `freelance-external-ingest`, job `freelance-external-listings`, an hourly tick at minute 23 UTC, a daily cadence of 1440 minutes from PR #108); its Terraform copy is PR #111, with no apply.
- The per-job open check (an hourly call per shown card): Or declined it on 14-12-26 12:01 ("daily pull only").
- D12: the section name and the card wording are kept as shown (Or, 14-12-26 12:04).
- D6: the terms section "מודעות מאתרים אחרים" and the privacy sentence were approved word for word on 14-12-26 12:05 and merged as PR #112 (live after the 12:30 deploy).
- D5: Or, 14-12-26 12:07: "claude alerts not deciding. i decide". A daily alert-only check at 15:07 Israel and an "Outside-project requests" card on the admin board; Or decides each request.
- Rule 3 (no named employer): on 14-12-26 18:32 Or chose to show such listings where the application happens on the source's own site, each held for his approval (this PR). The 18:12 measurement: 8,400 listings, 53 named candidates (7 live), 104 unnamed candidates, 16 of which pass every other rule.

## After the merge (planning thread)

Check the deploy, then `review.ts source drushimavodot --unnamed-employer review --commit --actor claude-for-or` (Or's tap is the approval). The next tick classifies the new candidates: about 100 model calls, about 165,000 tokens, at most 60 calls per run, with unfinished work retried on the 60-minute floor. The listings then wait as `unnamed-employer` holds, and Or approves each one.

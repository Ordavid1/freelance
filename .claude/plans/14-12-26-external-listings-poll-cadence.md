# External listings: per-source pull cadence (daily pull for DrushimAvodot)

Date 14-12-26. Planning thread validates, a coding thread builds. Requested by Or, who tapped "Daily pull" at 10:05 Israel on 14 Dec on the card "Pull the feed every hour, or only once a day?" after asking for "a daily job that refresh to check what's closed and what's new".

## Why

- Today the pull interval is the licence floor (`minIntervalMinutes`, 60 for DrushimAvodot) in three places: `run.ts` (`intervalMs`: next due after a complete pull, and the failure backoff), and `public.ts` (`sourceIsLive`: the reader hides a source whose last complete pull is older than 3 x the floor).
- A daily pull with today's code would show the cards for 3 hours a day. The feed's own terms recommend one pull an hour and say a job that leaves the feed must not be shown. Or chose daily knowing a closed job can stay on a card for up to a day. So the cadence has to become a stored operator setting and the reader window has to follow it.
- Default behaviour of every source must stay exactly what it is today (hourly, window 180 minutes).

## Build

1. [DONE] New pure module `src/lib/external/cadence.ts` (no server-only, no Firestore, so `public.ts` can import it):
   - `MAX_POLL_MINUTES = 1440` and `DUE_SLACK_MS = 5 * 60_000`.
   - `effectivePollMinutes(licence, source)`: the licence floor when `source.pollEveryMinutes` is missing, not a finite integer, below the floor or above 1440 (fail safe: fall back to the faster, compliant cadence); otherwise that value.
   - `staleAfterMs(licence, source)`: `(effectivePollMinutes + 2 * minIntervalMinutes) * 60_000`. At the default this equals today's 3 x floor (180 minutes). At 1440 it is 1560 minutes (26 h): the cadence plus two floor intervals of grace, so one failed attempt can retry before the section hides. Beyond that the section hides itself, because a job that left the feed must not be shown.
   - `nextDueAfterPull(startedAt, licence, source)`: `startedAt + max(floorMs, pollMs - slackMs)`, with the slack only when the cadence is above the floor. The slack lets a fixed-time tick (Cloud Scheduler every 10 minutes) run on time the next day instead of being skipped a few seconds early and drifting 10 minutes later every day. The slack must stay below the Scheduler tick interval, and the gap never goes under the floor. Comment both facts in the code.
2. [DONE] `store.ts`: add `pollEveryMinutes?: number` to `StoredSource`. Set by an operator only, never from the feed or the model.
3. [DONE] `run.ts`:
   - After a complete pull, schedule the next one with `nextDueAfterPull` (the line `sourcePatch.nextDueAt = startedAt + intervalMs`).
   - Keep the licence floor (`intervalMs`) for the failure backoff (both places: 2 h, 4 h, 6 h cap, even at daily) and for the suspicious-shrink case (retry at the floor, as today at hourly). Say so in a comment.
   - Unfinished work retries at the floor: when the run leaves a listing deferred (`summary.deferred`) or held as `unclassified` (a model failure with attempts left; once `CLASSIFICATION_ATTEMPTS` is used it becomes `classification-failed` and does not count), the next attempt is at the floor, not a day away. `processPull` has to hand that count back (an `unclassified` or `retryPending` field on the run summary is fine).
4. [DONE] `public.ts`: `sourceIsLive` uses `staleAfterMs(licence, source)`. Same call shape (it already gets the source). Update its doc comment.
5. [DONE] CLI: `review.ts source <id> --cadence <minutes>|default` (`SourceOp` in `src/lib/external/review.ts`, parsing and usage text in `scripts/external/review.ts`). Validate: integer, floor <= minutes <= 1440, adapter registered; `default` clears the field. Dry run by default; `--commit --actor` writes with the same audit record as the other source ops. On a change set `nextDueAt = min(current nextDueAt, lastCompletePullAt + the new gap)`, so a faster cadence takes effect at once and a slower one never pulls early. `stats` also prints the effective cadence and `visibleUntil` (`lastCompletePullAt` + `staleAfterMs`).
6. [DONE] Docs: `docs/external-listings.md` (runbook step 5, the source document fields, the CLI table, and a short "pull cadence" paragraph with the window formula and the slack-versus-tick rule). Copy this plan to `.claude/plans/14-12-26-external-listings-poll-cadence.md` in the PR and mark each item done when it is.

## Tests (`npm run test:external`, plus `npm run typecheck`)

- `cadence.ts`: missing, below floor, above max, NaN, float and valid values; `staleAfterMs` is 180 minutes at the default and 1560 at 1440; the gap after a pull is 60 minutes at the default, 1435 at 1440 and never under the floor.
- `run`: a complete pull at 1440 sets `nextDueAt` as above and at the default is unchanged; the failure backoff at 1440 is still 2 h then 4 h (floor based); a suspicious shrink retries at the floor; unfinished work (deferred, or unclassified with attempts left) is due again at the floor and an exhausted one is not; a simulated week of ticks every 10 minutes with a few seconds of start jitter runs exactly once a day at the same time of day.
- `public`: `sourceIsLive` is true at 25 h 59 min and false at 26 h 01 min with 1440; the default boundary stays exactly 3 h.
- review CLI: range errors, dry run writes nothing, commit writes and audits, `default` clears, the `nextDueAt` adjustment in both directions, `stats` output.
- Existing darkness, reader and run tests stay green without edits other than the new cases.

Status 14-12-26: items 1 to 6 and all listed tests are done (`npm run test:external`, `npm run typecheck`). Unfinished work is counted as `summary.unclassified` (new field on `RunSummary`). `default` is stored by rewriting the source document in a transaction (like `--resume`), not a field delete.

## Not in this change

No change to the default cadence in code (it stays hourly; Claude sets DrushimAvodot to 1440 in production with the CLI after Or merges and says yes). No Terraform, Cloud Scheduler, service account or environment changes, no deploy files, no model or prompt changes, no change to the licence object (the floor stays 60), no new dependencies, no per-job open check.

## Hand-off

Branch from the latest main (tip e40fbd4 at planning time). Open the PR ready for review (not a draft) with the attribution lines from the session context; all checks green; read the Claude and Codex review comments and answer them before saying it is ready. Do not merge. Post the PR link and anything that differs from this plan.

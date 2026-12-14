# Plan: classify token limit and cadence anchor (14-12-26)

Decision: D21 in `07-12-26-External-Projects-Aggregation.md`. Brief: `external-listings/14-12-26-classify-token-limit-brief.md`. Or merges.

## Problem

- 14-12-26: 15 of 218 classify calls failed. Some listings fail on every try (34886, 40704, 36285) and end `classification-failed` after 3 attempts, unseen.
- Cause (measured): `maxOutputTokens: 1024` also bounds the hidden reasoning of a thinking model. Unclear listings reason 800 to 1,500 tokens, end with `MAX_TOKENS`, and `generateWithVertex` throws on any finish reason but `STOP`. At 4,096 all three answer (thoughts 1,275 / 1,536 / 1,371).
- The run log held only a count, so the reason was invisible.
- Every failure retries at the 60 minute floor, and the clean retry scheduled `its own start + 1435 min`, so the daily pull time drifted later each day with a failure.

## Out of scope (unchanged)

Model, prompt (`EXTERNAL_CLASSIFY_PROMPT_VERSION`), response schema, temperature, per-run limits, thinking level or budget, `src/lib/feedback/triage.ts` (also 1024, not measured), deploy files, Terraform, secrets.

## Changes

1. [x] `classify.ts`: `CLASSIFY_MAX_OUTPUT_TOKENS = 4096` (exported, commented: for thinking models the cap bounds reasoning plus answer).
2. [x] `src/lib/ai.ts`: `VertexIncompleteError extends Error` (exported; `finishReason`, `inputTokens`, `outputTokens`, `thoughtTokens`, `totalTokens`; same message). Only that throw changed.
3. [x] `classify.ts`: `ClassifyFailure` gains `truncated` (a `MAX_TOKENS` incomplete error, detected by `name` / `finishReason`, so an injected `generate` can raise it). No other code switches over `ClassifyFailure`. `run.ts`: `RunSummary.classifyReasons` counts failures per reason; `external_classify_failed` logs `reasons`. No Firestore schema change.
4. [x] Cadence anchor. `StoredSource.cadenceAnchorAt` (optional epoch ms) is the start of the last run that was due by the cadence. `cadence.ts` `cadenceAnchor(startedAt, licence, source)`: a run that starts before `anchor + gap` (the `nextDueAfterPull` gap) is a retry and keeps the stored anchor; any other run, including a missing anchor, an anchor in the future, or one whose cadence has already passed (long backoff), becomes the new anchor at its own start. A clean run sets `nextDueAt = max(start + licence floor, nextDueAfterPull(anchor))` (the floor clamp from Codex's review on PR #117). Retries and failure backoff (`start + interval`, `2^failures`) are unchanged. `review.ts source --unnamed-employer` makes the source due now and keeps the anchor: a due-now pull is a one-off extra pull, not a new schedule, so that run counts as a retry and the daily time stays. At the floor cadence every run is cadence-due, so nothing changes there.
5. [x] Unit tests (mocks): `tests/external-classify.test.mjs`, `external-cadence.test.mjs`, `external-run.test.mjs`, `external-unnamed-employer.test.mjs`, `security-ai-controls.test.mjs`. Two existing run tests that pinned the drift (clean retry = own start + 1435) now pin the anchor.
6. [x] Plan files: D21 and this file.

## Still to do (Or / planning thread)

- [x] Run `scripts/external/eval.ts` before and after with the production model (gemini-3.8-flash, 74 labelled listings). Before: 73 classified, 1 error, precision 100%, market 97.3%, missed publishable 4, PASS. After: 74 classified, 0 failures, precision 100%, market 98.6%, missed publishable 3, PASS. The one listing that failed before now answers; no other metric got worse.
- [x] Re-run 34886, 40704, 36285 through `classifyListing` with the script generate, twice each: 6 of 6 answered (reasoning 884 to 2,273 tokens, answer 69 to 80), all `other`.
- [ ] After merge: watch the next daily run (classify failures near 0, `reasons` in the log, `nextDueAt` on the anchor). Tell Or if a listing already at `classification-failed` is in our categories.

- [x] Parity: `scripts/external/vertex.ts` throws the same `VertexIncompleteError` (shared plain module `src/lib/vertex-incomplete.ts`, re-exported by `ai.ts`), so ingest.ts and eval.ts also report `truncated`.

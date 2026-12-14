// WP5: one source run (slice 2 brief 2.3, steps 1 to 7). Every effect is injected (`RunDeps`), so the route, the script and
// the tests share this code. Counts only in runs and logs: no listing text ever reaches them.
import type { Firestore } from 'firebase-admin/firestore';
import { decide, shouldAudit } from './decide.ts';
import type { Decision, HoldReason } from './decide.ts';
import { listingDocId } from './store.ts';
import {
  addRun, deleteListing, findByFingerprint, getSource, listSuppressions, loadListings, patchSource, releaseLease, setSuppression,
  sweep, takeLease, writeListingGuarded,
} from './store.ts';
import type { StoredClassification, StoredListing, StoredSource } from './store.ts';
import type { ClassifyOutcome } from './classify.ts';
import { cadenceAnchor, nextDueAfterPull } from './cadence.ts';
import { planExpiry } from './expiry.ts';
import { normaliseListing } from './normalise.ts';
import { createSeenSet, prefilter } from './prefilter.ts';
import type { PrefilterPolicy, PrefilterResult } from './prefilter.ts';
import type { SourceAdapter } from './licence.ts';
import { ADAPTERS, validateAdapter } from './registry.ts';
import { DRUSHIMAVODOT_PREFILTER_POLICY, fetchFullPull } from './sources/drushimavodot.ts';
import type { FullPull } from './sources/drushimavodot.ts';
import type { ExternalCandidate, ExternalSourceId } from './types.ts';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
export const MAX_LISTING_LIFETIME_DAYS = 30;
export const MAX_MODEL_CALLS_PER_RUN = 60;
export const MAX_PARALLEL_CLASSIFY = 3;
export const RUN_WALL_CLOCK_MS = 150_000;
export const MAX_BACKOFF_MS = 6 * HOUR_MS;
export const PAUSE_AFTER_FAILURES = 5;
export const PARSE_DROP_SHARE = 0.01;

export type RunLogEntry = { severity: 'INFO' | 'WARNING' | 'ERROR'; event: string; [key: string]: unknown };

export type RunDeps = {
  db: Firestore;
  fetchJson: (url: string) => Promise<unknown>;
  /** One model call for one candidate; never throws (a throw is treated as an error outcome anyway). */
  classify: (candidate: ExternalCandidate) => Promise<ClassifyOutcome>;
  /** Epoch ms; also the wall clock of the 150 s cap. */
  now: () => number;
  /** Lease owner, unique per invocation. */
  owner: string;
  log: (entry: RunLogEntry) => void;
  /** Called once after a run that touched the source, so the public reader's cache is refreshed. */
  revalidate: () => void;
  promptVersion: string;
  newId?: () => string;
};

export type SkipReason = 'source-missing' | 'disabled' | 'paused' | 'not-due' | 'lease-held' | 'licence-invalid' | 'no-profile';

export type RunSummary = {
  sourceId: string;
  /** `skipped`: nothing was fetched. `ran`: a pull was attempted (it may have failed: see `ok`). */
  status: 'skipped' | 'ran';
  skipReason?: SkipReason;
  ok: boolean;
  durationMs: number;
  pulled: number;
  candidates: number;
  malformed: number;
  duplicates: number;
  unchanged: number;
  modelCalls: number;
  classified: number;
  deferred: number;
  /** Listings left held as `unclassified` with model attempts still left: work a later run finishes. */
  unclassified: number;
  /** Failed classify calls per reason (`truncated`, `error`, `timeout`, `invalid`, ...), for the `external_classify_failed` log line. */
  classifyReasons: Record<string, number>;
  /** Listings whose processing threw (a Firestore failure on one item): their change was not applied, so a later run must redo them. */
  itemFailures: number;
  published: number;
  held: number;
  rejected: number;
  expired: number;
  errors: number;
  swept: number;
  /** Writes refused because a suppression or a takedown arrived meanwhile. */
  skipped: number;
};

type SourceProfile = { policy: PrefilterPolicy; pull: (deps: { fetchJson: (url: string) => Promise<unknown>; now: () => number }) => Promise<FullPull> };

// The only source-specific wiring: how an adapter's feed is read in full and which prefilter policy applies to it.
const PROFILES: Record<string, SourceProfile> = {
  drushimavodot: { policy: DRUSHIMAVODOT_PREFILTER_POLICY, pull: fetchFullPull },
};

function emptySummary(sourceId: string): RunSummary {
  return {
    sourceId, status: 'skipped', ok: true, durationMs: 0, pulled: 0, candidates: 0, malformed: 0, duplicates: 0, unchanged: 0,
    modelCalls: 0, classifyReasons: {}, classified: 0, deferred: 0, unclassified: 0, itemFailures: 0, published: 0, held: 0, rejected: 0, expired: 0, errors: 0, swept: 0, skipped: 0,
  };
}

const skipped = (sourceId: string, skipReason: SkipReason): RunSummary => ({ ...emptySummary(sourceId), skipReason });

function messageOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 200);
}

function toStoredClassification(outcome: Extract<ClassifyOutcome, { ok: true }>, fallbackPromptVersion: string, at: number): StoredClassification {
  const c = outcome.classification;
  return {
    promptVersion: outcome.promptVersion || fallbackPromptVersion,
    model: outcome.model || '',
    kind: c.kind, market: c.market, workMode: c.workMode, recipientNamed: c.recipientNamed,
    category: c.category, language: c.language, flags: [...c.flags], confidence: c.confidence, decidedAt: at,
  };
}

/** The stored document for a candidate: new, or the content refresh of an existing one. The caller sets status and hold. */
function buildListing(args: {
  id: string;
  autoPublish: boolean;
  candidate: ExternalCandidate;
  existing: StoredListing | null;
  classification: StoredClassification | null;
  attempts: number;
  decision: Extract<Decision, { outcome: 'held' | 'active' }>;
  now: number;
}): StoredListing {
  const { candidate, existing, classification, decision, now } = args;
  const active = decision.outcome === 'active';
  const expiresAt = existing ? Math.min(existing.expiresAt, candidate.expiresAt) : Math.min(candidate.expiresAt, now + MAX_LISTING_LIFETIME_DAYS * DAY_MS);
  return {
    origin: 'external',
    sourceId: candidate.sourceId,
    externalId: candidate.externalId,
    sourceUrl: candidate.sourceUrl,
    title: candidate.title,
    organisation: candidate.organisation,
    location: candidate.location,
    excerpt: candidate.excerpt,
    employmentKind: candidate.employmentKind,
    workMode: classification && classification.workMode !== 'unknown' ? classification.workMode : candidate.workMode,
    ...(candidate.pay ? { pay: candidate.pay } : {}),
    category: classification?.category ?? 'none',
    skills: [],
    market: classification?.market ?? candidate.marketHint,
    applyMode: candidate.applyMode,
    postedAt: candidate.postedAt,
    fetchedAt: existing?.fetchedAt ?? now,
    lastSeenAt: now,
    expiresAt,
    status: active ? 'active' : 'held',
    hold: active ? null : { reasons: [...(decision as { reasons: HoldReason[] }).reasons], at: now },
    classification,
    classifyAttempts: args.attempts,
    // A human mark only survives while the new content still passes rows 1 to 8, i.e. when the outcome is active.
    reviewed: active ? existing?.reviewed ?? null : null,
    // Sampling applies to what the run itself publishes (never a human-approved listing) and never overwrites a mark.
    audit: existing?.audit ?? (active && args.autoPublish && !existing?.reviewed ? (shouldAudit(args.id) ? 'pending' : null) : null),
    contentHash: candidate.contentHash,
    fingerprint: candidate.fingerprint,
  };
}

type Work = {
  id: string;
  candidate: ExternalCandidate;
  existing: StoredListing | null;
  /** Attempts already counted for this very content. */
  baseAttempts: number;
};

export async function runSource(adapter: SourceAdapter, deps: RunDeps): Promise<RunSummary> {
  const sourceId = adapter.id;
  const { db } = deps;
  const startedAt = deps.now();

  // 1. guards
  const profile = PROFILES[sourceId];
  if (!profile) return skipped(sourceId, 'no-profile');
  const guard = (source: StoredSource | null): SkipReason | null => {
    if (!source) return 'source-missing';
    if (source.enabled !== true) return 'disabled';
    if (source.pausedReason) return 'paused';
    if (typeof source.nextDueAt === 'number' && source.nextDueAt > deps.now()) return 'not-due';
    return null;
  };
  const before = await getSource(db, sourceId);
  const early = guard(before);
  if (early) return skipped(sourceId, early);
  if (!(await takeLease(db, sourceId, deps.owner, deps.now()))) return skipped(sourceId, 'lease-held');

  const summary = emptySummary(sourceId);
  summary.status = 'ran';
  try {
    const source = await getSource(db, sourceId);
    const late = guard(source);
    if (late || !source) { summary.status = 'skipped'; summary.skipReason = late ?? 'source-missing'; return summary; }

    const problems = validateAdapter(adapter, { now: deps.now() });
    if (problems.length > 0) {
      await patchSource(db, sourceId, { pausedReason: 'licence-invalid' });
      deps.log({ severity: 'ERROR', event: 'external_source_failed', sourceId, reason: 'licence-invalid', problems });
      summary.status = 'skipped'; summary.skipReason = 'licence-invalid'; summary.ok = false; summary.errors = 1;
      return summary;
    }

    await runLeased(adapter, profile, source, deps, summary, startedAt);
    return summary;
  } finally {
    await releaseLease(db, sourceId, deps.owner).catch(() => false);
  }
}

async function runLeased(adapter: SourceAdapter, profile: SourceProfile, source: StoredSource, deps: RunDeps, summary: RunSummary, startedAt: number): Promise<void> {
  const { db } = deps;
  const sourceId = adapter.id as ExternalSourceId;
  // The licence floor: the failure backoff, the suspicious-shrink retry and unfinished work all retry at the floor, even
  // when the source's cadence is a day. Only a clean complete pull is scheduled by the cadence (`nextDueAfterPull`).
  const intervalMs = adapter.licence.minIntervalMinutes * 60_000;
  // The anchor of the daily time: this run's start when it is due by the cadence, the stored one when it is a retry.
  const anchorAt = cadenceAnchor(startedAt, adapter.licence, source);
  const sourcePatch: Record<string, unknown> = { licenceCheckedOn: adapter.licence.checkedOn, surfaces: adapter.licence.surfaces, cadenceAnchorAt: anchorAt };
  let tokens: { input: number; output: number } | null = null;
  // The current state of every stored listing of this source, kept up to date as we write.
  const current = new Map<string, StoredListing>();
  const suppressed = new Set<string>();

  // False when a suppression or takedown arrived meanwhile: counted as skipped, and the id leaves the in-memory state.
  const put = async (id: string, listing: StoredListing): Promise<boolean> => {
    if (await writeListingGuarded(db, id, listing)) { current.set(id, listing); return true; }
    current.delete(id); suppressed.add(id); summary.skipped += 1;
    return false;
  };

  try {
    // 2. pull
    let refused = false;
    const fetchJson = async (url: string) => {
      try { return await deps.fetchJson(url); } catch (error) {
        const status = (error as { status?: unknown } | null)?.status;
        if (status === 403 || status === 410) refused = true;
        throw error;
      }
    };
    const pull = await profile.pull({ fetchJson, now: deps.now });
    summary.pulled = pull.ids.size;
    if (pull.attribution) sourcePatch.attribution = pull.attribution;

    if (!pull.complete) {
      summary.ok = false; summary.errors += 1;
      const failures = (source.failures ?? 0) + 1;
      const now = deps.now();
      sourcePatch.failures = failures;
      sourcePatch.nextDueAt = now + Math.min(MAX_BACKOFF_MS, intervalMs * 2 ** failures);
      deps.log({ severity: 'ERROR', event: 'external_source_failed', sourceId, reason: pull.incompleteReason ?? 'incomplete', failures, refused });
      if (refused) {
        sourcePatch.pausedReason = 'source-refused';
        deps.log({ severity: 'ERROR', event: 'external_source_failed', sourceId, reason: 'source-refused', paused: true });
      } else if (failures >= PAUSE_AFTER_FAILURES) {
        sourcePatch.pausedReason = 'failures';
        deps.log({ severity: 'ERROR', event: 'external_source_failed', sourceId, reason: 'failures', failures, paused: true });
      }
    } else {
      summary.malformed = pull.skippedMalformed;
    }

    // 3. stored listings, loaded once
    const entries = await loadListings(db, sourceId);
    for (const { id, listing } of entries) current.set(id, listing);
    for (const { id } of await listSuppressions(db, sourceId)) suppressed.add(id);

    if (pull.complete) {
      tokens = await processPull({ adapter, profile, deps, summary, pull, current, suppressed, source, startedAt, put });
    }

    // 5. expiry, only after a complete pull
    if (pull.complete) {
      const storedByExternal = new Map<string, string>();
      for (const [id, listing] of current) if (listing.status === 'held' || listing.status === 'active') storedByExternal.set(listing.externalId, id);
      const plan = planExpiry({ storedIds: storedByExternal.keys(), pull, lastCompleteCount: source.lastCompleteCount ?? null });
      for (const externalId of plan.expireIds) {
        const id = storedByExternal.get(externalId);
        const listing = id ? current.get(id) : undefined;
        if (!id || !listing) continue;
        const now = deps.now();
        if (await put(id, { ...listing, status: 'expired', endedAt: now, endedReason: 'left-feed' })) summary.expired += 1;
      }
      if (plan.reason === 'suspicious-shrink') {
        summary.errors += 1;
        deps.log({ severity: 'ERROR', event: 'external_source_shrink', sourceId, pulled: pull.ids.size, lastCompleteCount: source.lastCompleteCount ?? null, message: plan.error });
      } else {
        sourcePatch.lastCompletePullAt = deps.now();
        sourcePatch.lastCompleteCount = pull.ids.size;
      }
      sourcePatch.failures = 0;
      // From the anchor (the start of the last cadence-due run), so neither the run time nor a retry moves the daily time. A shrink and unfinished work retry at the floor.
      const retryAtFloor = plan.reason === 'suspicious-shrink' || summary.deferred > 0 || summary.unclassified > 0 || summary.itemFailures > 0;
      // Never sooner than the licence floor after this run, even when a late retry sits close to the anchored time.
      sourcePatch.nextDueAt = retryAtFloor ? startedAt + intervalMs : Math.max(startedAt + intervalMs, nextDueAfterPull(anchorAt, adapter.licence, source));
    }

    // 5b. age, on every run
    const ageNow = deps.now();
    for (const [id, listing] of [...current]) {
      if ((listing.status === 'held' || listing.status === 'active') && listing.expiresAt <= ageNow) {
        if (await put(id, { ...listing, status: 'expired', endedAt: ageNow, endedReason: 'age' })) summary.expired += 1;
      }
    }
  } catch (error) {
    // Anything unexpected counts as a failed run: back off like a failed pull.
    summary.ok = false; summary.errors += 1;
    const failures = (source.failures ?? 0) + 1;
    sourcePatch.failures = failures;
    sourcePatch.nextDueAt = deps.now() + Math.min(MAX_BACKOFF_MS, intervalMs * 2 ** failures);
    if (failures >= PAUSE_AFTER_FAILURES) sourcePatch.pausedReason = 'failures';
    deps.log({ severity: 'ERROR', event: 'external_source_failed', sourceId, reason: 'exception', message: messageOf(error), failures });
  }

  // 6. sweep
  try {
    const swept = await sweep(db, deps.now());
    summary.swept = swept.listings + swept.runs + swept.reports;
  } catch (error) {
    summary.errors += 1;
    deps.log({ severity: 'ERROR', event: 'external_source_failed', sourceId, reason: 'sweep', message: messageOf(error) });
  }

  // 7. record
  const endedAt = deps.now();
  summary.durationMs = Math.max(0, endedAt - startedAt);
  const counts = {
    at: endedAt, ok: summary.ok, durationMs: summary.durationMs, pulled: summary.pulled, candidates: summary.candidates,
    classified: summary.classified, published: summary.published, held: summary.held, expired: summary.expired, errors: summary.errors,
  };
  try {
    await addRun(db, { sourceId, ...counts, ...(tokens ? { tokens } : {}) }, deps.newId?.());
    await patchSource(db, sourceId, { ...sourcePatch, lastRun: counts });
  } catch (error) {
    summary.ok = false;
    deps.log({ severity: 'ERROR', event: 'external_source_failed', sourceId, reason: 'record', message: messageOf(error) });
  }
  deps.revalidate();
}

type ProcessArgs = {
  adapter: SourceAdapter;
  profile: SourceProfile;
  deps: RunDeps;
  summary: RunSummary;
  pull: FullPull;
  current: Map<string, StoredListing>;
  suppressed: Set<string>;
  source: StoredSource;
  startedAt: number;
  put: (id: string, listing: StoredListing) => Promise<boolean>;
};

/** Steps 3 and 4: normalise, prefilter (stored ids first), then write, with the model calls pooled. Returns token totals. */
async function processPull(args: ProcessArgs): Promise<{ input: number; output: number } | null> {
  const { adapter, profile, deps, summary, pull, current, suppressed, source, startedAt, put } = args;
  const { db } = deps;
  const sourceId = adapter.id as ExternalSourceId;
  const now = deps.now();
  const autoPublish = source.trust?.autoPublish === true;
  // Operator-set, absent means `hold`; the same pair feeds the prefilter (step 3) and the decision table (row 7).
  const unnamedEmployer = source.unnamedEmployer === 'review' ? 'review' : 'hold';
  const hosts = adapter.hosts;

  const normalised = [];
  let invalid = 0;
  for (const item of pull.items) {
    const result = normaliseListing(item, { sourceId, allowedHosts: adapter.hosts, fetchedAt: now });
    if (result.ok) normalised.push({ id: listingDocId(sourceId, result.listing.externalId), listing: result.listing });
    else invalid += 1;
  }
  summary.malformed = pull.skippedMalformed + invalid;
  const records = pull.items.length + pull.skippedMalformed;
  if (records > 0 && summary.malformed / records > PARSE_DROP_SHARE) {
    deps.log({ severity: 'WARNING', event: 'external_parse_drop', sourceId, malformed: summary.malformed, records });
  }

  // Stored ids first (stable), so a stored listing keeps its place when a new one shares its fingerprint.
  const ordered = [...normalised.filter((n) => current.has(n.id)), ...normalised.filter((n) => !current.has(n.id))];
  const seen = createSeenSet();
  const work: Work[] = [];

  const finish = async (w: Work, outcome: ClassifyOutcome | 'deferred'): Promise<void> => {
    const { candidate, existing, id } = w;
    let classification: StoredClassification | null = null;
    let attempts = w.baseAttempts;
    if (outcome !== 'deferred') {
      if (outcome.ok) { classification = toStoredClassification(outcome, deps.promptVersion, deps.now()); attempts = 0; } else attempts += 1;
    }
    const decision = decide({
      candidate, classification, suppressed: suppressed.has(id), source: { paused: false, autoPublish, unnamedEmployer, hosts },
      existing, classifyAttempts: attempts,
    });
    if (decision.outcome === 'skip') return;
    if (decision.outcome === 'reject') {
      await setSuppression(db, id, { sourceId, reason: 'rejected', at: deps.now(), by: deps.owner });
      suppressed.add(id);
      if (existing) { await deleteListing(db, id); current.delete(id); }
      summary.rejected += 1;
      return;
    }
    const listing = buildListing({ id, autoPublish, candidate, existing, classification, attempts, decision, now: deps.now() });
    if (!(await put(id, listing))) return;
    if (decision.outcome === 'active') { if (existing?.status !== 'active') summary.published += 1; } else {
      summary.held += 1;
      if (decision.reasons.includes('unclassified')) summary.unclassified += 1;
    }
  };

  for (const { id, listing } of ordered) {
    try {
      const existing = current.get(id) ?? null;
      const result: PrefilterResult = prefilter(listing, profile.policy, { sourceId, now, seen, unnamedEmployer, hosts });
      if (suppressed.has(id)) continue; // row 1: a suppression blocks any write
      if (existing && (existing.status === 'removed')) continue;

      if (result.outcome === 'drop') {
        if (!existing && result.reason === 'duplicate') summary.duplicates += 1;
        if (existing && (existing.status === 'held' || existing.status === 'active')) {
          if (result.reason === 'expired' || result.reason === 'duplicate') {
            if (await put(id, { ...existing, status: 'expired', endedAt: now, endedReason: 'prefilter', lastSeenAt: now })) summary.expired += 1;
          } else {
            if (await put(id, { ...existing, status: 'held', hold: { reasons: [`prefilter:${result.reason}`], at: now }, reviewed: null, lastSeenAt: now })) summary.held += 1;
          }
        }
        continue;
      }
      const candidate = result.candidate;
      summary.candidates += 1;

      if (existing && (existing.status === 'held' || existing.status === 'active')) {
        const prefilterHeld = existing.status === 'held' && (existing.hold?.reasons ?? []).some((reason) => reason.startsWith('prefilter:'));
        if (prefilterHeld && existing.classification && existing.contentHash === candidate.contentHash) {
          // The prefilter passes again: decide from the stored answer (no model call), whatever the content hash says.
          const decision = decide({ candidate, classification: existing.classification, suppressed: false, source: { paused: false, autoPublish, unnamedEmployer, hosts }, existing, classifyAttempts: 0 });
          if (decision.outcome === 'active' || decision.outcome === 'held') {
            const listing = buildListing({ id, autoPublish, candidate, existing, classification: existing.classification, attempts: existing.classifyAttempts, decision, now });
            if (await put(id, listing)) { if (decision.outcome === 'active') summary.published += 1; else summary.held += 1; }
            continue;
          }
        } else if (existing.contentHash === candidate.contentHash && existing.classification && !prefilterHeld) {
          // Same content: no model call, but re-run the table on the stored answer, because an operator setting
          // (`unnamedEmployer`, `autoPublish`) may have changed since and can move the listing between held and active.
          const decision = decide({ candidate, classification: existing.classification, suppressed: false, source: { paused: false, autoPublish, unnamedEmployer, hosts }, existing, classifyAttempts: 0 });
          const sameState = (decision.outcome === 'active' && existing.status === 'active')
            || (decision.outcome === 'held' && existing.status === 'held'
              && JSON.stringify([...decision.reasons].sort()) === JSON.stringify([...(existing.hold?.reasons ?? [])].sort()));
          if ((decision.outcome === 'active' || decision.outcome === 'held') && !sameState) {
            const listing = buildListing({ id, autoPublish, candidate, existing, classification: existing.classification, attempts: existing.classifyAttempts, decision, now });
            if (await put(id, listing)) { if (decision.outcome === 'active') summary.published += 1; else summary.held += 1; }
            continue;
          }
          if (await put(id, { ...existing, lastSeenAt: now, expiresAt: Math.min(existing.expiresAt, candidate.expiresAt) })) summary.unchanged += 1;
          continue;
        }
        const sameContent = existing.contentHash === candidate.contentHash;
        work.push({ id, candidate, existing, baseAttempts: sameContent ? existing.classifyAttempts : 0 });
        continue;
      }
      if (existing && existing.status === 'expired') {
        // Back in the feed after leaving it: revive, with the stored answer when the content is the same.
        const expiresAt = Math.min(existing.expiresAt, candidate.expiresAt);
        if (existing.endedReason !== 'left-feed' || expiresAt <= now) continue;
        if (existing.contentHash === candidate.contentHash && existing.classification) {
          const decision = decide({ candidate, classification: existing.classification, suppressed: false, source: { paused: false, autoPublish, unnamedEmployer, hosts }, existing, classifyAttempts: 0 });
          if (decision.outcome === 'active' || decision.outcome === 'held') {
            const { endedAt: _a, endedReason: _b, ...rest } = existing;
            void _a; void _b;
            const revived = buildListing({ id, autoPublish, candidate, existing: rest as StoredListing, classification: existing.classification, attempts: 0, decision, now });
            if (await put(id, revived)) { if (decision.outcome === 'active') summary.published += 1; else summary.held += 1; }
          }
          continue;
        }
        const { endedAt: _a, endedReason: _b, ...rest } = existing;
        void _a; void _b;
        work.push({ id, candidate, existing: { ...(rest as StoredListing), status: 'held' }, baseAttempts: 0 });
        continue;
      }

      // New candidate: duplicate by fingerprint (any source; an expired twin does not count).
      const twins = await findByFingerprint(db, undefined, candidate.fingerprint, now);
      if (twins.some((t) => t.id !== id)) { summary.duplicates += 1; continue; }
      work.push({ id, candidate, existing: null, baseAttempts: 0 });
    } catch (error) {
      summary.errors += 1; summary.itemFailures += 1;
      deps.log({ severity: 'WARNING', event: 'external_item_failed', sourceId, message: messageOf(error) });
    }
  }

  // Model calls: at most 60 a run, 3 at a time, none started after 150 s; whatever is left waits as unclassified.
  let next = 0;
  let calls = 0;
  const tokens = { input: 0, output: 0 };
  let sawTokens = false;
  const worker = async () => {
    for (;;) {
      if (next >= work.length) return;
      if (calls >= MAX_MODEL_CALLS_PER_RUN || deps.now() - startedAt >= RUN_WALL_CLOCK_MS) return;
      const w = work[next++];
      calls += 1;
      try {
        let outcome: ClassifyOutcome;
        try { outcome = await deps.classify(w.candidate); } catch { outcome = { ok: false, reason: 'error' }; }
        summary.modelCalls += 1;
        if (outcome.ok) {
          summary.classified += 1;
          if (outcome.tokens) { sawTokens = true; tokens.input += outcome.tokens.input ?? 0; tokens.output += outcome.tokens.output ?? 0; }
        } else { summary.errors += 1; summary.classifyReasons[outcome.reason] = (summary.classifyReasons[outcome.reason] ?? 0) + 1; }
        await finish(w, outcome);
      } catch (error) {
        summary.errors += 1; summary.itemFailures += 1;
        deps.log({ severity: 'WARNING', event: 'external_item_failed', sourceId, message: messageOf(error) });
      }
    }
  };
  await Promise.all(Array.from({ length: MAX_PARALLEL_CLASSIFY }, () => worker()));
  if (summary.modelCalls > summary.classified) {
    deps.log({ severity: 'WARNING', event: 'external_classify_failed', sourceId, failed: summary.modelCalls - summary.classified, calls: summary.modelCalls, reasons: summary.classifyReasons });
  }
  for (const w of work.slice(next)) {
    try { await finish(w, 'deferred'); summary.deferred += 1; } catch (error) {
      summary.errors += 1; summary.itemFailures += 1;
      deps.log({ severity: 'WARNING', event: 'external_item_failed', sourceId, message: messageOf(error) });
    }
  }
  return sawTokens ? tokens : null;
}

/** Every registered adapter once. A source whose document is missing, disabled, paused or not due costs no fetch. */
export async function runDueSources(deps: RunDeps): Promise<RunSummary[]> {
  const out: RunSummary[] = [];
  for (const adapter of ADAPTERS) out.push(await runSource(adapter, deps));
  return out;
}

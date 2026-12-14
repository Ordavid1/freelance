// Logic of the external listings review tool (scripts/external/review.ts), kept in the library so it runs against the
// fake Firestore in tests. Plain code: no Next.js, no `@/`, no `server-only`; every function takes `db`.
//
// Every mutating function is a DRY RUN unless `commit: true`: it checks the same rules and returns what it would do
// (`applied: false`), and writes nothing, not even the audit record. A commit writes a `securityAuditEvents` record
// (`actorUid: script:<actor>`, like scripts/headhunters/review.ts) in the same transaction as the change.
import type { Firestore } from 'firebase-admin/firestore';
import { EXTERNAL_CLASSIFY_PROMPT_VERSION } from './classify.ts';
import { effectivePollMinutes, isValidPollMinutes, nextDueAfterPull, staleAfterMs } from './cadence.ts';
import { AUDIT_MODULUS, REVIEW_APPROVABLE, UNNAMED_EMPLOYER_SETTINGS, checkClassificationRules, shouldAudit, unnamedEmployerAllowed } from './decide.ts';
import type { UnnamedEmployerSetting } from './decide.ts';
import { meetsThresholds, type EvalMetrics } from './eval.ts';
import { getAdapter } from './registry.ts';
import {
  EXTERNAL_PROJECTS_COLLECTION, EXTERNAL_REPORTS_COLLECTION, EXTERNAL_SOURCES_COLLECTION, EXTERNAL_SUPPRESSIONS_COLLECTION,
  getSource, listReports, removedShell, listSuppressions, listingDocId, loadListings,
  type PausedReason, type ReportEntry, type ReportStatus, type StoredListing, type StoredSource, type Suppression,
} from './store.ts';
import { externalSlug } from './types.ts';

export const AUDIT_COLLECTION = 'securityAuditEvents';

/**
 * The holds a person may approve: the three that mean "a human should look". Every other hold encodes one of Or's
 * rules (unclassified, kind-mismatch, out-of-scope, market-not-israel, anonymous-recipient, prefilter:*) and stays
 * until the underlying fact changes. Defined in decide.ts and re-exported here.
 */
export { REVIEW_APPROVABLE };
/** Reviewed decisions needed before `--auto-publish on` is even considered. */
export const MIN_REVIEWED_FOR_AUTOPUBLISH = 25;
/** The audit sample rule lives in decide.ts; re-exported for the operator tool and the tests. */
export { AUDIT_MODULUS, shouldAudit };

const PAUSE_REASONS: readonly PausedReason[] = ['failures', 'reports', 'source-refused', 'licence-invalid', 'manual'];

type Context = { actor: string; now: number; commit?: boolean };
type Refusal = { ok: false; code: string };

export type ApprovalCode = 'INVALID_SLUG' | 'NOT_FOUND' | 'NOT_HELD' | 'NOT_APPROVABLE' | 'SOURCE_MISSING' | 'SOURCE_DISABLED' | 'SOURCE_PAUSED' | 'SUPPRESSED' | 'NO_CLASSIFICATION' | 'RULES_FAIL' | 'EXPIRED';
export type SlugResult = { slug: string; ok: true; applied: boolean; from: string; to: string } | { slug: string; ok: false; code: string; detail?: string };

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/** `ext:<sourceId>:<externalId>` to its source id, external id and document id; null when malformed. */
export function parseSlug(slug: string): { sourceId: string; externalId: string; docId: string } | null {
  const match = /^ext:([a-z0-9-]+):(.+)$/.exec(slug);
  if (!match) return null;
  return { sourceId: match[1]!, externalId: match[2]!, docId: listingDocId(match[1]!, match[2]!) };
}

const actorUid = (actor: string) => `script:${actor}`;
const auditRef = (db: Firestore) => db.collection(AUDIT_COLLECTION).doc();
const audit = (actor: string, now: number, action: string, targetId: string, extra: Record<string, unknown> = {}) =>
  ({ actorUid: actorUid(actor), action, targetId, via: 'script', ...extra, createdAt: new Date(now) });

/**
 * Rows 3 to 7 of the decision table, as far as they depend on the stored classification: the check itself lives in
 * decide.ts (one table), and `source` supplies the unnamed-employer setting. Approval never re-decides row 8 onwards.
 */
function classificationProblem(listing: StoredListing, source: StoredSource): string | null {
  const c = listing.classification;
  if (!c) return 'NO_CLASSIFICATION';
  const unnamedAllowed = unnamedEmployerAllowed({
    setting: source.unnamedEmployer, applyMode: listing.applyMode, sourceUrl: listing.sourceUrl, hosts: getAdapter(listing.sourceId)?.hosts,
  });
  return checkClassificationRules(c, { organisation: listing.organisation, unnamedAllowed }).rule ? 'RULES_FAIL' : null;
}

async function bumpReviewed(db: Firestore, sourceId: string, by: number): Promise<void> {
  if (by <= 0) return;
  const source = await getSource(db, sourceId);
  await db.collection(EXTERNAL_SOURCES_COLLECTION).doc(sourceId).set({ trust: { reviewed: (source?.trust?.reviewed ?? 0) + by, autoPublish: source?.trust?.autoPublish ?? false } }, { merge: true });
}

// ---------------------------------------------------------------------------------------------
// list
// ---------------------------------------------------------------------------------------------

export type ReviewItem = {
  slug: string; id: string; status: string; title: string; organisation: string; location: string; category: string; link: string;
  kind: string | null; market: string | null; workMode: string | null; recipientNamed: boolean | null; language: string | null; confidence: number | null;
  flags: string[]; holdReasons: string[]; audit: string | null; reviewedBy: string | null; postedAt: number; expiresAt: number;
};

/** Listings of a source for a person to read, newest first. Filters in memory (one equality query on `sourceId`). */
export async function listForReview(db: Firestore, options: { sourceId: string; status?: 'held' | 'active'; reason?: string; audit?: boolean }): Promise<ReviewItem[]> {
  const status = options.status ?? 'held';
  const entries = await loadListings(db, options.sourceId);
  return entries
    .filter(({ listing }) => listing.status === status)
    .filter(({ listing }) => !options.reason || (listing.hold?.reasons ?? []).includes(options.reason))
    .filter(({ listing }) => !options.audit || listing.audit === 'pending')
    .sort((a, b) => b.listing.postedAt - a.listing.postedAt)
    .map(({ id, listing }) => ({
      slug: externalSlug(listing.sourceId, listing.externalId), id, status: listing.status,
      title: listing.title, organisation: listing.organisation, location: listing.location, category: listing.category, link: listing.sourceUrl,
      kind: listing.classification?.kind ?? null, market: listing.classification?.market ?? null, workMode: listing.classification?.workMode ?? null,
      recipientNamed: listing.classification?.recipientNamed ?? null, language: listing.classification?.language ?? null, confidence: listing.classification?.confidence ?? null,
      flags: listing.classification?.flags ?? [], holdReasons: listing.hold?.reasons ?? [], audit: listing.audit, reviewedBy: listing.reviewed?.by ?? null,
      postedAt: listing.postedAt, expiresAt: listing.expiresAt,
    }));
}

// ---------------------------------------------------------------------------------------------
// approve / reject
// ---------------------------------------------------------------------------------------------

/**
 * Publish held listings a person has read. Only holds made entirely of REVIEW_APPROVABLE reasons qualify; the source
 * must be enabled and not paused; a suppression, a missing or rules-failing classification, or a past end date refuses.
 * Sets `reviewed {by, at}` and status `active`; it does NOT change the classification. Each approval counts toward
 * `trust.reviewed`. Per-slug result with a refusal code.
 */
export async function approve(db: Firestore, slugs: readonly string[], context: Context): Promise<SlugResult[]> {
  const results: SlugResult[] = [];
  const approved = new Map<string, number>();
  for (const slug of slugs) {
    const parsed = parseSlug(slug);
    if (!parsed) { results.push({ slug, ok: false, code: 'INVALID_SLUG' }); continue; }
    const result = await db.runTransaction(async (tx): Promise<SlugResult> => {
      const listingRef = db.collection(EXTERNAL_PROJECTS_COLLECTION).doc(parsed.docId);
      const [listingSnap, suppressionSnap, sourceSnap] = await Promise.all([
        tx.get(listingRef), tx.get(db.collection(EXTERNAL_SUPPRESSIONS_COLLECTION).doc(parsed.docId)), tx.get(db.collection(EXTERNAL_SOURCES_COLLECTION).doc(parsed.sourceId)),
      ]);
      if (!listingSnap.exists) return { slug, ok: false, code: 'NOT_FOUND' };
      const listing = listingSnap.data() as StoredListing;
      if (listing.status !== 'held') return { slug, ok: false, code: 'NOT_HELD', detail: listing.status };
      const reasons = listing.hold?.reasons ?? [];
      const blocking = reasons.filter((reason) => !(REVIEW_APPROVABLE as readonly string[]).includes(reason));
      if (reasons.length === 0 || blocking.length > 0) return { slug, ok: false, code: 'NOT_APPROVABLE', detail: (blocking.length ? blocking : reasons).join(',') };
      if (suppressionSnap.exists) return { slug, ok: false, code: 'SUPPRESSED' };
      if (!sourceSnap.exists) return { slug, ok: false, code: 'SOURCE_MISSING' };
      const source = sourceSnap.data() as StoredSource;
      if (source.enabled !== true) return { slug, ok: false, code: 'SOURCE_DISABLED' };
      if (source.pausedReason) return { slug, ok: false, code: 'SOURCE_PAUSED', detail: source.pausedReason };
      const problem = classificationProblem(listing, source);
      if (problem) return { slug, ok: false, code: problem };
      if (listing.expiresAt <= context.now) return { slug, ok: false, code: 'EXPIRED' };
      if (context.commit) {
        tx.set(listingRef, { ...listing, status: 'active', hold: null, reviewed: { by: actorUid(context.actor), at: context.now } });
        tx.create(auditRef(db), audit(context.actor, context.now, 'external.approve', slug, { sourceId: parsed.sourceId, fromStatus: 'held', toStatus: 'active', holdReasons: reasons }));
      }
      return { slug, ok: true, applied: context.commit === true, from: 'held', to: 'active' };
    });
    results.push(result);
    if (result.ok && result.applied) approved.set(parsed.sourceId, (approved.get(parsed.sourceId) ?? 0) + 1);
  }
  for (const [sourceId, count] of approved) await bumpReviewed(db, sourceId, count);
  return results;
}

/** Writes the `rejected` suppression and deletes the listing document. Allowed for held and active listings. Counts toward `trust.reviewed`. */
export async function reject(db: Firestore, slugs: readonly string[], context: Context): Promise<SlugResult[]> {
  const results: SlugResult[] = [];
  const rejected = new Map<string, number>();
  for (const slug of slugs) {
    const parsed = parseSlug(slug);
    if (!parsed) { results.push({ slug, ok: false, code: 'INVALID_SLUG' }); continue; }
    const result = await db.runTransaction(async (tx): Promise<SlugResult> => {
      const listingRef = db.collection(EXTERNAL_PROJECTS_COLLECTION).doc(parsed.docId);
      const suppressionRef = db.collection(EXTERNAL_SUPPRESSIONS_COLLECTION).doc(parsed.docId);
      const [listingSnap, suppressionSnap] = await Promise.all([tx.get(listingRef), tx.get(suppressionRef)]);
      if (!listingSnap.exists) return { slug, ok: false, code: 'NOT_FOUND' };
      const listing = listingSnap.data() as StoredListing;
      if (listing.status !== 'held' && listing.status !== 'active') return { slug, ok: false, code: 'NOT_REJECTABLE', detail: listing.status };
      if (suppressionSnap.exists) return { slug, ok: false, code: 'SUPPRESSED' };
      if (context.commit) {
        const suppression: Suppression = { sourceId: parsed.sourceId as Suppression['sourceId'], reason: 'rejected', at: context.now, by: actorUid(context.actor) };
        tx.set(suppressionRef, suppression);
        tx.delete(listingRef);
        tx.create(auditRef(db), audit(context.actor, context.now, 'external.reject', slug, { sourceId: parsed.sourceId, fromStatus: listing.status, toStatus: 'rejected' }));
      }
      return { slug, ok: true, applied: context.commit === true, from: listing.status, to: 'rejected' };
    });
    results.push(result);
    if (result.ok && result.applied) rejected.set(parsed.sourceId, (rejected.get(parsed.sourceId) ?? 0) + 1);
  }
  for (const [sourceId, count] of rejected) await bumpReviewed(db, sourceId, count);
  return results;
}

// ---------------------------------------------------------------------------------------------
// restore / remove
// ---------------------------------------------------------------------------------------------

/**
 * Removes the suppression of a slug. It creates NOTHING: if the listing is still in the feed, the next run stores and
 * decides it like a new one. A leftover `removed` (taken down) document is deleted too, so that run starts clean.
 */
export async function restore(db: Firestore, slug: string, context: Context): Promise<SlugResult> {
  const parsed = parseSlug(slug);
  if (!parsed) return { slug, ok: false, code: 'INVALID_SLUG' };
  return db.runTransaction(async (tx): Promise<SlugResult> => {
    const suppressionRef = db.collection(EXTERNAL_SUPPRESSIONS_COLLECTION).doc(parsed.docId);
    const listingRef = db.collection(EXTERNAL_PROJECTS_COLLECTION).doc(parsed.docId);
    const [suppressionSnap, listingSnap] = await Promise.all([tx.get(suppressionRef), tx.get(listingRef)]);
    if (!suppressionSnap.exists) return { slug, ok: false, code: 'NOT_SUPPRESSED' };
    const reason = (suppressionSnap.data() as Suppression).reason;
    if (context.commit) {
      tx.delete(suppressionRef);
      if (listingSnap.exists && (listingSnap.data() as StoredListing).status === 'removed') tx.delete(listingRef);
      tx.create(auditRef(db), audit(context.actor, context.now, 'external.restore', slug, { sourceId: parsed.sourceId, previousSuppression: reason }));
    }
    return { slug, ok: true, applied: context.commit === true, from: `suppressed:${reason}`, to: 'restorable' };
  });
}

/** A takedown, like a removed report: status `removed`, listing text blanked (ids and hashes stay), suppression `takedown`. */
export async function remove(db: Firestore, slug: string, options: Context & { reason: string }): Promise<SlugResult> {
  const parsed = parseSlug(slug);
  if (!parsed) return { slug, ok: false, code: 'INVALID_SLUG' };
  const reason = options.reason.trim();
  if (reason.length < 3 || reason.length > 500) return { slug, ok: false, code: 'REASON_REQUIRED' };
  return db.runTransaction(async (tx) => removeInTransaction(db, tx, slug, parsed, options, reason));
}

type Tx = Parameters<Parameters<Firestore['runTransaction']>[0]>[0];

async function removeInTransaction(db: Firestore, tx: Tx, slug: string, parsed: { sourceId: string; docId: string }, context: Context, reason: string, auditAction = 'external.remove'): Promise<SlugResult> {
  const listingRef = db.collection(EXTERNAL_PROJECTS_COLLECTION).doc(parsed.docId);
  const suppressionRef = db.collection(EXTERNAL_SUPPRESSIONS_COLLECTION).doc(parsed.docId);
  const listingSnap = await tx.get(listingRef);
  if (!listingSnap.exists) return { slug, ok: false, code: 'NOT_FOUND' };
  const listing = listingSnap.data() as StoredListing;
  if (listing.status === 'removed') return { slug, ok: false, code: 'ALREADY_REMOVED' };
  if (context.commit) {
    tx.set(listingRef, removedShell(listing, context.now));
    tx.set(suppressionRef, { sourceId: parsed.sourceId, reason: 'takedown', at: context.now, by: actorUid(context.actor) });
    tx.create(auditRef(db), audit(context.actor, context.now, auditAction, slug, { sourceId: parsed.sourceId, fromStatus: listing.status, toStatus: 'removed', reason }));
  }
  return { slug, ok: true, applied: context.commit === true, from: listing.status, to: 'removed' };
}

// ---------------------------------------------------------------------------------------------
// audit
// ---------------------------------------------------------------------------------------------

/**
 * Closes the weekly audit sample: `ok` marks a listing the run auto-published as read and fine. `bad` takes it down the
 * way `remove` does AND turns `trust.autoPublish` off, in one transaction: a wrong answer in the sample means the model
 * is not trusted until a person looks. Turning auto-publish back on stays behind the eval and 25-reviewed gate.
 * Only listings marked `pending` can be audited.
 */
export async function auditListings(db: Firestore, slugs: readonly string[], options: Context & { result: 'ok' | 'bad' }): Promise<SlugResult[]> {
  const results: SlugResult[] = [];
  for (const slug of slugs) {
    const parsed = parseSlug(slug);
    if (!parsed) { results.push({ slug, ok: false, code: 'INVALID_SLUG' }); continue; }
    results.push(await db.runTransaction(async (tx): Promise<SlugResult> => {
      const listingRef = db.collection(EXTERNAL_PROJECTS_COLLECTION).doc(parsed.docId);
      const sourceRef = db.collection(EXTERNAL_SOURCES_COLLECTION).doc(parsed.sourceId);
      const [listingSnap, sourceSnap] = await Promise.all([tx.get(listingRef), tx.get(sourceRef)]);
      if (!listingSnap.exists) return { slug, ok: false, code: 'NOT_FOUND' };
      const listing = listingSnap.data() as StoredListing;
      if (listing.audit !== 'pending') return { slug, ok: false, code: 'NOT_PENDING', detail: String(listing.audit) };
      if (options.commit) {
        if (options.result === 'ok') {
          tx.set(listingRef, { ...listing, audit: 'ok' });
        } else {
          tx.set(listingRef, { ...removedShell(listing, options.now), audit: 'bad' });
          tx.set(db.collection(EXTERNAL_SUPPRESSIONS_COLLECTION).doc(parsed.docId), { sourceId: parsed.sourceId, reason: 'takedown', at: options.now, by: actorUid(options.actor) });
          if (sourceSnap.exists) {
            const source = sourceSnap.data() as StoredSource;
            tx.set(sourceRef, { trust: { reviewed: source.trust?.reviewed ?? 0, autoPublish: false } }, { merge: true });
          }
        }
        tx.create(auditRef(db), audit(options.actor, options.now, 'external.audit', slug, { sourceId: parsed.sourceId, result: options.result, fromStatus: listing.status, ...(options.result === 'bad' ? { autoPublish: 'off' } : {}) }));
      }
      return { slug, ok: true, applied: options.commit === true, from: `audit:pending`, to: options.result === 'ok' ? 'audit:ok' : 'removed, auto-publish off' };
    }));
  }
  return results;
}

// ---------------------------------------------------------------------------------------------
// reports
// ---------------------------------------------------------------------------------------------

export function listReportsForReview(db: Firestore, filter: { status?: ReportStatus } = { status: 'open' }): Promise<ReportEntry[]> {
  return listReports(db, filter);
}

/**
 * Close an open report. `remove` takes the listing down like `remove()` (and writes the takedown suppression even when
 * the listing document is already gone); `dismiss` only closes the report.
 */
export async function resolveReport(db: Firestore, id: string, options: Context & { action: 'remove' | 'dismiss' }): Promise<{ id: string; ok: true; applied: boolean; action: string } | { id: string; ok: false; code: string }> {
  const reportRef = db.collection(EXTERNAL_REPORTS_COLLECTION).doc(id);
  return db.runTransaction(async (tx) => {
    const reportSnap = await tx.get(reportRef);
    if (!reportSnap.exists) return { id, ok: false as const, code: 'NOT_FOUND' };
    const report = reportSnap.data() as { slug: string; status: ReportStatus };
    if (report.status !== 'open') return { id, ok: false as const, code: 'NOT_OPEN' };
    const parsed = parseSlug(report.slug);
    if (options.action === 'remove') {
      if (!parsed) return { id, ok: false as const, code: 'INVALID_SLUG' };
      if (options.commit) {
        const outcome = await removeInTransaction(db, tx, report.slug, parsed, options, `report ${id}`, 'external.report-remove');
        if (!outcome.ok && outcome.code !== 'NOT_FOUND' && outcome.code !== 'ALREADY_REMOVED') return { id, ok: false as const, code: outcome.code };
        if (!outcome.ok && outcome.code === 'NOT_FOUND') tx.set(db.collection(EXTERNAL_SUPPRESSIONS_COLLECTION).doc(parsed.docId), { sourceId: parsed.sourceId, reason: 'takedown', at: options.now, by: actorUid(options.actor) });
      }
    } else if (options.commit) {
      tx.create(auditRef(db), audit(options.actor, options.now, 'external.report-dismiss', report.slug, { reportId: id }));
    }
    if (options.commit) tx.update(reportRef, { status: options.action === 'remove' ? 'done' : 'dismissed', handledBy: actorUid(options.actor), handledAt: options.now });
    return { id, ok: true as const, applied: options.commit === true, action: options.action };
  });
}

// ---------------------------------------------------------------------------------------------
// source
// ---------------------------------------------------------------------------------------------

export type SourceOp =
  | { kind: 'enable' } | { kind: 'disable' } | { kind: 'pause'; reason: string } | { kind: 'resume' } | { kind: 'autoPublish'; on: boolean } | { kind: 'reset-baseline' }
  | { kind: 'cadence'; minutes: number | 'default' }
  | { kind: 'unnamedEmployer'; value: string };

/**
 * `--enable` creates `externalSources/<id>` when absent (trust 0 / off) and only for a registered adapter. `--resume`
 * clears the pause and the failure count. `--cadence <minutes>|default` sets the pull cadence (an integer from the licence
 * floor to 1440; `default` clears it) and moves `nextDueAt` to the earlier of the current one and the last complete pull
 * plus the new gap, so a faster cadence applies at once and a slower one never pulls early. `--unnamed-employer review|hold`
 * sets whether listings that name no employer go on to a person (only where the application is on the source's own site,
 * and always held `unnamed-employer`); any other value is refused. It changes which listings qualify, so the source
 * becomes due at once (`nextDueAt = min(current, now)`). `--auto-publish on` is REFUSED unless `trust.reviewed >= 25` and the stored
 * `eval` is for the CURRENT prompt version and meets the thresholds; turning it off is always allowed.
 */
export async function setSource(db: Firestore, sourceId: string, op: SourceOp, context: Context): Promise<{ ok: true; applied: boolean; change: string } | Refusal> {
  const ref = db.collection(EXTERNAL_SOURCES_COLLECTION).doc(sourceId);
  const source = await getSource(db, sourceId);
  let change: string;
  let write: (() => Promise<void>) | null = null;
  const merge = (patch: Record<string, unknown>) => async () => { await ref.set(patch, { merge: true }); };

  if (op.kind === 'enable') {
    if (!getAdapter(sourceId)) return { ok: false, code: 'UNKNOWN_SOURCE' };
    change = 'enabled: true';
    write = merge(source ? { enabled: true } : { enabled: true, lease: null, failures: 0, trust: { reviewed: 0, autoPublish: false }, nextDueAt: context.now });
  } else {
    if (!source) return { ok: false, code: 'NOT_FOUND' };
    if (op.kind === 'disable') { change = 'enabled: false'; write = merge({ enabled: false }); }
    else if (op.kind === 'pause') {
      if (!(PAUSE_REASONS as readonly string[]).includes(op.reason)) return { ok: false, code: 'INVALID_REASON' };
      change = `paused: ${op.reason}`; write = merge({ pausedReason: op.reason });
    } else if (op.kind === 'resume') {
      change = 'resumed (pause cleared, failures 0)';
      write = async () => {
        await db.runTransaction(async (tx) => {
          const snapshot = await tx.get(ref);
          const { pausedReason: _cleared, ...rest } = snapshot.data() as StoredSource;
          tx.set(ref, { ...rest, failures: 0 });
        });
      };
    } else if (op.kind === 'cadence') {
      const adapter = getAdapter(sourceId);
      if (!adapter) return { ok: false, code: 'UNKNOWN_SOURCE' };
      if (op.minutes !== 'default' && !isValidPollMinutes(op.minutes, adapter.licence)) return { ok: false, code: 'CADENCE_OUT_OF_RANGE' };
      const requested = op.minutes;
      // Everything that depends on the stored document is computed from the snapshot read inside the transaction, so a pull
      // that finishes meanwhile is never overwritten with older times. The dry run reports from the earlier read.
      const apply = (current: StoredSource): { next: StoredSource; nextDueAt?: number } => {
        const { pollEveryMinutes: _cleared, ...rest } = current;
        void _cleared;
        const next: StoredSource = requested === 'default' ? rest : { ...rest, pollEveryMinutes: requested };
        if (typeof current.lastCompletePullAt !== 'number' || typeof current.nextDueAt !== 'number') return { next };
        const nextDueAt = Math.min(current.nextDueAt, nextDueAfterPull(current.lastCompletePullAt, adapter.licence, next));
        return { next: { ...next, nextDueAt }, nextDueAt: nextDueAt === current.nextDueAt ? undefined : nextDueAt };
      };
      const preview = apply(source);
      const minutes = effectivePollMinutes(adapter.licence, preview.next);
      change = requested === 'default' ? `cadence: default (${minutes} min, the licence floor)` : `cadence: every ${minutes} min`;
      if (preview.nextDueAt !== undefined) change += `; next pull due ${new Date(preview.nextDueAt).toISOString()}`;
      write = async () => {
        // A transaction that rewrites the document, so `default` can drop the field (as --resume and --reset-baseline do).
        await db.runTransaction(async (tx) => {
          const snapshot = await tx.get(ref);
          tx.set(ref, apply(snapshot.data() as StoredSource).next);
        });
      };
    } else if (op.kind === 'unnamedEmployer') {
      if (!(UNNAMED_EMPLOYER_SETTINGS as readonly string[]).includes(op.value)) return { ok: false, code: 'INVALID_VALUE' };
      const value = op.value as UnnamedEmployerSetting;
      // Computed from the snapshot read inside the transaction, like --cadence, so a pull that finishes meanwhile is not overwritten.
      // Making the source due now clears the cadence anchor, so the run it starts becomes the new anchor (cadence.ts `cadenceAnchor`).
      const apply = (current: StoredSource): StoredSource => {
        const { cadenceAnchorAt: _anchor, ...rest } = current;
        const movesDue = typeof current.nextDueAt === 'number' && current.nextDueAt > context.now;
        return {
          ...(movesDue ? rest : current), unnamedEmployer: value,
          ...(typeof current.nextDueAt === 'number' ? { nextDueAt: Math.min(current.nextDueAt, context.now) } : {}),
        };
      };
      change = `unnamed employer: ${value}`;
      if (typeof source.nextDueAt === 'number' && source.nextDueAt > context.now) change += `; next pull due now (was ${new Date(source.nextDueAt).toISOString()})`;
      write = async () => {
        await db.runTransaction(async (tx) => {
          const snapshot = await tx.get(ref);
          tx.set(ref, apply(snapshot.data() as StoredSource));
        });
      };
    } else if (op.kind === 'reset-baseline') {
      // After a real, lasting shrink of the feed: the next complete pull sets the new size and expires nothing; the one
      // after that expires what left. Without it every later run is "suspicious" again and the reader hides the source.
      change = 'baseline cleared (next complete pull sets it)';
      write = async () => {
        await db.runTransaction(async (tx) => {
          const snapshot = await tx.get(ref);
          const { lastCompleteCount: _cleared, ...rest } = snapshot.data() as StoredSource;
          tx.set(ref, rest);
        });
      };
    } else if (op.on) {
      if ((source.trust?.reviewed ?? 0) < MIN_REVIEWED_FOR_AUTOPUBLISH) return { ok: false, code: 'NOT_ENOUGH_REVIEWED' };
      if (!source.eval) return { ok: false, code: 'NO_EVAL' };
      if (source.eval.promptVersion !== EXTERNAL_CLASSIFY_PROMPT_VERSION) return { ok: false, code: 'STALE_EVAL' };
      const metrics = { total: 0, classified: 0, exactKindPrecision: 0, wrongPublished: 0, missedPublishable: 0, precision: source.eval.precision, marketAccuracy: source.eval.marketAccuracy, unsafePublished: source.eval.unsafePublished } satisfies EvalMetrics;
      if (!meetsThresholds(metrics)) return { ok: false, code: 'EVAL_BELOW_THRESHOLDS' };
      change = 'autoPublish: on'; write = merge({ trust: { reviewed: source.trust?.reviewed ?? 0, autoPublish: true } });
    } else {
      change = 'autoPublish: off'; write = merge({ trust: { reviewed: source.trust?.reviewed ?? 0, autoPublish: false } });
    }
  }
  if (context.commit && write) {
    await write();
    await auditRef(db).create(audit(context.actor, context.now, `external.source.${op.kind}`, sourceId, { sourceId, change, ...(op.kind === 'pause' ? { reason: op.reason } : {}) }));
  }
  return { ok: true, applied: context.commit === true, change };
}

// ---------------------------------------------------------------------------------------------
// stats
// ---------------------------------------------------------------------------------------------

export type SourceStats = {
  sourceId: string; byStatus: Record<string, number>; holdReasons: Record<string, number>; pendingAudit: number;
  suppressions: Record<string, number>; openReports: number; trust: { reviewed: number; autoPublish: boolean } | null; paused: string | null; enabled: boolean;
  /** Effective pull cadence in minutes, and when the source's listings stop being shown without a new complete pull (epoch ms). */
  pollEveryMinutes: number | null; visibleUntil: number | null;
  /** The operator-set unnamed-employer setting; `hold` when absent. */
  unnamedEmployer: UnnamedEmployerSetting;
};

/** Counts only: no title, organisation or text of any listing. */
export async function stats(db: Firestore, sourceId: string): Promise<SourceStats> {
  const [listings, suppressions, reports, source] = await Promise.all([loadListings(db, sourceId), listSuppressions(db, sourceId), listReports(db, { status: 'open' }, 10_000), getSource(db, sourceId)]);
  const byStatus: Record<string, number> = {};
  const holdReasons: Record<string, number> = {};
  const suppressionCounts: Record<string, number> = {};
  let pendingAudit = 0;
  for (const { listing } of listings) {
    byStatus[listing.status] = (byStatus[listing.status] ?? 0) + 1;
    if (listing.audit === 'pending') pendingAudit += 1;
    if (listing.status === 'held') for (const reason of listing.hold?.reasons ?? []) holdReasons[reason] = (holdReasons[reason] ?? 0) + 1;
  }
  for (const { suppression } of suppressions) suppressionCounts[suppression.reason] = (suppressionCounts[suppression.reason] ?? 0) + 1;
  const adapter = getAdapter(sourceId);
  const last = source?.lastCompletePullAt;
  return {
    sourceId, byStatus, holdReasons, pendingAudit, suppressions: suppressionCounts,
    openReports: reports.filter(({ report }) => report.sourceId === sourceId).length,
    trust: source?.trust ?? null, paused: source?.pausedReason ?? null, enabled: source?.enabled === true,
    pollEveryMinutes: adapter ? effectivePollMinutes(adapter.licence, source) : null,
    visibleUntil: adapter && typeof last === 'number' ? last + staleAfterMs(adapter.licence, source) : null,
    unnamedEmployer: source?.unnamedEmployer === 'review' ? 'review' : 'hold',
  };
}

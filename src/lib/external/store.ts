// External listings data layer over a Firestore instance the caller passes in. No Next.js code, no `@/` alias and no
// `server-only`, so the ingest route, the review script and the tests run exactly the same functions.
//
// Every query is ONE equality or ONE single-field range, and anything else is filtered in memory: a composite
// index would need Terraform, which this feature deliberately does not touch.
import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { ExternalApplyMode, ExternalEmploymentKind, ExternalMarket, ExternalPay, ExternalSourceId, ExternalWorkMode } from './types.ts';

export const EXTERNAL_SOURCES_COLLECTION = 'externalSources';
export const EXTERNAL_PROJECTS_COLLECTION = 'externalProjects';
export const EXTERNAL_SUPPRESSIONS_COLLECTION = 'externalSuppressions';
export const EXTERNAL_REPORTS_COLLECTION = 'externalReports';
export const EXTERNAL_RUNS_COLLECTION = 'externalRuns';
/** Cache tag of the public reader (src/lib/db/external-projects.ts); the run and the report route revalidate it. */
export const EXTERNAL_PROJECTS_TAG = 'external-projects';

export const LEASE_MS = 240_000;
const DAY_MS = 86_400_000;
export const SWEEP_LISTING_DAYS = 14;
export const SWEEP_RUN_DAYS = 90;
export const SWEEP_REPORT_DAYS = 365;
export const SWEEP_MAX_DOCS = 200;
const REPORT_LIST_LIMIT = 500;

// ---------------------------------------------------------------------------------------------
// Types (brief section 2.1, collections table). Dates are epoch milliseconds.
// ---------------------------------------------------------------------------------------------

export type PausedReason = 'failures' | 'reports' | 'source-refused' | 'licence-invalid' | 'manual';
export type StoredLease = { owner: string; until: number };
export type StoredLastRun = { at: number; ok: boolean; durationMs: number; pulled: number; candidates: number; classified: number; published: number; held: number; expired: number; errors: number };

export type StoredSource = {
  enabled: boolean;
  pausedReason?: PausedReason;
  lease?: StoredLease | null;
  nextDueAt?: number;
  /** Start of the last run that was due by the cadence; retries keep it so the daily time does not drift (cadence.ts `cadenceAnchor`). */
  cadenceAnchorAt?: number;
  /** Operator-set pull cadence in minutes (floor to 1440); absent means the licence floor. Never from the feed or the model. */
  pollEveryMinutes?: number;
  /** Operator-set: `review` lets a listing with no named employer through to a person (always held `unnamed-employer`); absent means `hold`. Never from the feed or the model. */
  unnamedEmployer?: 'hold' | 'review';
  lastRun?: StoredLastRun;
  lastCompletePullAt?: number;
  lastCompleteCount?: number;
  failures?: number;
  attribution?: { name: string; url: string };
  licenceCheckedOn?: string;
  surfaces?: { feed: boolean; mcp: boolean };
  trust?: { reviewed: number; autoPublish: boolean };
  eval?: { promptVersion: string; at: number; precision: number; marketAccuracy: number; unsafePublished: number };
};

export type ClassifiedKind = 'freelance' | 'contract' | 'project' | 'part_time' | 'employee' | 'other';

/** Enums, booleans and one number only: nothing the model writes as free text is ever stored. */
export type StoredClassification = {
  promptVersion: string;
  model: string;
  kind: ClassifiedKind;
  market: ExternalMarket;
  workMode: ExternalWorkMode;
  recipientNamed: boolean;
  category: string;
  language: string;
  flags: string[];
  confidence: number;
  decidedAt: number;
};

export type StoredListingStatus = 'held' | 'active' | 'expired' | 'removed';
export type EndedReason = 'left-feed' | 'age' | 'prefilter' | 'takedown';
export type AuditMark = 'pending' | 'ok' | 'bad' | null;

export type StoredListing = {
  origin: 'external';
  sourceId: ExternalSourceId;
  externalId: string;
  sourceUrl: string;
  title: string;
  organisation: string;
  location: string;
  excerpt: string;
  employmentKind: ExternalEmploymentKind;
  workMode: ExternalWorkMode;
  pay?: ExternalPay;
  category: string;
  skills: string[];
  market: ExternalMarket;
  applyMode: ExternalApplyMode;
  postedAt: number;
  fetchedAt: number;
  lastSeenAt: number;
  expiresAt: number;
  status: StoredListingStatus;
  hold: { reasons: string[]; at: number } | null;
  endedAt?: number;
  endedReason?: EndedReason;
  classification: StoredClassification | null;
  classifyAttempts: number;
  reviewed: { by: string; at: number } | null;
  audit: AuditMark;
  contentHash: string;
  fingerprint: string;
};

export type ListingEntry = { id: string; listing: StoredListing };

export type SuppressionReason = 'takedown' | 'claimed' | 'rejected';
export type Suppression = { sourceId: ExternalSourceId; reason: SuppressionReason; at: number; by: string };
export type SuppressionEntry = { id: string; suppression: Suppression };

export type ReportKind = 'removal' | 'claim' | 'correction';
export type ReportStatus = 'open' | 'done' | 'dismissed';
export type ReportDoc = {
  slug: string;
  /** The listing existed when the report arrived. Only matched removal reports feed the circuit breaker. */
  matched?: boolean;
  sourceId: ExternalSourceId;
  kind: ReportKind;
  message: string;
  contact?: string;
  status: ReportStatus;
  createdAt: number;
  handledBy?: string;
  handledAt?: number;
};
export type ReportEntry = { id: string; report: ReportDoc };

/** Counts only, never listing text. */
export type RunDoc = {
  sourceId: ExternalSourceId;
  at: number;
  ok: boolean;
  durationMs: number;
  pulled: number;
  candidates: number;
  classified: number;
  published: number;
  held: number;
  expired: number;
  errors: number;
  tokens?: { input: number; output: number };
};

// ---------------------------------------------------------------------------------------------
// Ids and references
// ---------------------------------------------------------------------------------------------

/** `<sourceId>__<sha1(externalId)>`: stable, and safe as a document id whatever characters the source uses. */
export function listingDocId(sourceId: string, externalId: string): string {
  return `${sourceId}__${createHash('sha1').update(externalId, 'utf8').digest('hex')}`;
}

const sourceRef = (db: Firestore, sourceId: string) => db.collection(EXTERNAL_SOURCES_COLLECTION).doc(sourceId);
const listingRef = (db: Firestore, id: string) => db.collection(EXTERNAL_PROJECTS_COLLECTION).doc(id);
const suppressionRef = (db: Firestore, id: string) => db.collection(EXTERNAL_SUPPRESSIONS_COLLECTION).doc(id);

/** Firestore rejects `undefined` field values; drop them from the top level. */
function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

// ---------------------------------------------------------------------------------------------
// Sources and leases
// ---------------------------------------------------------------------------------------------

export async function getSource(db: Firestore, sourceId: string): Promise<StoredSource | null> {
  const snapshot = await sourceRef(db, sourceId).get();
  return snapshot.exists ? (snapshot.data() as StoredSource) : null;
}

/** Merge `patch` into the source document (created when absent). Nested objects merge field by field. */
export async function patchSource(db: Firestore, sourceId: string, patch: Partial<StoredSource> & Record<string, unknown>): Promise<void> {
  await sourceRef(db, sourceId).set(defined(patch), { merge: true });
}

/**
 * Take the run lease in one transaction. False when the source does not exist, or when another owner holds a
 * lease that has not expired. The same owner may take it again.
 */
export async function takeLease(db: Firestore, sourceId: string, owner: string, now: number, ms: number = LEASE_MS): Promise<boolean> {
  const ref = sourceRef(db, sourceId);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return false;
    const lease = (snapshot.get('lease') ?? null) as StoredLease | null;
    if (lease && lease.owner !== owner && lease.until > now) return false;
    tx.update(ref, { lease: { owner, until: now + ms } });
    return true;
  });
}

/** Clear the lease, only when `owner` still holds it (a run that outlived its lease must not free someone else's). */
export async function releaseLease(db: Firestore, sourceId: string, owner: string): Promise<boolean> {
  const ref = sourceRef(db, sourceId);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return false;
    const lease = (snapshot.get('lease') ?? null) as StoredLease | null;
    if (!lease || lease.owner !== owner) return false;
    tx.update(ref, { lease: null });
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------------------------

/** Every stored listing of a source, one equality query on `sourceId`. */
export async function loadListings(db: Firestore, sourceId: string): Promise<ListingEntry[]> {
  const snapshot = await db.collection(EXTERNAL_PROJECTS_COLLECTION).where('sourceId', '==', sourceId).get();
  return snapshot.docs.map((doc) => ({ id: doc.id, listing: doc.data() as StoredListing }));
}

export async function getListing(db: Firestore, id: string): Promise<StoredListing | null> {
  const snapshot = await listingRef(db, id).get();
  return snapshot.exists ? (snapshot.data() as StoredListing) : null;
}

export async function writeListing(db: Firestore, id: string, listing: StoredListing): Promise<void> {
  await listingRef(db, id).set(defined(listing));
}

/**
 * The write every run uses. In ONE transaction it reads the suppression and the current document and writes only when
 * there is no suppression and the document is not `removed`: a takedown or rejection that landed while the run was
 * classifying must never be undone by the run's later write. Returns whether it wrote.
 */
export async function writeListingGuarded(db: Firestore, id: string, listing: StoredListing): Promise<boolean> {
  const ref = listingRef(db, id);
  const suppression = suppressionRef(db, id);
  return db.runTransaction(async (tx) => {
    const [suppressed, current] = await Promise.all([tx.get(suppression), tx.get(ref)]);
    if (suppressed.exists || (current.exists && (current.data() as { status?: unknown }).status === 'removed')) return false;
    tx.set(ref, defined(listing));
    return true;
  });
}

export async function deleteListing(db: Firestore, id: string): Promise<void> {
  await listingRef(db, id).delete();
}

/**
 * Listings with this fingerprint, one equality query. Only `held` and `active` ones that have not passed their
 * end date count: an expired or removed twin does not make a new listing a duplicate. `sourceId` narrows in memory
 * (undefined looks across sources).
 */
export async function findByFingerprint(db: Firestore, sourceId: string | undefined, fingerprint: string, now: number = Date.now()): Promise<ListingEntry[]> {
  const snapshot = await db.collection(EXTERNAL_PROJECTS_COLLECTION).where('fingerprint', '==', fingerprint).get();
  return snapshot.docs
    .map((doc) => ({ id: doc.id, listing: doc.data() as StoredListing }))
    .filter(({ listing }) => (sourceId === undefined || listing.sourceId === sourceId)
      && (listing.status === 'held' || listing.status === 'active')
      && listing.expiresAt > now);
}

// ---------------------------------------------------------------------------------------------
// Suppressions
// ---------------------------------------------------------------------------------------------

export async function getSuppression(db: Firestore, id: string): Promise<Suppression | null> {
  const snapshot = await suppressionRef(db, id).get();
  return snapshot.exists ? (snapshot.data() as Suppression) : null;
}

export async function setSuppression(db: Firestore, id: string, suppression: Suppression): Promise<void> {
  await suppressionRef(db, id).set(defined(suppression));
}

export async function deleteSuppression(db: Firestore, id: string): Promise<void> {
  await suppressionRef(db, id).delete();
}

/** Suppressions of a source, one equality query on `sourceId` (the document carries its own `sourceId` for this). */
export async function listSuppressions(db: Firestore, sourceId: string): Promise<SuppressionEntry[]> {
  const snapshot = await db.collection(EXTERNAL_SUPPRESSIONS_COLLECTION).where('sourceId', '==', sourceId).get();
  return snapshot.docs.map((doc) => ({ id: doc.id, suppression: doc.data() as Suppression }));
}

// ---------------------------------------------------------------------------------------------
// Reports and runs
// ---------------------------------------------------------------------------------------------

export async function addReport(db: Firestore, report: ReportDoc): Promise<string> {
  const ref = await db.collection(EXTERNAL_REPORTS_COLLECTION).add(defined(report));
  return ref.id;
}

/** Reports, newest first. With `status` one equality query; sorted and capped in memory. */
export async function listReports(db: Firestore, filter: { status?: ReportStatus } = {}, limit: number = REPORT_LIST_LIMIT): Promise<ReportEntry[]> {
  const collection = db.collection(EXTERNAL_REPORTS_COLLECTION);
  const snapshot = await (filter.status ? collection.where('status', '==', filter.status) : collection).get();
  return snapshot.docs
    .map((doc) => ({ id: doc.id, report: doc.data() as ReportDoc }))
    .sort((a, b) => b.report.createdAt - a.report.createdAt)
    .slice(0, limit);
}

export async function patchReport(db: Firestore, id: string, patch: Partial<ReportDoc>): Promise<void> {
  await db.collection(EXTERNAL_REPORTS_COLLECTION).doc(id).set(defined(patch), { merge: true });
}

export async function addRun(db: Firestore, run: RunDoc, id?: string): Promise<string> {
  const collection = db.collection(EXTERNAL_RUNS_COLLECTION);
  const ref = id ? collection.doc(id) : collection.doc();
  await ref.set(defined(run));
  return ref.id;
}

// ---------------------------------------------------------------------------------------------
// Sweep
// ---------------------------------------------------------------------------------------------

export type SweepCounts = { listings: number; runs: number; reports: number };

/**
 * Deletes what has outlived its retention, at most `maxDocs` documents in all, each kind by ONE single-field
 * range query: listings whose `endedAt` is older than 14 days, runs older than 90 days, reports older than a year.
 */
export async function sweep(db: Firestore, now: number, { maxDocs = SWEEP_MAX_DOCS }: { maxDocs?: number } = {}): Promise<SweepCounts> {
  const counts: SweepCounts = { listings: 0, runs: 0, reports: 0 };
  let left = maxDocs;
  const plan: Array<[keyof SweepCounts, string, string, number]> = [
    ['listings', EXTERNAL_PROJECTS_COLLECTION, 'endedAt', now - SWEEP_LISTING_DAYS * DAY_MS],
    ['runs', EXTERNAL_RUNS_COLLECTION, 'at', now - SWEEP_RUN_DAYS * DAY_MS],
    ['reports', EXTERNAL_REPORTS_COLLECTION, 'createdAt', now - SWEEP_REPORT_DAYS * DAY_MS],
  ];
  for (const [key, collection, field, cutoff] of plan) {
    if (left <= 0) break;
    const snapshot = await db.collection(collection).where(field, '<', cutoff).limit(left).get();
    for (const doc of snapshot.docs) { await doc.ref.delete(); counts[key] += 1; left -= 1; }
  }
  return counts;
}

/**
 * A taken-down listing: text, link and pay go at once; ids, hashes and the fingerprint stay so the same listing is never
 * published again. One shape for the report route and the review tool.
 */
export function removedShell(listing: StoredListing, now: number): StoredListing {
  const { pay: _pay, ...rest } = listing;
  return { ...rest, title: '', organisation: '', location: '', excerpt: '', sourceUrl: '', status: 'removed', hold: null, endedAt: now, endedReason: 'takedown' };
}

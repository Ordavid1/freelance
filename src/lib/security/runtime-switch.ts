import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';
import { instagramCredentials } from '@/lib/instagram/config';

// Runtime kill switches. A feature is enabled only when BOTH the deployment variable and the Firestore
// document `runtimeSwitches/<feature>` allow it, so it can be stopped without a deploy: by hand in the
// console, or automatically by the budget guard (POST /api/maintenance/budget), which stops every feature
// listed in BUDGET_STOPPED_FEATURES below.
//
// 'feedback', 'feedbackVotes', 'externalListings' and 'passwordSignIn' are the exception: no environment variable, on only while their document has `enabled: true`.
// 'feedbackVotes' (the ideas screen) also needs 'feedback' on; callers check both.
//
// Re-enabling is deliberately manual (docs/security-operations.md): nothing in the app turns a switch back on.

export type RuntimeFeature = 'ai' | 'mcp' | 'feedback' | 'feedbackVotes' | 'externalListings' | 'passwordSignIn' | 'instagramAutopost';

// Whether the budget guard switches the feature off when spend crosses the cut-off. Exhaustive on purpose: a new
// feature is a compile error here until someone decides whether the budget stops it.
const STOPPED_BY_BUDGET: Record<RuntimeFeature, boolean> = {
  ai: true, // every model call costs money
  mcp: true, // a public endpoint whose traffic other people decide
  feedback: false, // its AI triage already stops with 'ai' (featureEnabled('ai') in src/lib/feedback/triage.ts) and the intake itself costs nothing
  feedbackVotes: false, // no cost: a vote is one small write by a signed-in, rate-limited account
  passwordSignIn: false, // an auth method, not a cost feature; its mail volume is bounded by the per-client-address and per-mailbox limits of its routes
  externalListings: false, // its only cost is the model call, which already stops with 'ai' (featureEnabled('ai') before every classification)
  instagramAutopost: false, // no cost: Instagram's publishing API is free
};

/** The features the budget guard switches off, in the order it does so. Derived from STOPPED_BY_BUDGET. */
export const BUDGET_STOPPED_FEATURES: readonly RuntimeFeature[] = (Object.keys(STOPPED_BY_BUDGET) as RuntimeFeature[]).filter(feature => STOPPED_BY_BUDGET[feature]);

const COLLECTION = 'runtimeSwitches';
const CACHE_MS = 30_000;
// A failed read is remembered only briefly so an outage is not turned into a read per request.
const ERROR_CACHE_MS = 5_000;
const cache = new Map<RuntimeFeature, { enabled: boolean; until: number }>();

function envEnabled(feature: RuntimeFeature): boolean {
  switch (feature) {
    case 'ai': return process.env.AI_GENERATION_ENABLED !== 'false';
    // Opt-in, unlike 'ai': a new public surface must not go live just because the code was deployed.
    case 'mcp': return process.env.MCP_ENABLED === 'true';
    // Opt-in with no variable at all: the Firestore document is the only switch (see OPT_IN_DOCUMENT).
    case 'feedback':
    case 'feedbackVotes':
    case 'externalListings':
    case 'passwordSignIn': return true;
    // Live only when switched on with both credentials (src/lib/instagram/config.ts) and a scheduler allowed to publish.
    case 'instagramAutopost': return instagramCredentials() !== null && Boolean(process.env.INSTAGRAM_SCHEDULER_EMAIL);
  }
}

// Features whose Firestore document must say `enabled: true` for the feature to run. A missing document, a
// document without the flag and an unreadable document all mean off, so the feature never starts by accident.
const OPT_IN_DOCUMENT: ReadonlySet<RuntimeFeature> = new Set(['feedback', 'feedbackVotes', 'externalListings', 'passwordSignIn']);

/**
 * Whether the feature may run now: the environment value, then the Firestore switch (cached for 30 s per
 * instance). When the switch cannot be read the environment value stands, so a Firestore outage cannot
 * stop a feature the operator left on, and cannot re-enable one the environment turned off.
 */
export async function featureEnabled(feature: RuntimeFeature): Promise<boolean> {
  if (!envEnabled(feature)) return false;
  const now = Date.now();
  const cached = cache.get(feature);
  if (cached && cached.until > now) return cached.enabled;
  try {
    const snapshot = await firestore().collection(COLLECTION).doc(feature).get();
    const enabled = OPT_IN_DOCUMENT.has(feature) ? snapshot.get('enabled') === true : snapshot.get('enabled') !== false;
    cache.set(feature, { enabled, until: now + CACHE_MS });
    return enabled;
  } catch {
    console.warn(JSON.stringify({ event: 'runtime_switch_unavailable', severity: 'WARNING', feature }));
    const fallback = !OPT_IN_DOCUMENT.has(feature);
    cache.set(feature, { enabled: fallback, until: now + ERROR_CACHE_MS });
    return fallback;
  }
}

/**
 * Turns a feature off and records who did it. Idempotent: when the switch is already off for the same
 * reason nothing is rewritten (the first `at` is kept) and `changed` is false. Other instances notice
 * within the 30 s cache window.
 */
export async function disableFeature(feature: RuntimeFeature, reason: string, details: Record<string, string | number | boolean> = {}): Promise<{ changed: boolean }> {
  const db = firestore();
  const ref = db.collection(COLLECTION).doc(feature);
  const changed = await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.get('enabled') === false && current.get('reason') === reason) return false;
    tx.set(ref, { enabled: false, reason, at: FieldValue.serverTimestamp(), ...details });
    tx.create(db.collection('securityAuditEvents').doc(), { actorUid: `system:${reason}`, action: 'runtime.switch.disable', feature, reason, ...details, createdAt: FieldValue.serverTimestamp() });
    return true;
  });
  cache.set(feature, { enabled: false, until: Date.now() + CACHE_MS });
  return { changed };
}

/** Test seam: forget cached switch values. */
export function resetRuntimeSwitchCache() { cache.clear(); }

import 'server-only';
import { firestore } from '@/lib/db/firestore';
import { computeProfileEnhancerQuota, currentQuotaMonth, readUsage, type EnhancerPlan, type EnhancerQuota } from './ai-quota-policy';

// Per-account usage of the AI profile enhancer ("יצירת פרופיל בעזרת AI"). This is a product entitlement
// (free: one use for the life of the account; paying: three a month), not an abuse limit, so it lives beside
// membership rather than in the rate limiter. Only the server writes it; Firestore rules deny clients.
const FIELD = 'profileEnhancer';
const usageRef = (uid: string) => firestore().collection('aiUsage').doc(uid);

export async function readProfileEnhancerQuota(uid: string, plan: EnhancerPlan, now = Date.now()): Promise<EnhancerQuota> {
  const snapshot = await usageRef(uid).get();
  return computeProfileEnhancerQuota(plan, readUsage(snapshot.exists ? snapshot.get(FIELD) : undefined, now));
}

export type EnhancerReservation = { ok: true; quota: EnhancerQuota; month: string } | { ok: false; quota: EnhancerQuota };

/** Atomically takes one use. Concurrent requests cannot both pass on the last remaining use. */
export async function reserveProfileEnhancerUse(uid: string, plan: EnhancerPlan, now = Date.now()): Promise<EnhancerReservation> {
  const ref = usageRef(uid);
  const month = currentQuotaMonth(now);
  return firestore().runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const usage = readUsage(snapshot.exists ? snapshot.get(FIELD) : undefined, now);
    const before = computeProfileEnhancerQuota(plan, usage);
    if (before.remaining <= 0) return { ok: false as const, quota: before };
    const next = { total: usage.total + 1, month, monthCount: usage.monthCount + 1 };
    tx.set(ref, { [FIELD]: next }, { merge: true });
    return { ok: true as const, quota: computeProfileEnhancerQuota(plan, next), month };
  });
}

/** Gives a reserved use back when the generation failed on our side, so an outage never burns the only free use. */
export async function releaseProfileEnhancerUse(uid: string, reservedMonth: string, now = Date.now()): Promise<void> {
  const ref = usageRef(uid);
  await firestore().runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const usage = readUsage(snapshot.exists ? snapshot.get(FIELD) : undefined, now);
    if (usage.total <= 0) return;
    const sameMonth = usage.month === reservedMonth;
    tx.set(ref, { [FIELD]: { total: usage.total - 1, month: usage.month, monthCount: sameMonth ? Math.max(0, usage.monthCount - 1) : usage.monthCount } }, { merge: true });
  });
}

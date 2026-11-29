import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';
import { aiProfileQuota, quotaMonth, type AiProfileQuota, type AiProfileUsage } from './ai-quota';
import type { MembershipAccess } from './state';

// One document per account. Counts only ever move inside a transaction, so parallel requests cannot spend the same
// allowance twice. A generation is reserved before the model is called and released again if it produced nothing.
const COLLECTION = 'aiUsage';
const ref = (uid: string) => firestore().collection(COLLECTION).doc(uid);
const usageOf = (data: FirebaseFirestore.DocumentData | undefined): AiProfileUsage => ({ total: Number(data?.profile?.total) || 0, months: { ...(data?.profile?.months || {}) } });

export async function readAiProfileQuota(uid: string, access: Pick<MembershipAccess, 'state'>, now = Date.now()): Promise<AiProfileQuota> {
  const snapshot = await ref(uid).get();
  return aiProfileQuota(access, usageOf(snapshot.data()), now);
}

export type AiReservation = { month: string };

/** Reserve one generation. `ok: false` carries the quota that blocked it. */
export async function reserveAiProfileUse(uid: string, access: Pick<MembershipAccess, 'state'>, now = Date.now()): Promise<{ ok: true; quota: AiProfileQuota; reservation: AiReservation } | { ok: false; quota: AiProfileQuota }> {
  const month = quotaMonth(now);
  return firestore().runTransaction(async (transaction) => {
    const document = ref(uid);
    const snapshot = await transaction.get(document);
    const quota = aiProfileQuota(access, usageOf(snapshot.data()), now);
    if (quota.remaining <= 0) return { ok: false as const, quota };
    transaction.set(document, { profile: { total: FieldValue.increment(1), months: { [month]: FieldValue.increment(1) } }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { ok: true as const, quota: { ...quota, used: quota.used + 1, remaining: quota.remaining - 1 }, reservation: { month } };
  });
}

/** Give a reserved generation back (the model call failed, so the person got nothing). Never goes below zero. */
export async function releaseAiProfileUse(uid: string, reservation: AiReservation): Promise<void> {
  await firestore().runTransaction(async (transaction) => {
    const document = ref(uid);
    const usage = usageOf((await transaction.get(document)).data());
    const next = { total: Math.max(0, usage.total - 1), month: Math.max(0, (usage.months[reservation.month] || 0) - 1) };
    transaction.set(document, { profile: { total: next.total, months: { [reservation.month]: next.month } } }, { merge: true });
  });
}

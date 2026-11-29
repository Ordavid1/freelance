// Product allowance of the AI profile builder (pure module: no server imports, shared by the route, the UI and tests).
// This is a plan feature, separate from the abuse budgets in lib/security/rate-limit.ts: a free account gets one
// generation for good, a paying member gets a few every month.
import type { MembershipAccess } from './state.ts';

export const AI_PROFILE_FREE_TOTAL = 1;
export const AI_PROFILE_PAID_PER_MONTH = 3;
/** Months are counted in Israel time, the product's market. */
export const AI_QUOTA_TIME_ZONE = 'Asia/Jerusalem';

export type AiProfileUsage = { total: number; months: Record<string, number> };
export type AiProfileQuota = {
  plan: 'free' | 'paid';
  period: 'lifetime' | 'month';
  limit: number;
  used: number;
  remaining: number;
};

export const EMPTY_AI_USAGE: AiProfileUsage = { total: 0, months: {} };

/** `YYYY-MM` of the instant, in Israel time. */
export function quotaMonth(now: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: AI_QUOTA_TIME_ZONE, year: 'numeric', month: '2-digit' }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}`;
}

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

/** Only an active paid membership is "paying"; trial, legacy, preview and expired accounts get the free allowance. */
export function aiProfileQuota(access: Pick<MembershipAccess, 'state'>, usage: Partial<AiProfileUsage> | null | undefined, now = Date.now()): AiProfileQuota {
  const paid = access.state === 'paid';
  const limit = paid ? AI_PROFILE_PAID_PER_MONTH : AI_PROFILE_FREE_TOTAL;
  const used = paid ? count(usage?.months?.[quotaMonth(now)]) : count(usage?.total);
  return { plan: paid ? 'paid' : 'free', period: paid ? 'month' : 'lifetime', limit, used, remaining: Math.max(0, limit - used) };
}

export const AI_PROFILE_LIMIT_CODE = 'AI_PROFILE_LIMIT';

/** Hebrew copy of the "no generations left" notice, by plan. */
export function aiProfileLimitMessage(quota: AiProfileQuota): string {
  return quota.plan === 'paid'
    ? `השתמשתם בכל ${quota.limit} יצירות הפרופיל בעזרת AI של החודש. החודש הבא הן יתחדשו. אפשר להמשיך לערוך את הפרופיל ידנית.`
    : `יצירת פרופיל בעזרת AI כלולה פעם אחת בחשבון חינמי, והיא כבר נוצלה. חברים משלמים יכולים ליצור ${AI_PROFILE_PAID_PER_MONTH} פעמים בחודש. אפשר להמשיך לערוך את הפרופיל ידנית.`;
}

/** The short line under the button. */
export function aiProfileQuotaLabel(quota: AiProfileQuota): string {
  if (quota.remaining === 0) return quota.plan === 'paid' ? 'נוצלו כל היצירות של החודש' : 'היצירה החינמית נוצלה';
  return quota.plan === 'paid'
    ? `נותרו ${quota.remaining} מתוך ${quota.limit} יצירות החודש`
    : 'יצירה אחת בחינם בחשבון חינמי';
}

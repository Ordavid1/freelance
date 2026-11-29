// Pure rules of the AI profile enhancer entitlement. Kept free of server imports so they are easy to test.
export type EnhancerPlan = 'free' | 'paid';
export const PROFILE_ENHANCER_LIMITS = {
  free: { limit: 1, period: 'lifetime' },
  paid: { limit: 3, period: 'month' },
} as const;
export type EnhancerQuota = { plan: EnhancerPlan; period: 'lifetime' | 'month'; limit: number; used: number; remaining: number };
export type EnhancerUsage = { total: number; month: string; monthCount: number };

// Months follow the product's home calendar, not UTC, so "per month" resets when users expect it to.
const QUOTA_TIME_ZONE = 'Asia/Jerusalem';
export function currentQuotaMonth(now = Date.now()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: QUOTA_TIME_ZONE, year: 'numeric', month: '2-digit' }).formatToParts(new Date(now));
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}`;
}

/** The plan only needs to know whether the account is paying; trial, legacy and expired accounts are free. */
export const enhancerPlanFor = (membershipState: string): EnhancerPlan => membershipState === 'paid' ? 'paid' : 'free';

const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
/** Normalises a stored record; a monthly count from an earlier month no longer applies. */
export function readUsage(stored: unknown, now = Date.now()): EnhancerUsage {
  const record = stored && typeof stored === 'object' ? stored as Record<string, unknown> : {};
  const month = typeof record.month === 'string' ? record.month : '';
  return { total: count(record.total), month, monthCount: month === currentQuotaMonth(now) ? count(record.monthCount) : 0 };
}

export function computeProfileEnhancerQuota(plan: EnhancerPlan, usage: EnhancerUsage): EnhancerQuota {
  const { limit, period } = PROFILE_ENHANCER_LIMITS[plan];
  const used = period === 'lifetime' ? usage.total : usage.monthCount;
  return { plan, period, limit, used, remaining: Math.max(0, limit - used) };
}

export function enhancerLimitMessage(quota: EnhancerQuota): string {
  return quota.plan === 'free'
    ? 'השימוש החינמי ביצירת פרופיל בעזרת AI נוצל. חברים מקבלים 3 שימושים בחודש. אפשר להצטרף בעמוד החברות, או להמשיך ולמלא את הפרופיל ידנית.'
    : `ניצלתם את ${quota.limit} השימושים החודשיים ביצירת פרופיל בעזרת AI. המכסה מתחדשת בתחילת החודש הבא. בינתיים אפשר להשלים את הפרופיל ידנית.`;
}

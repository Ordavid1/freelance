import 'server-only';
import { createHash } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';
import { rateLimitedResponse } from '@/lib/security/rate-limited-response';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// Limits are per verified account, shared by all Cloud Run instances. Membership
// and role changes never reset them. These are abuse budgets, not paid features.
export const actionLimits = {
  'safety.change': [{ windowMs: 10 * MINUTE, max: 20 }, { windowMs: DAY, max: 100 }],
  'safety.appeal': [{ windowMs: DAY, max: 3 }],
  // Approving or declining the connection of an AI assistant (src/lib/oauth).
  'mcp.consent': [{ windowMs: 10 * MINUTE, max: 20 }, { windowMs: DAY, max: 100 }],
  'oauth.session': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 50 }],
  'oauth.import': [{ windowMs: 10 * MINUTE, max: 20 }, { windowMs: DAY, max: 100 }],
  'billing.checkout': [{ windowMs: 10 * MINUTE, max: 5 }, { windowMs: DAY, max: 30 }],
  'billing.confirm': [{ windowMs: 10 * MINUTE, max: 30 }, { windowMs: DAY, max: 200 }],
  'project.create': [{ windowMs: 10 * MINUTE, max: 5 }, { windowMs: DAY, max: 30 }],
  // Edits of an already published project: a publisher fixes a typo or budget a few times, never in bulk.
  'project.update': [{ windowMs: 10 * MINUTE, max: 20 }, { windowMs: DAY, max: 100 }],
  'proposal.create': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 100 }],
  'message.send': [{ windowMs: MINUTE, max: 30 }, { windowMs: DAY, max: 1000 }],
  'source.upload': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 50 }],
  'ai.profile': [{ windowMs: 10 * MINUTE, max: 3 }, { windowMs: DAY, max: 20 }],
  'ai.projectBrief': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 60 }],
  // Server-side reads of public XPlace pages (profile and project import share one budget).
  'import.xplace': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 60 }],
  // Payloads captured by the browser extension (no network access; cheaper than a fetch).
  'import.xplace.ingest': [{ windowMs: 10 * MINUTE, max: 20 }, { windowMs: DAY, max: 120 }],
  // Headhunter application and edits; handle availability checks (typing in the editor) and renames.
  'headhunter.edit': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 60 }],
  'headhunter.handle': [{ windowMs: 10 * MINUTE, max: 60 }, { windowMs: DAY, max: 500 }],
  // Profile writes carry images and drive the trial state; a person edits a few times an hour at most.
  'profile.update': [{ windowMs: 10 * MINUTE, max: 20 }, { windowMs: DAY, max: 200 }],
  // Signed-in visitors of the support chat (anonymous ones are limited per address below).
  'support.message': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 100 }],
  // Feature suggestions: a person rarely has more than a few ideas a day.
  'feedback.submit': [{ windowMs: 10 * MINUTE, max: 3 }, { windowMs: DAY, max: 10 }],
  // Thumbs-up on the ideas screen: a toggle, so a person may change their mind, but never in bulk.
  'feedback.vote': [{ windowMs: 10 * MINUTE, max: 30 }, { windowMs: DAY, max: 200 }],
  // Takedown and correction reports on external listings: rare by nature, and a flood of them can pause a source.
  'external.report': [{ windowMs: 10 * MINUTE, max: 5 }, { windowMs: DAY, max: 20 }],
  // A signed-in person adding or changing a password: rare, and each change ends the account's other sign-ins.
  'auth.passwordUpdate': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 30 }],
} as const;

// Anonymous callers have no account, so their budget is per client address (see client-ip.ts: IPv4, or
// the IPv6 /64). Several people can share one address (office, campus, mobile carrier NAT), so these are
// generous for humans and still bound a single source.
export const anonymousLimits = {
  'support.message': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 60 }],
  // Guests have no account behind them, so they get less than signed-in accounts.
  'feedback.submit': [{ windowMs: 10 * MINUTE, max: 2 }, { windowMs: DAY, max: 5 }],
  'external.report': [{ windowMs: 10 * MINUTE, max: 3 }, { windowMs: DAY, max: 10 }],
  'notifications.unsubscribe': [{ windowMs: 10 * MINUTE, max: 20 }, { windowMs: DAY, max: 100 }],
  // MCP authorization server (src/lib/oauth). AI platforms register and connect from shared egress addresses, so these are generous.
  'oauth.register': [{ windowMs: 10 * MINUTE, max: 60 }, { windowMs: DAY, max: 600 }],
  'oauth.authorize': [{ windowMs: 10 * MINUTE, max: 60 }, { windowMs: DAY, max: 600 }],
  // Email-and-password sign-in (src/app/api/auth/password). These are per CLIENT address, like everything in this table. Each of the first
  // two can send an email to an address the caller chooses, so they are tight; the per-MAILBOX limit is separate (`addressMailLimits`
  // below), because one client address can target many mailboxes and many client addresses can target one. The reset code itself is
  // unguessable; its limit only bounds guessing.
  'auth.register': [{ windowMs: 10 * MINUTE, max: 5 }, { windowMs: DAY, max: 20 }],
  'auth.resetRequest': [{ windowMs: 10 * MINUTE, max: 5 }, { windowMs: DAY, max: 20 }],
  'auth.resetConfirm': [{ windowMs: 10 * MINUTE, max: 10 }, { windowMs: DAY, max: 50 }],
} as const;

const HOUR = 60 * MINUTE;
// Mails the auth routes may send to ONE email address, whoever asks and from wherever. It bounds mail-bombing of a single mailbox by an
// attacker who rotates client addresses. There is one bucket per action so that exhausting one cannot lock the owner out of the other:
// `signup` (the register route: set-your-password, Google-merge and existing-account mails) and `reset` ("forgot password"), which has the
// slightly higher budget because it is the owner's way back in. An over-limit request is answered like success and sends no mail.
export type MailboxAction = 'signup' | 'reset';
export const addressMailLimits: Record<MailboxAction, readonly Policy[]> = {
  signup: [{ windowMs: HOUR, max: 3 }, { windowMs: DAY, max: 10 }],
  reset: [{ windowMs: HOUR, max: 5 }, { windowMs: DAY, max: 15 }],
};
// Site-wide ceilings per cost feature, independent of who calls. They bound spend when many accounts or
// addresses act together. Override with GLOBAL_BUDGET_<FEATURE>_HOURLY / _DAILY (feature in upper snake
// case: AI_PROFILE, AI_PROJECT_BRIEF, AI_SUPPORT_TRIAGE, AI_FEEDBACK_TRIAGE, IMPORT_XPLACE, EXTERNAL_CLASSIFY).
export const globalBudgets = {
  'ai.profile': { hourly: 60, daily: 300 },
  'ai.projectBrief': { hourly: 120, daily: 1000 },
  'ai.supportTriage': { hourly: 120, daily: 600 },
  'ai.feedbackTriage': { hourly: 30, daily: 150 },
  'import.xplace': { hourly: 120, daily: 600 },
  // External listings: the first run classifies about 50 listings, later runs a handful a day.
  'external.classify': { hourly: 60, daily: 200 },
} as const;

export type ActionKey = keyof typeof actionLimits;
export type AnonymousAction = keyof typeof anonymousLimits;
export type BudgetFeature = keyof typeof globalBudgets;
type Policy = { readonly windowMs: number; readonly max: number };


const tooMany = rateLimitedResponse;
// Never turn a limiter outage into unlimited AI spend or marketplace spam.
const unavailable = () => {
  console.warn('security_rate_limit_unavailable');
  return Response.json({ code: 'SECURITY_CHECK_UNAVAILABLE', error: 'לא ניתן לבצע את הפעולה כרגע. נסו שוב בהמשך.' }, {
    status: 503, headers: { 'Retry-After': '30', 'Cache-Control': 'no-store' },
  });
};

// One fixed document per key, shared by all instances: counts live in fixed windows inside it, are
// advanced in a transaction, and the document expires (Firestore TTL on expiresAt) after the longest window.
// Returns 0 when the call is allowed (and counted), otherwise the seconds until the blocking window ends.
async function consume(documentId: string, policies: readonly Policy[]): Promise<number> {
  const db = firestore();
  const ref = db.collection('securityRateLimits').doc(documentId);
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const now = Date.now();
    const previous = snapshot.get('windows') as { start?: number; count?: number }[] | undefined;
    const windows = policies.map((policy, index) => {
      const start = Math.floor(now / policy.windowMs) * policy.windowMs;
      const saved = previous?.[index];
      const count = saved?.start === start && Number.isSafeInteger(saved.count) && saved.count! >= 0 ? saved.count! : 0;
      return { start, count, policy };
    });
    const blocked = windows.filter(window => window.count >= window.policy.max);
    if (blocked.length) return Math.max(...blocked.map(window => Math.ceil((window.start + window.policy.windowMs - now) / 1000)));
    tx.set(ref, {
      windows: windows.map(({ start, count }) => ({ start, count: count + 1 })),
      expiresAt: Timestamp.fromMillis(Math.max(...windows.map(window => window.start + window.policy.windowMs))),
    });
    return 0;
  });
}

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function enforceActionLimit(uid: string, action: ActionKey): Promise<Response | null> {
  try {
    // No raw identity or content in the document id.
    const retryAfter = await consume(sha256([uid, action]), actionLimits[action]);
    return retryAfter ? tooMany(retryAfter) : null;
  } catch { return unavailable(); }
}

/** Per-client-address budget for callers without an account. `ip` comes from `clientIp(request)`. */
export async function enforceAnonymousLimit(ip: string, action: AnonymousAction): Promise<Response | null> {
  try {
    const retryAfter = await consume(sha256(['ip', ip, action]), anonymousLimits[action]);
    return retryAfter ? tooMany(retryAfter) : null;
  } catch { return unavailable(); }
}

/**
 * Per-mailbox budget of the email-and-password routes, one bucket per `action` (see `addressMailLimits`). `email` is the address the caller typed; it is trimmed and lower-cased here, and only its
 * SHA-256 hash is used as the document id, so no address is stored. Spent for every address alike (registered or not), so the outcome says
 * nothing about the account. `limited`: send no mail and answer as for success. `unavailable`: the counter failed; the carried response is
 * the 503 to send (fail closed, like every other limit here).
 */
export async function consumeAddressMailLimit(action: MailboxAction, email: string): Promise<{ status: 'ok' } | { status: 'limited' } | { status: 'unavailable'; response: Response }> {
  try {
    const retryAfter = await consume(sha256(['mailbox', action, email.trim().toLowerCase()]), addressMailLimits[action]);
    return retryAfter ? { status: 'limited' } : { status: 'ok' };
  } catch { return { status: 'unavailable', response: unavailable() }; }
}

const envName = (feature: BudgetFeature) => feature.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/\./g, '_').toUpperCase();
function tuned(feature: BudgetFeature, kind: 'HOURLY' | 'DAILY', fallback: number): number {
  const raw = process.env[`GLOBAL_BUDGET_${envName(feature)}_${kind}`];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}
/** Effective ceilings of a feature: the defaults above unless the GLOBAL_BUDGET_* environment overrides them. */
export function globalBudgetPolicies(feature: BudgetFeature): Policy[] {
  const defaults = globalBudgets[feature];
  return [{ windowMs: HOUR, max: tuned(feature, 'HOURLY', defaults.hourly) }, { windowMs: DAY, max: tuned(feature, 'DAILY', defaults.daily) }];
}

/**
 * Counts one use of a cost feature against its site-wide hourly and daily ceilings (one document per
 * feature, both windows in one transaction). `unavailable` means the counter could not be read or written:
 * callers must treat it as "do not spend".
 */
export async function consumeGlobalBudget(feature: BudgetFeature): Promise<{ status: 'ok' } | { status: 'exhausted'; retryAfter: number } | { status: 'unavailable' }> {
  try {
    const retryAfter = await consume(`global:${feature}`, globalBudgetPolicies(feature));
    return retryAfter ? { status: 'exhausted', retryAfter } : { status: 'ok' };
  } catch {
    console.warn('security_rate_limit_unavailable');
    return { status: 'unavailable' };
  }
}

export async function enforceGlobalBudget(feature: BudgetFeature): Promise<Response | null> {
  const result = await consumeGlobalBudget(feature);
  if (result.status === 'ok') return null;
  if (result.status === 'unavailable') return unavailable();
  console.warn(JSON.stringify({ event: 'global_budget_exhausted', severity: 'WARNING', feature }));
  return Response.json({ code: 'FEATURE_BUDGET_EXHAUSTED', error: 'השירות עמוס כרגע. נסו שוב מאוחר יותר.' }, {
    status: 503, headers: { 'Retry-After': String(result.retryAfter), 'Cache-Control': 'no-store' },
  });
}

import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { after } from 'next/server';
import { Resend } from 'resend';
import { adminAuth } from '@/lib/auth/firebase-admin';
import { firestore } from '@/lib/db/firestore';
import { HEADHUNTERS_COLLECTION, HEADHUNTER_MAIL_OUTBOX_COLLECTION } from '@/lib/headhunters/constants';
import { buildDecisionMail, buildReviewRequestMail, REVIEW_REQUEST_KIND, type DecisionMail, type DecisionMailInput } from '@/lib/headhunters/mail';
import { supportContactEmail, validEmail } from '@/lib/support/config';
import { transactionalMailConfig } from './config.ts';

// The only sender of headhunter emails. src/lib/headhunters/store.ts writes each job in the same transaction as the change
// it reports, so it cannot be committed without its email: one per mailed decision (to the owner; the API and the review
// script alike), and one `kind: 'review-request'` per requested page (to the site operators). Same lease, backoff and
// attempts model as src/lib/support/slack/outbox.ts. These are one-off transactional mails, so the daily-digest switch
// PROJECT_NOTIFICATIONS_ENABLED does not apply (transactionalMailConfig).

type JobState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';
export type HeadhunterMailResult = 'done' | 'retry' | 'skipped' | 'failed' | 'deferred' | 'busy';

const MAX_ATTEMPTS = 8;
const LEASE_MS = 60_000;
const MAX_BACKOFF_MS = 3_600_000;
/** How long a job waits before it is looked at again while mail is not configured. Attempts are not consumed. */
const MAIL_OFF_DEFER_MS = 15 * 60_000;
const EMAIL_SHAPE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

type Recipients = { to: string[]; reason?: 'account_disabled' | 'no_address' };
type Claim = { data: Record<string, unknown>; attempts: number; to?: string[] };
/** What differs between the job kinds; the claim, send, retry and finish steps are shared. */
type Prepared = { mail: DecisionMail | null; recipients: () => Promise<Recipients>; idempotencyKey: string; event: string; tag: Record<string, unknown> };
const jobsCollection = () => firestore().collection(HEADHUNTER_MAIL_OUTBOX_COLLECTION);

export const normalizeEmail = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL_SHAPE.test(email) ? email : null;
};

/**
 * Where the decision goes: the owner's verified account address AND the address typed on the minisite (the product owner asked
 * for both). The contact address is read now, not at decision time, so an edit is honoured. One message with both in `to`
 * (one send, one idempotency key, one retry unit; a partial failure cannot double-mail the other address). A disabled account
 * gets nothing. An empty list means there is nobody to tell.
 */
export async function resolveRecipients(uid: string): Promise<Recipients> {
  let account: string | null = null;
  try {
    const identity = await adminAuth().getUser(uid);
    if (identity.disabled) return { to: [], reason: 'account_disabled' };
    if (identity.emailVerified) account = normalizeEmail(identity.email);
  } catch (error) {
    // A deleted account has no address; anything else (network, quota) is retried.
    if ((error as { code?: string } | null)?.code !== 'auth/user-not-found') throw error;
  }
  const record = await firestore().collection(HEADHUNTERS_COLLECTION).doc(uid).get();
  const contact = normalizeEmail(record.exists ? record.get('contact.email') : undefined);
  const to = [...new Set([account, contact].filter((value): value is string => value !== null))];
  return to.length ? { to } : { to, reason: 'no_address' };
}

/**
 * Who hears about a requested page: HEADHUNTER_REVIEW_NOTIFY_EMAILS (comma-separated), else the support inbox. Invalid
 * entries are dropped, so one typo does not silence the others.
 */
export function reviewNotifyRecipients(): string[] {
  const listed = (process.env.HEADHUNTER_REVIEW_NOTIFY_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean);
  const valid = [...new Set(listed.filter(validEmail))];
  const invalid = listed.filter((email) => !validEmail(email)).length;
  if (invalid) console.error(JSON.stringify({ event: 'headhunter_review_recipients_invalid', invalid }));
  return valid.length ? valid : [supportContactEmail().toLowerCase()];
}

function prepare(jobId: string, { data }: Claim): Prepared {
  const uid = String(data.uid);
  const handle = String(data.handle);
  const displayName = String(data.displayName);
  const reason = data.reason ? String(data.reason) : undefined;
  if (data.kind === REVIEW_REQUEST_KIND) {
    const status = data.status === 'draft' ? 'draft' : 'pending';
    return {
      mail: buildReviewRequestMail({ uid, handle, displayName, status, reason, fastTrack: data.fastTrack === true }),
      recipients: async () => ({ to: reviewNotifyRecipients() }),
      idempotencyKey: `headhunter-review/${jobId}`, event: 'headhunter_review_mail', tag: { status },
    };
  }
  const action = data.action as DecisionMailInput['action'];
  return {
    mail: buildDecisionMail({ action, handle, displayName, ...(reason ? { reason } : {}), ...(data.trial ? { trial: true } : {}) }),
    recipients: () => resolveRecipients(uid),
    // Derived from the job id (= the audit entry id).
    idempotencyKey: `headhunter-decision/${jobId}`, event: 'headhunter_mail', tag: { action },
  };
}

/** Fire-and-forget processing after the response. Outside a request scope it is a silent no-op; the sweep picks the job up. */
export function kickHeadhunterMailJob(jobId: string | undefined) {
  if (!jobId) return;
  try {
    after(() => processHeadhunterMailJob(jobId).then(() => undefined, () => undefined));
  } catch {
    /* not inside a request */
  }
}

export async function processHeadhunterMailJob(jobId: string): Promise<HeadhunterMailResult> {
  const config = transactionalMailConfig();
  const db = firestore();
  const ref = db.collection(HEADHUNTER_MAIL_OUTBOX_COLLECTION).doc(jobId);
  try {
    const claim = await db.runTransaction(async (tx): Promise<Claim | 'deferred' | null> => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists) return null;
      const data = snapshot.data()!;
      const now = Date.now();
      const claimable = (data.state === 'pending' && data.nextAt <= now) || (data.state === 'running' && data.leaseUntil < now);
      if (!claimable) return null;
      // Not configured: push the job back without consuming an attempt, so a missing key never turns into a failed job.
      if (!config) { tx.update(ref, { state: 'pending' satisfies JobState, nextAt: now + MAIL_OFF_DEFER_MS, leaseUntil: 0 }); return 'deferred'; }
      const attempts = (data.attempts || 0) + 1;
      const leaseUntil = now + LEASE_MS;
      tx.update(ref, { state: 'running' satisfies JobState, attempts, leaseUntil, nextAt: leaseUntil });
      return { data, attempts, ...(Array.isArray(data.to) && data.to.length ? { to: data.to.map(String) } : {}) };
    });
    if (claim === null) return 'skipped';
    if (claim === 'deferred') { console.info(JSON.stringify({ event: 'headhunter_mail_deferred', reason: 'mail_not_configured' })); return 'deferred'; }
    const finish = (state: 'done' | 'skipped' | 'failed', extra: Record<string, unknown> = {}) =>
      ref.update({ state: state satisfies JobState, nextAt: FieldValue.delete(), leaseUntil: FieldValue.delete(), ...extra });
    const review = claim.data.kind === REVIEW_REQUEST_KIND;
    let event = review ? 'headhunter_review_mail' : 'headhunter_mail';
    let tag: Record<string, unknown> = {};
    try {
      const job = prepare(jobId, claim);
      ({ event, tag } = job);
      if (!job.mail) { await finish('skipped', { skipReason: 'not_mailed' }); return 'skipped'; }
      // Recipients are resolved once and pinned on the job: a retry must send the same payload, or Resend refuses the reused
      // idempotency key and an address edit between attempts would wedge the job until it fails.
      const recipients: Recipients = claim.to ? { to: claim.to } : await job.recipients();
      if (!claim.to && recipients.to.length) await ref.update({ to: recipients.to });
      if (!recipients.to.length) {
        await finish('skipped', { skipReason: recipients.reason });
        console.info(JSON.stringify({ event: `${event}_skipped`, ...tag, reason: recipients.reason }));
        return 'skipped';
      }
      // The key is stable per job: a retry after a lost response or a failed state write returns the first send instead of
      // mailing again.
      const result = await new Resend(config!.apiKey).emails.send(
        { from: config!.from, to: recipients.to, subject: job.mail.subject, text: job.mail.text, html: job.mail.html },
        { idempotencyKey: job.idempotencyKey, signal: AbortSignal.timeout(15_000) },
      );
      if (result.error || !result.data?.id) throw new Error('DELIVERY_FAILED');
      await finish('done', { recipientCount: recipients.to.length });
      console.info(JSON.stringify({ event: `${event}_sent`, ...tag, recipients: recipients.to.length, attempt: claim.attempts }));
      return 'done';
    } catch (error) {
      // Fixed event name plus a coarse code: no addresses, names or provider bodies.
      const code = error instanceof Error && error.message === 'DELIVERY_FAILED' ? 'delivery_failed' : error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'error';
      console.error(JSON.stringify({ event: `${event}_failed`, ...tag, attempt: claim.attempts, code }));
      if (claim.attempts >= MAX_ATTEMPTS) { await finish('failed', { lastError: code }); return 'failed'; }
      await ref.update({ state: 'pending' satisfies JobState, nextAt: Date.now() + Math.min(2 ** claim.attempts * 30_000, MAX_BACKOFF_MS), leaseUntil: FieldValue.delete(), lastError: code });
      return 'retry';
    }
  } catch {
    console.error(JSON.stringify({ event: 'headhunter_mail_sweep_failed' }));
    return 'retry';
  }
}

/** Sweep for due jobs. Single-field query only (no composite index); finished jobs drop out because nextAt is removed. */
export async function processDueHeadhunterMailJobs(limit = 25, budgetMs = 30_000) {
  // The sweep shares the notifications scheduler call (180 s attempt deadline) with the digest, which takes up to 120 s:
  // stop starting new jobs after the budget; the rest stay due for the next run.
  const started = Date.now();
  const snapshot = await jobsCollection().where('nextAt', '<=', Date.now()).orderBy('nextAt').limit(limit).get();
  const counts = { due: snapshot.docs.length, sent: 0, retry: 0, failed: 0, skipped: 0, deferred: 0 };
  for (const doc of snapshot.docs) {
    if (Date.now() - started > budgetMs) break;
    const result = await processHeadhunterMailJob(doc.id);
    if (result === 'done') counts.sent++;
    else if (result === 'retry') counts.retry++;
    else if (result === 'failed') counts.failed++;
    else if (result === 'deferred') counts.deferred++;
    else counts.skipped++;
  }
  return counts;
}

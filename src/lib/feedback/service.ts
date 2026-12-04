import 'server-only';
import { createHash } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';
import { validEmail } from '@/lib/support/config';
import { SupportError } from '@/lib/support/http';
import { enqueueSlackJobs, kickSlackJobs } from '@/lib/support/slack/outbox';
import { supportSlackConfig } from '@/lib/support/slack/config';
import { supporterKey } from '@/lib/feedback/triage';
import { eraseAccountVotes } from '@/lib/feedback/votes';
import { FEEDBACK_CONSENT_VERSION, FEEDBACK_MAX_TEXT, FEEDBACK_MIN_TEXT, FEEDBACK_RETENTION_MONTHS } from '@/lib/feedback/shared';

type Viewer = { uid: string } | null;
export type FeedbackInput = { id: string; text: string; page: string; notify: boolean; email: string };

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
// Tab, newline and carriage return are fine in a suggestion; every other control character is not.
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
/** Accepted suggestions per hour across ALL visitors. Bounds storage and Slack noise when many addresses act together. */
export const FEEDBACK_SITE_HOURLY_LIMIT = 100;
const SITE_BUDGET_DOCUMENT = 'site-hour';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const invalid = (message = 'נא לכתוב הצעה של 10 עד 2,000 תווים.') => new SupportError('INVALID', 400, message);
export const normalizeFeedbackText = (text: string) => text.replace(/\r\n?/g, '\n').trim();
/** Same suggestion with different spacing, case or punctuation at the edges is still the same suggestion. */
export const feedbackTextDigest = (text: string) => sha(normalizeFeedbackText(text).replace(/\s+/g, ' ').toLowerCase());
/** The language is a hint for triage only: Hebrew letters win when they are a fifth of the letters. */
export function feedbackLanguage(text: string): 'he' | 'en' {
  const hebrew = (text.match(/[֐-׿]/g) || []).length;
  const letters = (text.match(/\p{L}/gu) || []).length || 1;
  return hebrew / letters >= 0.2 ? 'he' : 'en';
}
export function retentionDeadline(from: number, months = FEEDBACK_RETENTION_MONTHS) {
  const date = new Date(from);
  date.setUTCMonth(date.getUTCMonth() + months);
  return Timestamp.fromMillis(date.getTime());
}

export function feedbackInput(body: unknown): FeedbackInput {
  if (!body || typeof body !== 'object') throw invalid();
  const data = body as Record<string, unknown>;
  if (data.website) throw new SupportError('INVALID', 400, 'הבקשה נדחתה.');
  if (typeof data.id !== 'string' || !UUID.test(data.id) || typeof data.text !== 'string') throw invalid();
  const text = normalizeFeedbackText(data.text);
  if (text.length < FEEDBACK_MIN_TEXT || text.length > FEEDBACK_MAX_TEXT || CONTROL.test(text)) throw invalid();
  if (data.consentVersion !== FEEDBACK_CONSENT_VERSION) throw invalid('הטופס התעדכן. נא לרענן את העמוד ולנסות שוב.');
  const notify = data.notify === true;
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (notify && !validEmail(email)) throw invalid('כדי לקבל עדכון נא למלא כתובת מייל תקינה, או לבטל את התיבה.');
  const page = typeof data.page === 'string' && /^\/(?!\/)[^\s?#]*$/.test(data.page) ? data.page.slice(0, 500) : '/';
  return { id: data.id.toLowerCase(), text, page, notify, email: notify ? email : '' };
}

/**
 * True when this exact suggestion (same id and text) is already stored: a client retry after a lost response.
 * The route answers it before charging, so confirming receipt never spends the person's allowance. Still behind the human check.
 */
export async function acceptedFeedbackRetry(input: FeedbackInput): Promise<boolean> {
  const existing = await firestore().collection('productFeedback').doc(input.id).get();
  return existing.exists && existing.get('textDigest') === feedbackTextDigest(input.text);
}

/**
 * Stores one suggestion and, in the same transaction, the Slack job that announces it. An identical retry
 * (same id and text) returns the stored result without a second row, budget unit or Slack card.
 * `authorKey` identifies the author for duplicate detection only (the account id, or the caller's address); it is never stored.
 */
export async function submitFeedback(viewer: Viewer, authorKey: string, input: FeedbackInput) {
  const db = firestore();
  const ref = db.collection('productFeedback').doc(input.id);
  const textDigest = feedbackTextDigest(input.text);
  // Pseudonymous author id for the demand count (one per author per backlog item). The address itself is never stored.
  const authorHash = sha(viewer ? `uid:${viewer.uid}` : `guest:${authorKey}`);
  const digestRef = db.collection('productFeedbackDigests').doc(sha(`${viewer ? `uid:${viewer.uid}` : `guest:${authorKey}`}\n${textDigest}`));
  const budgetRef = db.collection('productFeedbackLimits').doc(SITE_BUDGET_DOCUMENT);
  const slack = supportSlackConfig();
  const result = await db.runTransaction(async (tx) => {
    const [existing, duplicate, budget] = await Promise.all([tx.get(ref), tx.get(digestRef), tx.get(budgetRef)]);
    if (existing.exists) {
      if (existing.data()!.textDigest !== textDigest) throw new SupportError('CONFLICT', 409, 'ההצעה השתנתה. נא לשלוח אותה כהצעה חדשה.');
      return { id: input.id, jobIds: [] as string[], retried: true };
    }
    if (duplicate.exists) throw new SupportError('DUPLICATE', 409, 'כבר קיבלנו מכם הצעה זהה. תודה!');
    const now = Date.now();
    const window = Math.floor(now / 3_600_000);
    const used = budget.data()?.window === window ? (budget.data()?.count || 0) : 0;
    if (used >= FEEDBACK_SITE_HOURLY_LIMIT) throw new SupportError('RATE_LIMIT', 429, 'התקבלו הרבה הצעות בשעה האחרונה. נסו שוב מאוחר יותר.');
    const expiresAt = retentionDeadline(now);
    tx.create(ref, {
      authorHash, kind: 'feature', text: input.text, textDigest, page: input.page, language: feedbackLanguage(input.text),
      author: { uid: viewer?.uid ?? null, kind: viewer ? 'account' : 'guest' },
      ...(input.notify ? { notify: { optedIn: true, email: input.email } } : {}),
      consent: { version: FEEDBACK_CONSENT_VERSION, at: Timestamp.fromMillis(now) },
      status: 'new', createdAt: Timestamp.fromMillis(now), updatedAt: Timestamp.fromMillis(now), expiresAt,
    });
    tx.create(digestRef, { feedbackId: input.id, createdAt: Timestamp.fromMillis(now), expiresAt });
    tx.set(budgetRef, { window, count: used + 1 });
    // The triage job is queued with the suggestion in this transaction; it runs with or without Slack.
    return { id: input.id, jobIds: enqueueSlackJobs(tx, 'feedback', input.id, slack ? ['feedback', 'feedbackTriage'] : ['feedbackTriage']), retried: false };
  });
  kickSlackJobs(result.jobIds);
  return { id: result.id, retried: result.retried };
}

/**
 * Erases everything the intake holds for an account: its suggestions (text, notify email, author id), their duplicate-detection
 * digests, the per-item supporter markers and its thumbs-up votes on the ideas screen. Aggregate demand counters on backlog items stay (they carry no identity).
 * Call it from the account deletion path and from data-erasure requests (plan 5.5); the site has no such path yet.
 */
export async function eraseAccountFeedback(uid: string): Promise<{ suggestions: number }> {
  const db = firestore();
  let suggestions = 0;
  for (;;) {
    const batch = await db.collection('productFeedback').where('author.uid', '==', uid).limit(100).get();
    if (batch.empty) {
      // Votes are keyed by a hash of the account, so they are found by recomputing the id for every backlog item, not by query.
      await eraseAccountVotes(uid);
      return { suggestions };
    }
    for (const doc of batch.docs) {
      const data = doc.data();
      const digests = await db.collection('productFeedbackDigests').where('feedbackId', '==', doc.id).get();
      await Promise.all(digests.docs.map((digest) => digest.ref.delete()));
      if (typeof data.backlogItemId === 'string' && typeof data.authorHash === 'string') {
        await db.collection('productBacklogSupporters').doc(supporterKey(data.backlogItemId, data.authorHash)).delete();
      }
      await doc.ref.delete();
      suggestions++;
    }
  }
}

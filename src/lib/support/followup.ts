import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { Resend } from 'resend';
import { firestore } from '@/lib/db/firestore';
import { validEmail, type SupportConfig } from '@/lib/support/config';

/**
 * One friendly follow-up email when the team has answered a chat and the customer has been silent for 30 minutes.
 *
 * Rules (each one is enforced in sendFollowUpIfUnanswered):
 * - only chat conversations, only while the conversation is not closed;
 * - only when the team's reply that scheduled the job is still the newest message (the customer has not answered,
 *   and no later team reply has pushed the 30 minutes back);
 * - at most one email per silence: after one is sent, another needs a new customer message first;
 * - a site-wide hourly cap (FOLLOWUP_PER_HOUR, default 50) and a kill switch (SUPPORT_FOLLOWUP=off);
 * - the email is marked Auto-Submitted so other auto-responders never answer it. Replies go to the support inbox.
 */
export const FOLLOWUP_DELAY_MS = 30 * 60_000;
const MAX_TRANSCRIPT_MESSAGES = 10;
const MAX_MESSAGE_CHARS = 1000;
const configuredHourly = Number(process.env.FOLLOWUP_PER_HOUR);
const FOLLOWUP_PER_HOUR = Number.isInteger(configuredHourly) && configuredHourly > 0 ? configuredHourly : 50;

export type FollowUpResult = 'sent' | 'skipped';
type TranscriptMessage = { sender: 'visitor' | 'support'; text: string };

export function followUpEnabled(env: Record<string, string | undefined> = process.env) {
  return !['off', 'false', '0', 'disabled'].includes((env.SUPPORT_FOLLOWUP ?? '').trim().toLowerCase());
}

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const HEBREW = /[\u0590-\u05FF]/;

const COPY = {
  he: {
    dir: 'rtl' as const,
    subject: 'עדיין כאן בשבילך | Freelance Place',
    greeting: (name: string) => `היי ${name}!`,
    intro: ['רצינו לוודא שהתשובה שלנו הגיעה אליך ושהכול ברור 🙂', 'לא קיבלנו ממך תשובה בצ׳אט, אז הנה השיחה שלנו כדי שיהיה קל להמשיך מאותה נקודה.'],
    you: 'את/ה',
    team: 'צוות Freelance Place',
    outro: ['אנחנו שמחים להמשיך לעזור, בכל שאלה, גם קטנה. אפשר להשיב למייל הזה או לחזור לצ׳אט באתר ונמשיך משם.'],
    cta: 'חזרה ל-Freelance Place',
    signoff: 'מחכים לשמוע ממך,\nצוות Freelance Place',
    note: 'שלחנו לך את המייל הזה פעם אחת בלבד, כי השארת לנו כתובת מייל בצ׳אט.',
  },
  en: {
    dir: 'ltr' as const,
    subject: 'Still here for you | Freelance Place',
    greeting: (name: string) => `Hi ${name}!`,
    intro: ['We just wanted to make sure our answer reached you and that everything is clear 🙂', 'We have not heard back in the chat, so here is our conversation to make it easy to pick up where we left off.'],
    you: 'You',
    team: 'Freelance Place team',
    outro: ['We would be happy to keep helping, with any question at all, however small. Just reply to this email or head back to the chat on the site and we will continue from there.'],
    cta: 'Back to Freelance Place',
    signoff: 'Looking forward to hearing from you,\nThe Freelance Place team',
    note: 'You are getting this email once because you left us your address in the chat.',
  },
};

function firstName(name: string) {
  const first = name.trim().split(/\s+/)[0] || '';
  return /^[\p{L}][\p{L}'’-]{0,29}$/u.test(first) ? first : '';
}

export function buildFollowUpEmail(input: { name: string; messages: TranscriptMessage[]; origin: string }) {
  const lastTeam = [...input.messages].reverse().find((message) => message.sender === 'support');
  const language: 'he' | 'en' = HEBREW.test(lastTeam?.text || input.messages.map((message) => message.text).join(' ')) ? 'he' : 'en';
  const copy = COPY[language];
  const name = firstName(input.name);
  const greeting = name ? copy.greeting(name) : language === 'he' ? 'היי!' : 'Hi there!';
  const transcript = input.messages.slice(-MAX_TRANSCRIPT_MESSAGES).map((message) => ({ who: message.sender === 'support' ? copy.team : copy.you, text: message.text.replace(/\x00/g, '').trim().slice(0, MAX_MESSAGE_CHARS) }));
  const text = [greeting, '', ...copy.intro.flatMap((line) => [line, '']), ...transcript.flatMap((item) => [`${item.who}:`, item.text, '']), ...copy.outro.flatMap((line) => [line, '']), input.origin, '', copy.signoff, '', '--', copy.note].join('\n');
  const align = language === 'he' ? 'right' : 'left';
  const bubbles = transcript.map((item) => {
    const mine = item.who === copy.you;
    return `<div style="margin:0 0 10px;padding:10px 14px;border-radius:12px;background:${mine ? '#eef1f8' : '#e9f6ee'};white-space:pre-wrap"><div style="font-size:12px;font-weight:bold;color:#6b7385;margin-bottom:4px">${escapeHtml(item.who)}</div>${escapeHtml(item.text)}</div>`;
  }).join('');
  const paragraphs = (lines: string[]) => lines.map((line) => `<p style="margin:0 0 14px">${escapeHtml(line)}</p>`).join('');
  const html = `<!doctype html><html dir="${copy.dir}" lang="${language}"><body style="margin:0;padding:24px;background:#f6f7fb"><div dir="${copy.dir}" style="max-width:560px;margin:0 auto;padding:28px;background:#fff;border-radius:14px;font:16px/1.6 Arial,Helvetica,sans-serif;color:#1d2433;text-align:${align}"><h1 style="margin:0 0 16px;font-size:22px">${escapeHtml(greeting)}</h1>${paragraphs(copy.intro)}<div style="margin:18px 0">${bubbles}</div>${paragraphs(copy.outro)}<p style="margin:18px 0"><a href="${escapeHtml(input.origin)}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#2b5cff;color:#fff;text-decoration:none">${escapeHtml(copy.cta)}</a></p><p style="margin:0;white-space:pre-line">${escapeHtml(copy.signoff)}</p><hr style="border:0;border-top:1px solid #e5e8f0;margin:22px 0 12px"><p style="margin:0;font-size:13px;color:#6b7385">${escapeHtml(copy.note)}</p></div></body></html>`;
  return { subject: copy.subject, text, html, language };
}

async function spendHourlyBudget(): Promise<boolean> {
  const db = firestore();
  const ref = db.collection('supportRateLimits').doc('followup-hour');
  return db.runTransaction(async (tx) => {
    const budget = await tx.get(ref);
    const window = Math.floor(Date.now() / 3_600_000);
    const count = budget.data()?.window === window ? (budget.data()?.count || 0) : 0;
    if (count >= FOLLOWUP_PER_HOUR) return false;
    tx.set(ref, { window, count: count + 1 });
    return true;
  });
}

/** Runs from the outbox 30 minutes after a team reply. Safe to run again: the email goes out at most once per silence. */
export async function sendFollowUpIfUnanswered(config: SupportConfig, conversationId: string, agentMessageId: string, now = Date.now()): Promise<FollowUpResult> {
  if (!followUpEnabled()) return 'skipped';
  const db = firestore();
  const ref = db.collection('supportConversations').doc(conversationId);
  const snapshot = await ref.get();
  if (!snapshot.exists) return 'skipped';
  const conversation = snapshot.data()!;
  if (conversation.channel !== 'chat' || conversation.status === 'closed' || !validEmail(conversation.email)) return 'skipped';
  const recent = await ref.collection('messages').orderBy('createdAt', 'desc').limit(30).get();
  const messages = recent.docs.map((doc) => ({ id: doc.id, ...doc.data() } as { id: string; sender: string; text?: string; createdAt: Timestamp; delivery?: string })).reverse();
  const newest = messages.at(-1);
  // The customer answered, or a later team reply has its own follow-up scheduled.
  if (!newest || newest.id !== agentMessageId || newest.sender !== 'support' || newest.delivery !== 'sent') return 'skipped';
  if (now - newest.createdAt.toMillis() < FOLLOWUP_DELAY_MS - 5_000) return 'skipped';
  const lastVisitor = [...messages].reverse().find((message) => message.sender === 'visitor');
  const sentAt = conversation.followupAt instanceof Timestamp ? conversation.followupAt.toMillis() : 0;
  if (sentAt && sentAt >= (lastVisitor?.createdAt.toMillis() ?? 0)) return 'skipped';
  if (!(await spendHourlyBudget())) return 'skipped';
  const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://freelance-place.com').origin;
  const email = buildFollowUpEmail({ name: String(conversation.name || ''), origin, messages: messages.map((message) => ({ sender: message.sender === 'support' ? 'support' as const : 'visitor' as const, text: String(message.text || '') })) });
  const result = await new Resend(config.apiKey).emails.send(
    { from: config.from, to: [conversation.email], replyTo: config.inbox, subject: email.subject, text: email.text, html: email.html, headers: { 'Auto-Submitted': 'auto-generated' } },
    { idempotencyKey: `support-followup/${conversationId}/${agentMessageId}`, signal: AbortSignal.timeout(15_000) },
  );
  if (result.error || !result.data?.id) throw new Error('RESEND_SEND_FAILED');
  await ref.update({ followupAt: Timestamp.fromMillis(now), followupFor: agentMessageId });
  return 'sent';
}

// The headhunter emails: decisions to the owner and review notices to the operators (pure: builds subject and bodies, sends nothing). Content is limited to the page name,
// the minisite or editor link and the moderator's reason; no contact details, counters or internal flags. Links come from
// minisiteUrl and absoluteUrl, so the origin is never hard-coded here.
import { absoluteUrl, SITE_NAME } from '../seo/site.ts';
import { HEADHUNTER_EDITOR_PATH, HEADHUNTER_MIN_PROJECTS } from './constants.ts';
import { REVIEW_REASON_BELOW_FLOOR, REVIEW_REASON_DISPLAY_NAME, REVIEW_REASON_FLAGGED_HANDLE } from './counter.ts';
import { TRIAL_STATUS } from './editor-copy.ts';
import type { ModerationAction } from './moderation.ts';
import { minisiteUrl } from './urls.ts';

export type DecisionMail = { subject: string; text: string; html: string };
/** `trial`: an approved fast-track page that has not reached the threshold yet (the 40-hour window is running). */
export type DecisionMailInput = { action: ModerationAction; handle: string; displayName: string; reason?: string; trial?: boolean };

/** The decisions that email the owner. suspend and reinstate are deliberately silent here. */
export const MAILED_ACTIONS: readonly ModerationAction[] = ['approve', 'reject', 'request-changes'];

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

export function buildDecisionMail(input: DecisionMailInput): DecisionMail | null {
  if (!MAILED_ACTIONS.includes(input.action)) return null;
  const name = oneLine(input.displayName);
  const reason = oneLine(input.reason ?? '');
  const editor = absoluteUrl(HEADHUNTER_EDITOR_PATH);

  let subject: string;
  let lines: string[];
  let link: { url: string; label: string };
  if (input.action === 'approve') {
    const page = minisiteUrl(input.handle);
    subject = `עמוד הסוכנות שלכם ב־${SITE_NAME} אושר`;
    lines = [
      `העמוד של ${name} אושר והוא פעיל.`,
      'התג עם שם הסוכנות מופיע עכשיו על הפרויקטים הפתוחים שלכם.',
      'אפשר לשתף את הקישור לעמוד עם מועמדים ולקוחות, למשל בפרופיל הלינקדאין, בחתימת המייל ובהודעות גיוס.',
      ...(input.trial ? [TRIAL_STATUS.mailLine] : []),
    ];
    link = { url: page, label: 'לעמוד הסוכנות' };
  } else if (input.action === 'request-changes') {
    subject = 'נדרשים שינויים בעמוד הסוכנות שלכם';
    lines = [`בדקנו את הבקשה של ${name} ונדרשים בה שינויים לפני הפרסום.`, ...(reason ? [`הסיבה: ${reason}`] : []), 'אחרי העדכון ושמירה, הבקשה חוזרת לבדיקה.'];
    link = { url: editor, label: 'לעריכת העמוד' };
  } else {
    subject = 'הבקשה לעמוד הסוכנות לא אושרה';
    lines = [`הבקשה של ${name} לעמוד סוכנות לא אושרה.`, ...(reason ? [`הסיבה: ${reason}`] : []), 'אם לדעתכם מדובר בטעות, אפשר לפנות אלינו דרך צ׳אט התמיכה באתר.'];
    link = { url: editor, label: 'לעמוד ההגדרות' };
  }

  const text = `שלום,\n\n${lines.join('\n\n')}\n\n${link.label}: ${link.url}\n\n${SITE_NAME}`;
  const html = `<div dir="rtl" lang="he" style="font-family:Arial,sans-serif;color:#17263a;max-width:600px;margin:auto"><h2>${escapeHtml(subject)}</h2><p>שלום,</p>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}<p><a href="${escapeHtml(link.url)}" style="color:#145a4e;font-weight:bold">${escapeHtml(link.label)}</a></p><p style="color:#69766f">${escapeHtml(SITE_NAME)}</p></div>`;
  return { subject, text, html };
}

// ---------------------------------------------------------------------------------------------
// The operator's review notice
// ---------------------------------------------------------------------------------------------

/** `kind` of a review-notice job in the mail outbox. Decision jobs have no `kind`. */
export const REVIEW_REQUEST_KIND = 'review-request';
/** Reason code of a brand-new application (the other codes are the record's REVIEW_REASON_* values). */
export const REVIEW_REQUEST_NEW = 'new';

export type ReviewRequestMailInput = { uid: string; handle: string; displayName: string; status: 'draft' | 'pending'; reason?: string; fastTrack: boolean };

const REVIEW_REASON_TEXT = new Map<string, string>([
  [REVIEW_REQUEST_NEW, 'בקשה חדשה'],
  [REVIEW_REASON_DISPLAY_NAME, 'שם הסוכנות שונה'],
  [REVIEW_REASON_FLAGGED_HANDLE, 'כתובת העמוד החדשה סומנה כדומה למותג מוכר'],
  [REVIEW_REASON_BELOW_FLOOR, 'מספר הפרויקטים שפורסמו ירד מתחת לסף'],
]);

const REVIEW_SCRIPT = 'node --experimental-transform-types scripts/headhunters/review.ts --project <gcp-project-id>';

/** To the site operators, never to the owner: no contact details or email addresses of the owner. */
export function buildReviewRequestMail(input: ReviewRequestMailInput): DecisionMail {
  const name = oneLine(input.displayName);
  const draft = input.status === 'draft';
  const subject = draft ? `עמוד סוכנות חדש נוצר (טיוטה): ${name}` : `בקשה חדשה לעמוד סוכנות: ${name}`;
  const reason = REVIEW_REASON_TEXT.get(input.reason ?? '');
  const lines = [
    `שם: ${name}`,
    `כתובת מבוקשת: ${input.handle}`,
    draft ? `מצב: נוצר כטיוטה, ממתין ל־${HEADHUNTER_MIN_PROJECTS} פרויקטים שפורסמו. אין צורך לאשר כרגע.` : 'מצב: ממתין לבדיקה שלכם.',
    ...(reason ? [`סיבה: ${reason}`] : []),
    `מסלול מהיר (עלייה מיידית): ${input.fastTrack ? 'כן' : 'לא'}`,
  ];
  const decide = `${REVIEW_SCRIPT} --uid ${input.uid} --action`;
  const commands: [string, string][] = draft
    ? [['רשימת הטיוטות', `${REVIEW_SCRIPT} --status draft`], ['דחייה (הרצת ניסיון)', `${decide} reject --reason "..."`]]
    : [['רשימת הממתינים', `${REVIEW_SCRIPT} --status pending`], ['אישור (הרצת ניסיון)', `${decide} approve`], ['בקשת שינויים (הרצת ניסיון)', `${decide} request-changes --reason "..."`], ['דחייה (הרצת ניסיון)', `${decide} reject --reason "..."`]];
  const commitNote = 'הפקודות רק בודקות. כדי לבצע בפועל מוסיפים: --commit --actor <name>';
  // A page that is not approved answers 404, so a draft gets no link and a pending one is labelled as not public yet.
  const link = draft ? null : { url: minisiteUrl(input.handle), label: 'כתובת העמוד לאחר אישור (עדיין לא פומבית)' };

  const text = [...lines, ...commands.map(([label, command]) => `${label}:\n${command}`), commitNote, ...(link ? [`${link.label}: ${link.url}`] : []), SITE_NAME].join('\n\n');
  const html = `<div dir="rtl" lang="he" style="font-family:Arial,sans-serif;color:#17263a;max-width:600px;margin:auto"><h2>${escapeHtml(subject)}</h2>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}${commands.map(([label, command]) => `<p>${escapeHtml(label)}:</p><pre dir="ltr" style="text-align:left;white-space:pre-wrap;background:#f3f5f4;padding:8px">${escapeHtml(command)}</pre>`).join('')}<p>${escapeHtml(commitNote)}</p>${link ? `<p><a href="${escapeHtml(link.url)}" style="color:#145a4e;font-weight:bold">${escapeHtml(link.label)}</a></p>` : ''}<p style="color:#69766f">${escapeHtml(SITE_NAME)}</p></div>`;
  return { subject, text, html };
}

// Single source of truth for the user changelog ("מה חדש"). An entry ships in the same pull request as the feature it
// announces, so the list can never describe something that is not deployed. No runtime I/O: safe on client and server.
// Rules for the copy live in docs/changelog.md. Keep the array ordered newest first.

import type { RuntimeFeature } from '@/lib/security/runtime-switch';

export const CHANGELOG_KINDS = ['new', 'improved', 'fixed'] as const;
export type ChangelogKind = (typeof CHANGELOG_KINDS)[number];

/** The English text is data for a later language switch; the UI renders Hebrew only. */
export type ChangelogText = { he: string; en?: string };

export type ChangelogEntry = {
  /** Stable kebab-case slug, unique across the list. */
  id: string;
  /** ISO calendar date of the release, YYYY-MM-DD. */
  date: string;
  kind: ChangelogKind;
  /** Plain text, at most CHANGELOG_TITLE_MAX characters. */
  title: ChangelogText;
  /** Plain text, at most CHANGELOG_BODY_MAX characters. */
  body: ChangelogText;
  /** Internal path of the feature, starting with a single slash. */
  link?: string;
  /** Shows the "you asked, we built" mark. A flag only, never a name. */
  fromSuggestions?: boolean;
  /**
   * The entry is hidden (panel, unseen dot, toast) while this runtime switch is off, so it never announces something that is not live.
   * The server decides (`hiddenChangelogEntryIds` in served.ts); this field is data only, so the module stays free of I/O.
   */
  requiresFeature?: RuntimeFeature;
  /** Opts the entry into the site-wide feature toast. Requires `link`. Rules in docs/changelog.md. */
  toast?: ChangelogToast;
};

export type ChangelogToast = {
  /** Short headline, plain text, at most CHANGELOG_TOAST_TITLE_MAX (60). */
  title: ChangelogText;
  /** One or two sentences telling the person what to do now, plain text, at most CHANGELOG_TOAST_BODY_MAX (220). */
  body: ChangelogText;
  /** Button label, at most CHANGELOG_TOAST_CTA_MAX (28). The button goes to the entry's `link`, which is required when toast is set. */
  cta: ChangelogText;
  /** Last ISO date (inclusive) the toast may show; at most CHANGELOG_TOAST_MAX_DAYS (45) days after the entry date. */
  until: string;
};

export const CHANGELOG_TITLE_MAX = 80;
export const CHANGELOG_BODY_MAX = 400;
/** localStorage key holding the id of the newest entry the viewer has seen. */
export const CHANGELOG_SEEN_KEY = 'fz-changelog-seen';
export const CHANGELOG_TOAST_TITLE_MAX = 60;
export const CHANGELOG_TOAST_BODY_MAX = 220;
export const CHANGELOG_TOAST_CTA_MAX = 28;
export const CHANGELOG_TOAST_MAX_DAYS = 45;
/** localStorage key holding a JSON array of entry ids whose feature toast the viewer dismissed (at most CHANGELOG_TOAST_DISMISSED_CAP, newest last). */
export const CHANGELOG_TOAST_DISMISSED_KEY = 'fz-feature-toast-dismissed';
export const CHANGELOG_TOAST_DISMISSED_CAP = 20;

export const CHANGELOG_KIND_LABELS: Record<ChangelogKind, string> = { new: 'חדש', improved: 'שיפור', fixed: 'תיקון' };

export const CHANGELOG_ENTRIES: readonly ChangelogEntry[] = [
  {
    id: 'instagram-autopost',
    date: '2026-12-23',
    kind: 'new',
    title: { he: 'פרויקטים חדשים גם באינסטגרם' },
    body: { he: 'מעכשיו פרויקטים חדשים שמתפרסמים באתר משותפים אוטומטית גם בחשבון האינסטגרם של Freelance Place, עם קישור בחזרה לפרויקט. בואו לעקוב אחרינו: כפתור האינסטגרם מחכה לצד "מה חדש".' },
    requiresFeature: 'instagramAutopost',
  },
  {
    id: 'email-password-sign-in',
    date: '2026-12-14',
    kind: 'new',
    title: { he: 'התחברות גם עם אימייל וסיסמה' },
    body: { he: 'מעכשיו אפשר להתחבר גם בלי Google: משאירים שם ואימייל, בוחרים סיסמה בקישור שנשלח למייל, ונכנסים. כבר נרשמתם עם Google? אפשר להוסיף סיסמה לאותו חשבון, והפרויקטים וההצעות נשארים במקומם. יש גם "שכחתי סיסמה", ובדף החברות אפשר לראות את דרכי ההתחברות ולשנות סיסמה.' },
    link: '/signin',
    requiresFeature: 'passwordSignIn',
  },
  {
    id: 'ideas-thumbs-up',
    date: '2026-12-04',
    kind: 'new',
    title: { he: 'רעיונות שכבר הוצעו, עם 👍' },
    body: { he: 'בצ׳אט התמיכה, "הצעת פיצ׳ר" מציגה קודם רעיונות שכבר הוצעו. מצאתם רעיון שמתאים לכם? לחצו 👍 כדי לתמוך בו, וכך נדע מה הכי חשוב לכם. התמיכה פתוחה למשתמשים מחוברים, ותמיד אפשר להציע גם רעיון חדש.' },
  },
  {
    id: 'deeper-profile-sources',
    date: '2026-12-02',
    kind: 'improved',
    title: { he: 'טיוטת פרופיל עשירה יותר מ־GitHub, LinkedIn ו־Dribbble' },
    body: { he: 'חיבור GitHub מנתח עכשיו את הפעילות הציבורית שלכם: שפות, תחומים, פרויקטים מובילים ותרומות לקוד פתוח, ומשלב אותם בכישורים ובתיאור. מ־LinkedIn אפשר לשמור את הפרופיל כ־PDF ולהעלות אותו כדי לשלב ניסיון, השכלה וכישורים. גם ייבוא Dribbble כולל עכשיו יותר עבודות ופרויקטים.' },
    link: '/profile/import',
    toast: {
      title: { he: 'הפרופיל שלכם יכול לדעת עליכם יותר' },
      body: { he: 'GitHub מנותח עכשיו לעומק, Dribbble מביא יותר עבודות, ומ־LinkedIn אפשר להעלות את הפרופיל כ־PDF. כבר חיברתם? לחצו "רענון ייבוא" וצרו טיוטה חדשה.' },
      cta: { he: 'לחיבור החשבונות' },
      until: '2026-12-31',
    },
  },
  {
    id: 'ai-assistants-mcp',
    date: '2026-11-28',
    kind: 'new',
    title: { he: 'חיפוש פרויקטים מתוך עוזר הבינה המלאכותית שלכם' },
    body: { he: 'עוזר בינה מלאכותית שתומך בחיבור לשרת MCP יכול עכשיו לחפש פרויקטים פתוחים ב־Freelance Place ולקרוא מדריכים ועובדות על השירות. החיבור לקריאה בלבד, ודורש התחברות לחשבון עם תקופת ניסיון או חברות פעילה. את החיבור אפשר לנתק בעמוד החברות. ההוראות המלאות בעמוד החיבור.' },
    link: '/ai',
  },
  {
    id: 'feature-suggestions',
    date: '2026-11-28',
    kind: 'new',
    title: { he: 'הצעת פיצ׳ר מתוך צ׳אט התמיכה' },
    body: { he: 'יש לכם רעיון לשיפור האתר? בצ׳אט התמיכה יש עכשיו כפתור "הצעת פיצ׳ר". כל הצעה נקראת, והצעות דומות מקבלות עדיפות לפי כמה אנשים ביקשו אותן. אפשר לבקש עדכון במייל כשההצעה עולה לאוויר.' },
  },
  {
    id: 'employee-jobs',
    date: '2026-11-25',
    kind: 'new',
    title: { he: 'משרות שכיר לצד פרויקטים לפרילנס' },
    body: { he: 'מפרסמים יכולים עכשיו לבחור סוג העסקה: פרילנס או שכיר. בפיד אפשר לסנן לפי סוג ההעסקה, ובכל פרויקט מופיעה תווית שמראה במה מדובר.' },
    link: '/projects/new',
  },
  {
    id: 'employee-applications',
    date: '2026-11-25',
    kind: 'improved',
    title: { he: 'מועמדות פשוטה למשרות שכיר' },
    body: { he: 'במשרות שכיר מספיק לכתוב כמה מילים על הניסיון שלכם. אין צורך בהצעת מחיר או בזמן אספקה, והמועמדות נשלחת רק אחרי אישור מפורש שלכם.' },
  },
  {
    id: 'xplace-import',
    date: '2026-11-12',
    kind: 'new',
    title: { he: 'מעבירים את הפרופיל מ־XPlace בכמה לחיצות' },
    body: { he: 'אפשר לייבא את הפרופיל מ־XPlace בלי להקליד הכול מחדש: דרך התוסף של Freelance Place ל־Chrome, או בהדבקת טקסט הפרופיל.' },
    link: '/profile/import',
  },
  {
    id: 'profile-photo',
    date: '2026-11-12',
    kind: 'new',
    title: { he: 'תמונת פרופיל משלכם' },
    body: { he: 'בפרופיל אפשר להעלות תמונה אישית, בגרירה או בבחירת קובץ (PNG, JPG, WebP או AVIF). התמונה מוקטנת אוטומטית, אז גם קובץ גדול יעבוד.' },
    link: '/profile/import',
  },
  {
    id: 'mobile-collapsible-panels',
    date: '2026-11-12',
    kind: 'improved',
    title: { he: 'בטלפון הפאנלים נפתחים ונסגרים' },
    body: { he: 'האזור האישי ורשימת הפרויקטים הפכו לאזורים מתקפלים, כדי שיהיה קל יותר להגיע למה שמחפשים בלי לגלול הרבה.' },
  },
  {
    id: 'support-chat',
    date: '2026-11-10',
    kind: 'new',
    title: { he: 'צ׳אט תמיכה בכל עמוד' },
    body: { he: 'יש שאלה? אפשר לכתוב לנו מכל עמוד באתר, גם בלי להתחבר. התשובה מופיעה בצ׳אט, והשיחה נשמרת בין העמודים באותו דפדפן.' },
  },
];

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written as YYYY-MM-DD (rejects 2026-02-31). */
export function isIsoDate(value: string): boolean {
  const match = ISO_DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

/** An internal path: one leading slash, no scheme, no protocol-relative or backslash forms. */
export function isInternalPath(value: string): boolean {
  return /^\/(?![/\\])[^\s\\]*$/.test(value);
}

/** The entries the viewer may see: every entry except the ones the server reported as hidden (`hiddenChangelogEntryIds`). */
export function visibleEntries(hiddenIds: readonly string[], entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): readonly ChangelogEntry[] {
  return hiddenIds.length === 0 ? entries : entries.filter((entry) => !hiddenIds.includes(entry.id));
}

/** Id of the newest entry, or null for an empty list. The list is ordered newest first. */
export function latestEntryId(entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): string | null {
  return entries[0]?.id ?? null;
}

/** True when the viewer has not yet seen the newest entry. A missing stored value means nothing was seen. */
export function hasUnseenEntries(seenId: string | null | undefined, entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): boolean {
  const latest = latestEntryId(entries);
  return latest !== null && seenId !== latest;
}

/**
 * The newest entry whose feature toast may show now: it has a toast and a served link, today is within
 * [entry.date, toast.until] and the viewer has not dismissed it. `today` is YYYY-MM-DD in the viewer's local time.
 */
export function activeToastEntry(
  entries: readonly ChangelogEntry[],
  today: string,
  dismissed: readonly string[],
  unservedLinks: readonly string[],
): ChangelogEntry | null {
  let best: ChangelogEntry | null = null;
  for (const entry of entries) {
    if (!entry.toast || !entry.link || unservedLinks.includes(entry.link) || dismissed.includes(entry.id)) continue;
    if (today < entry.date || today > entry.toast.until) continue;
    if (!best || entry.date > best.date) best = entry;
  }
  return best;
}

/** Parses the stored dismissed-id list defensively: anything but a JSON array of strings yields an empty list. */
export function parseDismissedToastIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === 'string').slice(-CHANGELOG_TOAST_DISMISSED_CAP);
  } catch { return []; }
}

/** Adds an id (once) to the dismissed list and keeps only the newest CHANGELOG_TOAST_DISMISSED_CAP ids. */
export function withDismissedToastId(dismissed: readonly string[], id: string): string[] {
  return [...dismissed.filter((item) => item !== id), id].slice(-CHANGELOG_TOAST_DISMISSED_CAP);
}

export type ChangelogMonth = { key: string; label: string; entries: ChangelogEntry[] };

const monthFormat = new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const utcNoon = (date: string) => new Date(`${date}T12:00:00Z`);

/** Hebrew month and year for an ISO date, for example "נובמבר 2026". */
export const monthLabel = (date: string): string => monthFormat.format(utcNoon(date));
/** Hebrew long date for an ISO date, for example "25 בנובמבר 2026". */
export const formatEntryDate = (date: string): string => dayFormat.format(utcNoon(date));

/** Groups entries by calendar month, keeping the given order (newest month first when the input is newest first). */
export function groupEntriesByMonth(entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): ChangelogMonth[] {
  const months: ChangelogMonth[] = [];
  for (const entry of entries) {
    const key = entry.date.slice(0, 7);
    const last = months[months.length - 1];
    if (last && last.key === key) last.entries.push(entry);
    else months.push({ key, label: monthLabel(entry.date), entries: [entry] });
  }
  return months;
}

// Single source of truth for the user changelog ("מה חדש"). An entry ships in the same pull request as the feature it
// announces, so the list can never describe something that is not deployed. No runtime I/O: safe on client and server.
// Rules for the copy live in docs/changelog.md. Keep the array ordered newest first.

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
};

export const CHANGELOG_TITLE_MAX = 80;
export const CHANGELOG_BODY_MAX = 400;
/** localStorage key holding the id of the newest entry the viewer has seen. */
export const CHANGELOG_SEEN_KEY = 'fz-changelog-seen';

export const CHANGELOG_KIND_LABELS: Record<ChangelogKind, string> = { new: 'חדש', improved: 'שיפור', fixed: 'תיקון' };

export const CHANGELOG_ENTRIES: readonly ChangelogEntry[] = [
  {
    id: 'deeper-profile-sources',
    date: '2026-12-02',
    kind: 'improved',
    title: { he: 'טיוטת פרופיל עשירה יותר מ־GitHub, LinkedIn ו־Dribbble' },
    body: { he: 'חיבור GitHub מנתח עכשיו את הפעילות הציבורית שלכם: שפות, תחומים, פרויקטים מובילים ותרומות לקוד פתוח, ומשלב אותם בכישורים ובתיאור. מ־LinkedIn אפשר להעלות את קובץ ייצוא הנתונים (ZIP או CSV) כדי לשלב ניסיון, השכלה וכישורים. גם ייבוא Dribbble כולל עכשיו יותר עבודות ופרויקטים.' },
    link: '/profile/import',
  },
  {
    id: 'ai-assistants-mcp',
    date: '2026-11-28',
    kind: 'new',
    title: { he: 'חיפוש פרויקטים מתוך עוזר הבינה המלאכותית שלכם' },
    body: { he: 'עוזר בינה מלאכותית שתומך בחיבור לשרת MCP יכול עכשיו לחפש פרויקטים פתוחים ב־Freelance Place ולקרוא מדריכים ועובדות על השירות. החיבור לקריאה בלבד, בלי הרשמה ובלי מפתח. ההוראות המלאות בעמוד החיבור.' },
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

/** Id of the newest entry, or null for an empty list. The list is ordered newest first. */
export function latestEntryId(entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): string | null {
  return entries[0]?.id ?? null;
}

/** True when the viewer has not yet seen the newest entry. A missing stored value means nothing was seen. */
export function hasUnseenEntries(seenId: string | null | undefined, entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): boolean {
  const latest = latestEntryId(entries);
  return latest !== null && seenId !== latest;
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

// The text of an Instagram post: eligibility, Hebrew caption and first comment. Pure module (no server-only code).
import { categoryForProject } from '../seo/categories.ts';
import { isDiscoverableProject, isListableProject, isSyntheticProject } from '../seo/publication.ts';
import { projectShareUrl } from '../projects/share-link.ts';
import { EMPLOYMENT_LABELS, requiresQuote, type EmploymentType } from '../projects/employment.ts';

export const CAPTION_LIMIT = 2200;
/** One document per project, `instagramPosts/<slug>`: see queue.ts. */
export const INSTAGRAM_COLLECTION = 'instagramPosts';

/** The document ids the public project reader accepts. */
export const isProjectSlug = (slug: unknown): slug is string => typeof slug === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(slug);

/**
 * Only open, public projects of real members: never showcase/sample/AI-agent records. External listings live in
 * their own collection and are never read by this feature.
 */
export const isInstagramEligible = (record: unknown) => !!record && isDiscoverableProject(record as Parameters<typeof isDiscoverableProject>[0]);

/**
 * The one-time backfill of past projects (backfill.ts): open or closed public projects of real members. Never showcase
 * records, never archived or deleted ones, never external listings. Only a queue entry marked `backfill` uses this.
 */
export function isBackfillEligible(record: unknown): boolean {
  if (!record) return false;
  const fields = record as Parameters<typeof isListableProject>[0] & { origin?: unknown; sourceId?: unknown };
  return isListableProject(fields) && !isSyntheticProject(fields) && fields.origin !== 'external' && !fields.sourceId;
}

/** The public project fields a post shows (a subset of the feed card's `Project`). */
export type InstagramProject = {
  slug: string; title: string; category: string; description: string; budget: string; deadline: string;
  employmentType: EmploymentType; skills: readonly string[];
  /** A backfilled project that is closed: the post must not call it new or ask for proposals. */
  closed?: boolean;
};

/**
 * User text as it may appear under the brand's account: no mentions, hashtags, links or e-mail addresses (spam and
 * impersonation), no invisible direction controls, one line, capped.
 */
export function sanitizeText(text: string, max: number): string {
  const clean = text.normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, ' ')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, ' ')
    .replace(/@+/g, ' ')
    // "#tag" loses its mark; "C#" keeps it.
    .replace(/(^|[^\p{L}\p{N}])#+(?=[\p{L}\p{N}_])/gu, '$1')
    .replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  return chars.length <= max ? clean : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

const HASHTAGS = ['#פרילנס', '#פרילנסרים', '#עבודהמהבית'];
const CATEGORY_HASHTAGS: Record<string, string> = {
  'web-development': '#פיתוחאתרים', design: '#עיצובגרפי', 'writing-marketing': '#שיווקדיגיטלי', 'video-animation': '#עריכתוידאו',
};

export function hashtagsFor(project: Pick<InstagramProject, 'category' | 'skills'>): string[] {
  const category = categoryForProject(project);
  const extra = category && CATEGORY_HASHTAGS[category.slug];
  return extra ? [...HASHTAGS, extra] : [...HASHTAGS];
}

export const applyLabel = (type: EmploymentType) => (requiresQuote(type) ? 'הגישו הצעה' : 'הגישו מועמדות');

/** The wording that differs between a post about an open project and one about a closed (backfilled) project. */
export function postCopy({ closed, employmentType }: Pick<InstagramProject, 'closed' | 'employmentType'>) {
  if (closed) return { headline: 'פרויקט שפורסם ב־Freelance Place', badge: 'פרויקט מהקהילה', link: 'לפרטי הפרויקט', button: 'לצפייה בפרויקט', details: 'פרטים נוספים' };
  return {
    headline: 'פרויקט חדש ב־Freelance Place', badge: 'פרויקט חדש', link: applyLabel(employmentType), button: applyLabel(employmentType),
    details: employmentType === 'employee' ? 'פרטים והגשת מועמדות' : 'פרטים והגשת הצעה',
  };
}

export function buildCaption(project: InstagramProject): string {
  const link = projectShareUrl(project.slug);
  const caption = [
    `✦ ${postCopy(project).headline} (${EMPLOYMENT_LABELS[project.employmentType]})`,
    '',
    sanitizeText(project.title, 200),
    '',
    `תחום: ${sanitizeText(project.category, 60)}`,
    `תקציב: ${sanitizeText(project.budget, 100)}`,
    `לוח זמנים: ${sanitizeText(project.deadline, 100)}`,
    '',
    `${postCopy(project).link} כאן:`,
    link,
    '',
    hashtagsFor(project).join(' '),
  ].join('\n');
  // Every user field is capped above, so this never cuts the link; it only guards the platform limit.
  return Array.from(caption).slice(0, CAPTION_LIMIT).join('');
}

export const buildFirstComment = (project: InstagramProject) => `${postCopy(project).link}: ${projectShareUrl(project.slug)}`;

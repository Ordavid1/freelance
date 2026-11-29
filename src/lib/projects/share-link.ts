// Share links of feed cards (pure, client-safe). A shared project opens on the home page, with its card expanded and in view:
// there is no separate project page in the product UI. The query key is the contract between the link and the home page.
import { absoluteUrl } from '../seo/site.ts';

export const PROJECT_LINK_PARAM = 'project';

export function projectShareUrl(slug: string): string {
  return absoluteUrl(`/?${PROJECT_LINK_PARAM}=${encodeURIComponent(slug)}`);
}

/** The slug a home-page URL asks to open, or null. */
export function sharedProjectSlug(search: string): string | null {
  const value = new URLSearchParams(search).get(PROJECT_LINK_PARAM)?.trim();
  return value ? value.slice(0, 200) : null;
}

/** DOM id of a feed card, so a shared link can scroll it into view. */
export const projectCardId = (slug: string) => `project-${slug}`;

export const SHARE_COPY = {
  label: 'שיתוף הפרויקט',
  copied: 'הקישור הועתק',
  failed: 'לא הצלחנו להעתיק. אפשר להעתיק מכאן:',
} as const;

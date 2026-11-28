import 'server-only';
import { linkServed } from '@/lib/seo/served';
import { CHANGELOG_ENTRIES } from './entries';

/**
 * The distinct changelog links whose page is not served right now (a page behind a runtime switch that is off answers 404).
 * The panel hides those links and keeps the entries, so the unseen dot, which compares ids, is unaffected.
 */
export async function unservedChangelogLinks(): Promise<string[]> {
  const links = [...new Set(CHANGELOG_ENTRIES.flatMap((entry) => (entry.link ? [entry.link] : [])))];
  const served = await Promise.all(links.map(linkServed));
  return links.filter((_, index) => !served[index]);
}

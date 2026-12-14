import 'server-only';
import { featureEnabled } from '@/lib/security/runtime-switch';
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

/** Ids of the entries whose `requiresFeature` switch is off right now. They are left out of the panel, the unseen dot and the toast. */
export async function hiddenChangelogEntryIds(): Promise<string[]> {
  const gated = CHANGELOG_ENTRIES.filter((entry) => entry.requiresFeature);
  const features = [...new Set(gated.map((entry) => entry.requiresFeature!))];
  const states = new Map(await Promise.all(features.map(async (feature) => [feature, await featureEnabled(feature)] as const)));
  return gated.filter((entry) => !states.get(entry.requiresFeature!)).map((entry) => entry.id);
}

import 'server-only';
import { featureEnabled, type RuntimeFeature } from '@/lib/security/runtime-switch';
import { pageByPath, requiredFeatures, requirePage } from './registry';

/**
 * The runtime features that are on right now, for every feature a registry page requires (`SeoPage.requiresFeature`).
 * Pass it to `indexablePages(...)`, `footerGroups(...)`, `llmsTxt(...)` and `llmsFullTxt(...)`: a page behind a switch that is off
 * is then left out of every list, exactly as its route answers 404. The features are read from the registry, not listed here.
 */
export async function servedFeatures(): Promise<ReadonlySet<RuntimeFeature>> {
  const features = requiredFeatures();
  const states = await Promise.all(features.map((feature) => featureEnabled(feature)));
  return new Set(features.filter((_, index) => states[index]));
}

/** A page is served unless it requires a feature whose runtime switch is off. */
function servedWith(requiresFeature: RuntimeFeature | undefined): Promise<boolean> | boolean {
  return requiresFeature === undefined || featureEnabled(requiresFeature);
}

/**
 * Whether a registered page is served right now: always, unless the page requires a feature (`SeoPage.requiresFeature`), then only while that
 * runtime switch is on, exactly as its route answers 404 otherwise. Links to such a page follow this, never a hard-coded feature name.
 * Throws for a path the registry does not know, so a link cannot outlive its page. For a link that may point outside the registry, use `linkServed`.
 */
export async function pageServed(path: string): Promise<boolean> {
  return servedWith(requirePage(path).requiresFeature);
}

/**
 * Whether an internal link (a path, optionally with `?query` and `#hash`) leads to a page that is served right now. Same rule as `pageServed`,
 * but lenient: a path the registry does not know (workspace pages such as `/projects/new`) has no switch and counts as served.
 */
export async function linkServed(href: string): Promise<boolean> {
  const pathname = href.split(/[?#]/, 1)[0];
  return servedWith(pageByPath(pathname)?.requiresFeature);
}

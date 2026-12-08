import 'server-only';
import { unstable_cache } from 'next/cache';
import { firestore } from '@/lib/db/firestore';
import { ADAPTERS } from '@/lib/external/registry';
import { adapterIsServable, isVisible, linkIsAllowed, sourceIsLive, toExternalProject } from '@/lib/external/public';
import { EXTERNAL_PROJECTS_TAG, getSource, loadListings } from '@/lib/external/store';
import type { ExternalProject } from '@/lib/external/types';
import { featureEnabled } from '@/lib/security/runtime-switch';

// The one reader of external listings for pages (slice 3). Cached for two minutes under the tag
// `external-projects`: Cloud Run instances do not share the cache, so a takedown reaches every instance within
// that time, and the run and the report route also revalidate the tag on their own instance.
export const EXTERNAL_PROJECTS_REVALIDATE_SECONDS = 120;
export const EXTERNAL_PROJECTS_LIMIT = 120;

export type ExternalProjectsResult = {
  enabled: boolean;
  items: ExternalProject[];
  sources: { id: string; name: string; url: string }[];
};

async function readExternalProjects(): Promise<ExternalProjectsResult> {
  const db = firestore();
  const now = Date.now();
  const items: ExternalProject[] = [];
  const sources: ExternalProjectsResult['sources'] = [];
  for (const adapter of ADAPTERS) {
    // The licence and the host policy are checked again here, inside the cached function, so a stale or blocked
    // adapter disappears within one cache period without waiting for a run.
    if (!adapterIsServable(adapter, now)) continue;
    const source = await getSource(db, adapter.id);
    if (!source || !sourceIsLive(source, adapter.licence, now)) continue;
    // The attribution is the source's own, as its latest response gave it; without it nothing is shown.
    const attribution = source.attribution;
    if (!attribution || !attribution.name || !attribution.url) continue;
    sources.push({ id: adapter.id, name: attribution.name, url: attribution.url });
    for (const { listing } of await loadListings(db, adapter.id)) {
      if (!isVisible(listing, now)) continue;
      if (!linkIsAllowed(listing, adapter)) continue;
      const project = toExternalProject(listing, attribution);
      if (project) items.push(project);
    }
  }
  items.sort((a, b) => b.postedAt - a.postedAt);
  return { enabled: true, items: items.slice(0, EXTERNAL_PROJECTS_LIMIT), sources };
}

const cachedExternalProjects = unstable_cache(readExternalProjects, ['external-projects'], {
  revalidate: EXTERNAL_PROJECTS_REVALIDATE_SECONDS,
  tags: [EXTERNAL_PROJECTS_TAG],
});

/**
 * Active, unexpired external listings of every live source, newest first, at most 120. Empty while the
 * `externalListings` switch is off (checked outside the cache, so turning it off is not delayed by it).
 */
export async function listExternalProjects(): Promise<ExternalProjectsResult> {
  if (!(await featureEnabled('externalListings'))) return { enabled: false, items: [], sources: [] };
  return cachedExternalProjects();
}

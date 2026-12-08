import 'server-only';
import { randomUUID } from 'node:crypto';
import { revalidateTag } from 'next/cache';
import { firestore } from '@/lib/db/firestore';
import { acquireHostSlot } from '@/lib/imports/host-throttle';
import { logFailure } from '@/lib/observability/failure-log';
import { SITE_URL } from '@/lib/seo/site';
import { EXTERNAL_CLASSIFY_PROMPT_VERSION } from './classify.ts';
import { externalFetchJson, externalUserAgent } from './fetch.ts';
import { ADAPTERS } from './registry.ts';
import type { RunDeps } from './run.ts';
import { EXTERNAL_PROJECTS_TAG } from './store.ts';
import { makeClassifier } from './server.ts';

const SPACING_MS = 2_000;

/** The real effects of one run: Firestore, the hardened fetch with a per-host slot shared by every instance, the guarded classifier. */
export async function makeRunDeps(): Promise<RunDeps> {
  const userAgent = externalUserAgent(SITE_URL);
  // Each adapter's own allow-list; externalFetchJson narrows it again by hostPolicy.
  const adapterHosts = [...new Set(ADAPTERS.flatMap((adapter) => adapter.hosts))];
  return {
    db: firestore(),
    fetchJson: (url) => externalFetchJson(url, { adapterHosts, userAgent, acquireSlot: (host) => acquireHostSlot(host, { spacingMs: SPACING_MS }) }),
    classify: makeClassifier(),
    now: () => Date.now(),
    owner: randomUUID(),
    log: ({ severity, event, ...fields }) => {
      const safe = Object.fromEntries(Object.entries(fields).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v) || v === null)) as Record<string, string | number | boolean | null>;
      if (severity === 'INFO') console.info(JSON.stringify({ severity, event, ...safe }));
      else logFailure(event, safe, severity);
    },
    // `expire: 0`: a withdrawn or expired listing must leave the next read, not after a stale window.
    revalidate: () => revalidateTag(EXTERNAL_PROJECTS_TAG, { expire: 0 }),
    promptVersion: EXTERNAL_CLASSIFY_PROMPT_VERSION,
  };
}

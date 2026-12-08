import 'server-only';
import { SITE_URL } from '@/lib/seo/site';
import { acquireHostSlot } from './host-throttle';
import { safeFetchCore } from './safe-fetch-core.ts';
import { XPLACE_HOSTS } from './xplace/urls';

export type SafeFetchDeps = {
  fetch?: typeof fetch;
  acquireSlot?: (host: string) => Promise<void>;
};

/**
 * Fetches one public XPlace HTML page. https only, allow-listed hosts, manual redirects
 * (re-validated every hop), a byte cap, a timeout and one throttle slot per network request.
 */
export function safeFetchHtml(fetchUrl: string, deps: SafeFetchDeps = {}): Promise<string> {
  return safeFetchCore(fetchUrl, {
    allowedHosts: XPLACE_HOSTS,
    accept: 'text/html',
    acceptedContentTypes: ['text/html'],
    userAgent: `FreelancePlaceImporter/1.0 (+${SITE_URL})`,
    acceptLanguage: 'he,en;q=0.8',
    logEvent: 'xplace_fetch',
  }, { fetch: deps.fetch, acquireSlot: deps.acquireSlot ?? acquireHostSlot });
}

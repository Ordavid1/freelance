// Hardened fetch for external listing sources (plan 6.2). Wraps the shared safe-fetch core so that
// every host the deny-list does not call 'allowed' is refused, whatever an adapter declares.
import { safeFetchCore, safeFetchJsonCore } from '../imports/safe-fetch-core.ts';
import { hostPolicy } from './policy.ts';

export type ExternalFetchOptions = {
  /** The adapter's own https allow-list; narrowed by hostPolicy, never widened. */
  adapterHosts: readonly string[];
  userAgent: string;
  acquireSlot: (host: string) => Promise<void>;
  fetch?: typeof fetch;
};

const MAX_REDIRECTS = 2;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 12_000;

/** Honest, identifiable agent; callers pass SITE_URL so no address is hard-coded here. */
export function externalUserAgent(siteUrl: string): string {
  return `FreelancePlaceListings/1.0 (+${siteUrl})`;
}

function checkedHosts(adapterHosts: readonly string[]): string[] {
  const refused = adapterHosts.filter((h) => hostPolicy(h) !== 'allowed');
  // A listed blocked host is a configuration bug: fail loudly instead of quietly fetching the rest.
  if (refused.length > 0) throw new Error(`external fetch: host not allowed by policy: ${refused.join(', ')}`);
  return adapterHosts.filter((h) => hostPolicy(h) === 'allowed');
}

function common(options: ExternalFetchOptions) {
  return {
    allowedHosts: checkedHosts(options.adapterHosts),
    userAgent: options.userAgent,
    maxRedirects: MAX_REDIRECTS,
    maxBodyBytes: MAX_BODY_BYTES,
    timeoutMs: TIMEOUT_MS,
    // Applied on every hop, so a redirect into a blocked or approval-required host is refused too.
    extraHostCheck: (host: string) => hostPolicy(host) === 'allowed',
    logEvent: 'external_fetch',
  };
}

export async function externalFetchJson(url: string, options: ExternalFetchOptions): Promise<unknown> {
  return safeFetchJsonCore(url, common(options), { fetch: options.fetch, acquireSlot: options.acquireSlot });
}

export async function externalFetchText(url: string, options: ExternalFetchOptions & { accept?: string; acceptedContentTypes?: readonly string[] }): Promise<string> {
  return safeFetchCore(
    url,
    {
      ...common(options),
      accept: options.accept ?? 'text/plain, text/html, application/xml, text/xml',
      acceptedContentTypes: options.acceptedContentTypes ?? ['text/', 'application/xml', 'application/xhtml'],
    },
    { fetch: options.fetch, acquireSlot: options.acquireSlot },
  );
}

export type LocalSpacerDeps = {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/** In-memory per-host spacing for scripts that must not touch Firestore. */
export function createLocalHostSpacer(spacingMs: number, deps: LocalSpacerDeps = {}): (host: string) => Promise<void> {
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const nextFree = new Map<string, number>();
  return async (host: string) => {
    const key = host.toLowerCase();
    const t = now();
    const start = Math.max(t, nextFree.get(key) ?? t);
    // Reserve synchronously so concurrent callers queue behind each other.
    nextFree.set(key, start + spacingMs);
    if (start > t) await sleep(start - t);
  };
}

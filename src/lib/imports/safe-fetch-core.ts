// Shared hardened fetch used by the XPlace importer and the external-listings feeds.
// No `server-only`, no `@/` alias, no Firestore: scripts run it under plain Node, and the
// caller supplies the throttle (`acquireSlot`) so this file stays free of server state.
import { createHash } from 'node:crypto';
import { ImportError } from './errors.ts';

const DEFAULT_MAX_REDIRECTS = 2;
const DEFAULT_MAX_BODY_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 12_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type SafeFetchCoreOptions = {
  allowedHosts: readonly string[];
  accept: string;
  /** Lower-case substrings; one must appear in the response content-type. */
  acceptedContentTypes: readonly string[];
  userAgent: string;
  acceptLanguage?: string;
  maxRedirects?: number;
  maxBodyBytes?: number;
  timeoutMs?: number;
  /** Extra veto applied to every hop, the initial URL included. Return false to refuse. */
  extraHostCheck?: (host: string) => boolean;
  logEvent?: string;
};

export type SafeFetchCoreDeps = {
  fetch?: typeof fetch;
  acquireSlot: (host: string) => Promise<void>;
};

async function discard(response: Response) {
  try { await response.body?.cancel(); } catch { /* connection is dropped either way */ }
}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await discard(response);
    throw new ImportError('UPSTREAM_UNAVAILABLE');
  }
  if (!response.body) throw new ImportError('UPSTREAM_UNAVAILABLE');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* ignore */ }
      throw new ImportError('UPSTREAM_UNAVAILABLE');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Fetches one public page or document and returns its body text. https only, allow-listed
 * hosts, manual redirects (re-validated every hop), a byte cap, a timeout and one throttle
 * slot per network request.
 */
export async function safeFetchCore(url: string, options: SafeFetchCoreOptions, deps: SafeFetchCoreDeps): Promise<string> {
  const doFetch = deps.fetch ?? fetch;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const accepted = options.acceptedContentTypes.map((type) => type.toLowerCase());

  function allowedUrl(value: string, base?: string): URL {
    let parsed: URL;
    try { parsed = new URL(value, base); } catch { throw new ImportError('UPSTREAM_UNAVAILABLE'); }
    if (
      parsed.protocol !== 'https:' || !options.allowedHosts.includes(parsed.hostname)
      || parsed.port || parsed.username || parsed.password
      || (options.extraHostCheck && !options.extraHostCheck(parsed.hostname))
    ) {
      throw new ImportError('UPSTREAM_UNAVAILABLE');
    }
    return parsed;
  }

  const headers: Record<string, string> = { 'User-Agent': options.userAgent, Accept: options.accept };
  if (options.acceptLanguage) headers['Accept-Language'] = options.acceptLanguage;

  const startedAt = Date.now();
  let status: number | string = 'error';
  let requests = 0;
  try {
    let current = allowedUrl(url);
    for (let redirects = 0; ; redirects += 1) {
      await deps.acquireSlot(current.hostname);
      requests += 1;
      let response: Response;
      try {
        response = await doFetch(current.href, {
          method: 'GET',
          redirect: 'manual',
          cache: 'no-store',
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new ImportError('UPSTREAM_UNAVAILABLE');
      }
      status = response.status;

      if (REDIRECT_STATUSES.has(response.status)) {
        await discard(response);
        const location = response.headers.get('location');
        if (!location || redirects >= maxRedirects) throw new ImportError('UPSTREAM_UNAVAILABLE');
        current = allowedUrl(location, current.href);
        continue;
      }
      if (response.status === 404 || response.status === 410) { await discard(response); throw new ImportError('NOT_FOUND', undefined, response.status); }
      if (response.status !== 200) { await discard(response); throw new ImportError('UPSTREAM_UNAVAILABLE', undefined, response.status); }
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (!accepted.some((type) => contentType.includes(type))) {
        await discard(response);
        throw new ImportError('UPSTREAM_UNAVAILABLE');
      }
      try {
        return await readCapped(response, maxBodyBytes);
      } catch (error) {
        if (error instanceof ImportError) throw error;
        throw new ImportError('UPSTREAM_UNAVAILABLE');
      }
    }
  } finally {
    // Never the raw URL: it can carry a user's own page address or a feed query.
    console.info(JSON.stringify({
      severity: 'INFO', event: options.logEvent ?? 'safe_fetch',
      urlSha256: createHash('sha256').update(url).digest('hex'),
      status, requests, durationMs: Date.now() - startedAt,
    }));
  }
}

/** Same hardened fetch for a JSON document; a body that does not parse is an upstream fault. */
export async function safeFetchJsonCore(url: string, options: Omit<SafeFetchCoreOptions, 'accept' | 'acceptedContentTypes'>, deps: SafeFetchCoreDeps): Promise<unknown> {
  const body = await safeFetchCore(url, { ...options, accept: 'application/json', acceptedContentTypes: ['application/json'] }, deps);
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new ImportError('UPSTREAM_UNAVAILABLE');
  }
}

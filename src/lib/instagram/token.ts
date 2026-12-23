import 'server-only';
import { createHash } from 'node:crypto';
import { firestore } from '@/lib/db/firestore';
import { logFailure } from '@/lib/observability/failure-log';
import { INSTAGRAM_GRAPH_ORIGIN } from './client';

// The Instagram Login long-lived token lasts 60 days. INSTAGRAM_ACCESS_TOKEN only seeds it: the current token lives in
// `instagramSecrets/token` (server-only: firestore.rules deny every client) and is refreshed here. It is never logged,
// and no refresh URL is (the endpoint takes the token in the query string).
const COLLECTION = 'instagramSecrets';
const DAY = 24 * 60 * 60_000;
// A seed's real age is unknown, so it is refreshed early: Instagram accepts a token that is at least 24 hours old.
const SEED_REFRESH_AFTER_MS = DAY;
const REFRESH_AFTER_MS = 30 * DAY;
const URGENT_AFTER_MS = 50 * DAY;
const RETRY_AFTER_MS = 60 * 60_000;

type Stored = { accessToken: string; seedHash: string; issuedAt: number; refreshed: boolean; attemptedAt?: number };

/**
 * The token to publish with, refreshed first when due. Called on every scheduler run, so the token stays alive while
 * nothing is being posted. A failed refresh keeps the current token and is retried an hour later.
 * A changed environment value (a newly issued token) replaces whatever is stored.
 */
export async function currentAccessToken(seed: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<string> {
  const ref = firestore().collection(COLLECTION).doc('token');
  const seedHash = createHash('sha256').update(seed).digest('hex');
  let stored = (await ref.get()).data() as Stored | undefined;
  if (!stored?.accessToken || stored.seedHash !== seedHash) {
    stored = { accessToken: seed, seedHash, issuedAt: now, refreshed: false };
    await ref.set(stored);
    return seed;
  }
  const age = now - stored.issuedAt;
  if (age < (stored.refreshed ? REFRESH_AFTER_MS : SEED_REFRESH_AFTER_MS) || now - (stored.attemptedAt ?? 0) < RETRY_AFTER_MS) return stored.accessToken;
  await ref.update({ attemptedAt: now });
  let status = 0;
  try {
    const url = new URL(`${INSTAGRAM_GRAPH_ORIGIN}/refresh_access_token`);
    url.searchParams.set('grant_type', 'ig_refresh_token');
    url.searchParams.set('access_token', stored.accessToken);
    const response = await fetcher(url.toString(), { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    status = response.status;
    const body = await response.json() as { access_token?: unknown };
    if (!response.ok || typeof body.access_token !== 'string' || !body.access_token) throw new Error('refresh rejected');
    await ref.set({ accessToken: body.access_token, seedHash, issuedAt: now, refreshed: true } satisfies Stored);
    return body.access_token;
  } catch {
    // No error text: it could carry the URL, and so the token.
    logFailure('instagram_token_refresh_failed', { status, ageDays: Math.floor(age / DAY) }, age >= URGENT_AFTER_MS ? 'ERROR' : 'WARNING');
    return stored.accessToken;
  }
}

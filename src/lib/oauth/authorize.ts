import 'server-only';
import { Timestamp } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';
import { getClient, type OAuthClient } from '@/lib/oauth/clients';
import { CODE_TTL_MS, COLLECTIONS, REQUEST_TTL_MS, endpoints, issuer, mcpResource } from '@/lib/oauth/config';
import { REQUEST_ID_SHAPE, isCodeChallenge, randomId, randomToken, sha256Hex } from '@/lib/oauth/crypto';

// The authorization endpoint (OAuth 2.1 authorization code flow with mandatory PKCE S256).
//
// GET /oauth/authorize validates everything about the request, stores it as a short-lived pending request and sends the browser to
// the consent page, which requires the site session (the existing Google sign-in). The user's decision turns the pending request
// into a single-use authorization code. The redirect URI must equal one registered by the client, character for character.

const STATE_LIMIT = 1024;
const SINGLE = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'] as const;

export type AuthorizeOutcome =
  /** Valid: continue on the consent page. */
  | { kind: 'consent'; requestId: string }
  /** The client or the redirect URI cannot be trusted, so the error is shown here and never redirected (RFC 6749 section 4.1.2.1). */
  | { kind: 'reject'; error: string; description: string }
  /** The redirect URI is the client's own; the error goes back to it. */
  | { kind: 'redirect'; location: string };

/** `uri` with the response parameters added; `iss` identifies this server (RFC 9207), `state` is echoed as received. */
export function responseLocation(uri: string, params: Record<string, string | undefined>): string {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
  url.searchParams.set('iss', issuer());
  return url.toString();
}

const sameResource = (value: string) => { try { return new URL(value).href === new URL(mcpResource()).href; } catch { return false; } };

export async function startAuthorization(query: URLSearchParams): Promise<AuthorizeOutcome> {
  for (const name of SINGLE) if (query.getAll(name).length > 1) return { kind: 'reject', error: 'invalid_request', description: `${name} must not be repeated.` };
  const get = (name: (typeof SINGLE)[number]) => query.get(name) ?? undefined;

  const clientId = get('client_id');
  const redirectUri = get('redirect_uri');
  if (!clientId || !redirectUri) return { kind: 'reject', error: 'invalid_request', description: 'client_id and redirect_uri are required.' };
  const client = await getClient(clientId);
  if (!client || client.disabled) return { kind: 'reject', error: 'invalid_client', description: 'Unknown client.' };
  if (!client.redirectUris.includes(redirectUri)) return { kind: 'reject', error: 'invalid_request', description: 'redirect_uri does not match a registered URI.' };

  const state = get('state');
  const fail = (error: string, description: string): AuthorizeOutcome => ({ kind: 'redirect', location: responseLocation(redirectUri, { error, error_description: description, state }) });
  if (state !== undefined && state.length > STATE_LIMIT) return { kind: 'reject', error: 'invalid_request', description: 'state is too long.' };
  if (get('response_type') !== 'code') return fail('unsupported_response_type', 'Only response_type=code is supported.');
  const challenge = get('code_challenge');
  if (!isCodeChallenge(challenge)) return fail('invalid_request', 'A PKCE code_challenge is required.');
  if (get('code_challenge_method') !== 'S256') return fail('invalid_request', 'code_challenge_method must be S256.');
  const resource = get('resource');
  if (resource !== undefined && !sameResource(resource)) return fail('invalid_target', `resource must be ${mcpResource()}.`);

  const requestId = randomId();
  const now = Date.now();
  await firestore().collection(COLLECTIONS.requests).doc(requestId).create({
    clientId: client.id, redirectUri, codeChallenge: challenge, ...(state === undefined ? {} : { state }), resource: mcpResource(),
    createdAtMs: now, expiresAtMs: now + REQUEST_TTL_MS, expiresAt: Timestamp.fromMillis(now + REQUEST_TTL_MS),
  });
  return { kind: 'consent', requestId };
}

export const consentPath = (requestId: string) => `${endpoints().consent}?request=${requestId}`;

type Pending = { clientId: string; redirectUri: string; codeChallenge: string; state?: string; resource: string; expiresAtMs: number };
const usable = (data: Record<string, unknown> | undefined, now: number): Pending | null =>
  data && typeof data.clientId === 'string' && typeof data.redirectUri === 'string' && typeof data.codeChallenge === 'string' && typeof data.expiresAtMs === 'number' && data.expiresAtMs > now
    ? data as unknown as Pending : null;

/** The pending request and its client for the consent page; null when it is unknown, expired or its client has been switched off. */
export async function loadPendingRequest(requestId: string): Promise<{ request: Pending; client: OAuthClient } | null> {
  if (!REQUEST_ID_SHAPE.test(requestId)) return null;
  const snapshot = await firestore().collection(COLLECTIONS.requests).doc(requestId).get();
  const request = snapshot.exists ? usable(snapshot.data(), Date.now()) : null;
  if (!request) return null;
  const client = await getClient(request.clientId);
  return client && !client.disabled && client.redirectUris.includes(request.redirectUri) ? { request, client } : null;
}

export type Decision = { ok: true; redirectTo: string } | { ok: false; reason: 'expired' };

/** Consumes the pending request (it can be decided once) and answers with where to send the browser: a code, or access_denied. */
export async function decideAuthorization(input: { uid: string; requestId: string; approve: boolean }): Promise<Decision> {
  const loaded = await loadPendingRequest(input.requestId);
  if (!loaded) return { ok: false, reason: 'expired' };
  const db = firestore();
  const requestRef = db.collection(COLLECTIONS.requests).doc(input.requestId);
  const code = randomToken();
  const now = Date.now();
  const taken = await db.runTransaction(async tx => {
    const current = await tx.get(requestRef);
    if (!current.exists || !usable(current.data(), now)) return false;
    tx.delete(requestRef);
    if (input.approve) {
      tx.create(db.collection(COLLECTIONS.codes).doc(sha256Hex(code)), {
        uid: input.uid, clientId: loaded.client.id, redirectUri: loaded.request.redirectUri, codeChallenge: loaded.request.codeChallenge, resource: loaded.request.resource,
        createdAtMs: now, expiresAtMs: now + CODE_TTL_MS, expiresAt: Timestamp.fromMillis(now + CODE_TTL_MS), usedAtMs: null, grantId: null,
      });
    }
    return true;
  });
  if (!taken) return { ok: false, reason: 'expired' };
  const { redirectUri, state } = loaded.request;
  return { ok: true, redirectTo: responseLocation(redirectUri, input.approve ? { code, state } : { error: 'access_denied', error_description: 'The user declined.', state }) };
}

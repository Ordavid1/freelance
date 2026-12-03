import 'server-only';
import { InvalidClientError, InvalidGrantError, InvalidRequestError, InvalidTargetError, type OAuthError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { Timestamp } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';
import { getClient, redirectLabel } from '@/lib/oauth/clients';
import { ACCESS_TOKEN_TTL_MS, COLLECTIONS, MCP_SCOPE, REFRESH_TOKEN_TTL_MS, mcpResource } from '@/lib/oauth/config';
import { TOKEN_SHAPE, pkceMatches, randomId, randomToken, sha256Hex } from '@/lib/oauth/crypto';

// Grants, codes and tokens of the MCP authorization server. A GRANT is one user's approval of one client (what the connected-apps list
// shows and what the user revokes). Codes, access tokens and refresh tokens are documents keyed by the SHA-256 of the secret, so the
// secret itself is never stored. Everything but the grant's own state is looked up through it:
//
//   oauthCodes/<hash>          single use, 5 minutes; presenting a used code again revokes the grant it created
//   oauthAccessTokens/<hash>   1 hour, bound to the /mcp resource
//   oauthRefreshTokens/<hash>  30 days, rotated on every use; presenting a used refresh token again revokes the grant (RFC 9700)
//   oauthGrants/<id>           revokedAtMs set by the user (connected apps) or by a replay

export type TokenResponse = { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string };
export type TokenResult = { ok: true; tokens: TokenResponse } | { ok: false; error: OAuthError };

const isRevoked = (value: unknown) => typeof value === 'number';
const fail = (error: OAuthError): TokenResult => ({ ok: false, error });
const invalidGrant = (why = 'The authorization grant is invalid, expired or already used.') => fail(new InvalidGrantError(why));
const sameResource = (value: string | undefined) => value === undefined || (() => { try { return new URL(value).href === new URL(mcpResource()).href; } catch { return false; } })();

type Tx = Parameters<Parameters<ReturnType<typeof firestore>['runTransaction']>[0]>[0];

// Writes a fresh access and refresh token for a grant inside the caller's transaction and returns what the client receives.
function issueTokens(tx: Tx, grant: { id: string; uid: string; clientId: string }, now: number): TokenResponse {
  const db = firestore();
  const accessToken = randomToken();
  const refreshToken = randomToken();
  const accessExpires = now + ACCESS_TOKEN_TTL_MS;
  const refreshExpires = now + REFRESH_TOKEN_TTL_MS;
  tx.create(db.collection(COLLECTIONS.accessTokens).doc(sha256Hex(accessToken)), {
    grantId: grant.id, uid: grant.uid, clientId: grant.clientId, resource: mcpResource(), createdAtMs: now, expiresAtMs: accessExpires, expiresAt: Timestamp.fromMillis(accessExpires),
  });
  tx.create(db.collection(COLLECTIONS.refreshTokens).doc(sha256Hex(refreshToken)), {
    grantId: grant.id, uid: grant.uid, clientId: grant.clientId, createdAtMs: now, expiresAtMs: refreshExpires, expiresAt: Timestamp.fromMillis(refreshExpires), usedAtMs: null,
  });
  return { access_token: accessToken, token_type: 'Bearer', expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000), refresh_token: refreshToken, scope: MCP_SCOPE };
}

const revokeInTx = (tx: Tx, grantId: string, now: number) => tx.set(firestore().collection(COLLECTIONS.grants).doc(grantId), { revokedAtMs: now }, { merge: true });

async function usableClient(clientId: string): Promise<{ ok: true; name: string; redirectUris: string[] } | { ok: false; error: OAuthError }> {
  const client = await getClient(clientId);
  if (!client || client.disabled) return { ok: false, error: new InvalidClientError('Unknown or disabled client.') };
  return { ok: true, name: client.name, redirectUris: client.redirectUris };
}

export async function exchangeCode(input: { code: unknown; clientId: unknown; redirectUri: unknown; verifier: unknown; resource?: string }): Promise<TokenResult> {
  const { code, clientId, redirectUri, verifier } = input;
  if (typeof code !== 'string' || typeof clientId !== 'string' || typeof redirectUri !== 'string' || typeof verifier !== 'string') return fail(new InvalidRequestError('code, client_id, redirect_uri and code_verifier are required.'));
  if (!sameResource(input.resource)) return fail(new InvalidTargetError(`resource must be ${mcpResource()}.`));
  const client = await usableClient(clientId);
  if (!client.ok) return fail(client.error);
  if (!TOKEN_SHAPE.test(code)) return invalidGrant();

  const db = firestore();
  const codeRef = db.collection(COLLECTIONS.codes).doc(sha256Hex(code));
  const now = Date.now();
  return db.runTransaction(async (tx): Promise<TokenResult> => {
    const snapshot = await tx.get(codeRef);
    if (!snapshot.exists) return invalidGrant();
    const saved = snapshot.data() as { uid: string; clientId: string; redirectUri: string; codeChallenge: string; resource: string; expiresAtMs: number; usedAtMs: number | null; grantId: string | null };
    // A code is good once. Presenting it again means it leaked: the grant it created is revoked with it.
    if (saved.usedAtMs !== null) {
      if (saved.grantId) revokeInTx(tx, saved.grantId, now);
      return invalidGrant();
    }
    const valid = saved.expiresAtMs > now && saved.clientId === clientId && saved.redirectUri === redirectUri && saved.resource === mcpResource() && pkceMatches(verifier, saved.codeChallenge);
    if (!valid) {
      tx.update(codeRef, { usedAtMs: now });
      return invalidGrant();
    }
    const grantId = randomId();
    tx.set(db.collection(COLLECTIONS.grants).doc(grantId), {
      uid: saved.uid, clientId, appName: client.name || redirectLabel(redirectUri), scope: MCP_SCOPE, resource: saved.resource, createdAtMs: now, lastUsedAtMs: now, revokedAtMs: null,
    });
    tx.update(codeRef, { usedAtMs: now, grantId });
    return { ok: true, tokens: issueTokens(tx, { id: grantId, uid: saved.uid, clientId }, now) };
  });
}

export async function exchangeRefreshToken(input: { refreshToken: unknown; clientId: unknown; resource?: string }): Promise<TokenResult> {
  const { refreshToken, clientId } = input;
  if (typeof refreshToken !== 'string' || typeof clientId !== 'string') return fail(new InvalidRequestError('refresh_token and client_id are required.'));
  if (!sameResource(input.resource)) return fail(new InvalidTargetError(`resource must be ${mcpResource()}.`));
  const client = await usableClient(clientId);
  if (!client.ok) return fail(client.error);
  if (!TOKEN_SHAPE.test(refreshToken)) return invalidGrant();

  const db = firestore();
  const refreshRef = db.collection(COLLECTIONS.refreshTokens).doc(sha256Hex(refreshToken));
  const now = Date.now();
  return db.runTransaction(async (tx): Promise<TokenResult> => {
    const snapshot = await tx.get(refreshRef);
    if (!snapshot.exists) return invalidGrant();
    const saved = snapshot.data() as { grantId: string; uid: string; clientId: string; expiresAtMs: number; usedAtMs: number | null };
    if (saved.clientId !== clientId) return invalidGrant();
    const grantRef = db.collection(COLLECTIONS.grants).doc(saved.grantId);
    const grant = await tx.get(grantRef);
    if (!grant.exists || isRevoked(grant.get('revokedAtMs')) || saved.expiresAtMs <= now) return invalidGrant();
    // Rotation: each refresh token works once. A second use is a stolen copy (or a client that lost the new one), so the grant ends.
    if (saved.usedAtMs !== null) {
      revokeInTx(tx, saved.grantId, now);
      return invalidGrant();
    }
    tx.update(refreshRef, { usedAtMs: now });
    tx.update(grantRef, { lastUsedAtMs: now });
    return { ok: true, tokens: issueTokens(tx, { id: saved.grantId, uid: saved.uid, clientId }, now) };
  });
}

export type AccessIdentity = { uid: string; clientId: string };

/** The signed-in user behind a bearer token, or null: unknown, expired, for another resource, grant revoked or client switched off. */
export async function verifyAccessToken(token: string): Promise<AccessIdentity | null> {
  if (!TOKEN_SHAPE.test(token)) return null;
  const db = firestore();
  const snapshot = await db.collection(COLLECTIONS.accessTokens).doc(sha256Hex(token)).get();
  if (!snapshot.exists) return null;
  const saved = snapshot.data() as { grantId: string; uid: string; clientId: string; resource: string; expiresAtMs: number };
  if (saved.expiresAtMs <= Date.now() || saved.resource !== mcpResource()) return null;
  const [grant, client] = await db.getAll(db.collection(COLLECTIONS.grants).doc(saved.grantId), db.collection(COLLECTIONS.clients).doc(saved.clientId));
  if (!grant.exists || isRevoked(grant.get('revokedAtMs')) || grant.get('uid') !== saved.uid) return null;
  if (!client.exists || client.get('disabled') === true) return null;
  return { uid: saved.uid, clientId: saved.clientId };
}

export type ConnectedApp = { id: string; name: string; connectedAt: number; lastUsedAt: number };

export async function listGrants(uid: string): Promise<ConnectedApp[]> {
  const result = await firestore().collection(COLLECTIONS.grants).where('uid', '==', uid).get();
  return result.docs
    .filter(doc => !isRevoked(doc.get('revokedAtMs')))
    .map(doc => ({ id: doc.id, name: String(doc.get('appName') || ''), connectedAt: Number(doc.get('createdAtMs')), lastUsedAt: Number(doc.get('lastUsedAtMs')) }))
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

/** Revokes one of the user's own grants (its access and refresh tokens stop working at once). False when it is not theirs. */
export async function revokeGrant(uid: string, grantId: string): Promise<boolean> {
  if (!/^[0-9a-f]{32}$/.test(grantId)) return false;
  const db = firestore();
  const ref = db.collection(COLLECTIONS.grants).doc(grantId);
  return db.runTransaction(async tx => {
    const grant = await tx.get(ref);
    if (!grant.exists || grant.get('uid') !== uid) return false;
    if (!isRevoked(grant.get('revokedAtMs'))) tx.update(ref, { revokedAtMs: Date.now() });
    return true;
  });
}

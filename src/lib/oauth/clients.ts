import 'server-only';
import { OAuthClientMetadataSchema } from '@modelcontextprotocol/sdk/shared/auth.js';
import { InvalidClientMetadataError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { Timestamp } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';
import { COLLECTIONS } from '@/lib/oauth/config';
import { randomToken } from '@/lib/oauth/crypto';

// OAuth clients of the MCP authorization server, registered by Dynamic Client Registration (RFC 7591). Every client is a
// public client (PKCE, no secret). Client ID Metadata Documents are not supported: the SDK offers them to client
// implementations only, and a server would have to fetch arbitrary URLs on behalf of the caller.

export type OAuthClient = {
  id: string;
  name: string;
  redirectUris: string[];
  /** Kill switch: set `disabled: true` on the Firestore document to stop the client at once (authorize, token, and every /mcp call). */
  disabled: boolean;
};

const MAX_REDIRECT_URIS = 10;
const MAX_URI_LENGTH = 2000;
const NAME_LIMIT = 80;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);
// Schemes a client can never redirect to: they run code, read local files or are not an app callback.
const FORBIDDEN_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'ftp:', 'ws:', 'wss:', 'mailto:', 'tel:', 'sms:', 'chrome:', 'view-source:']);

/** https, http on a loopback address, or a private-use scheme of a native app (RFC 8252); no fragment, no credentials. */
export function isAllowedRedirectUri(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_URI_LENGTH || /[\u0000- \u007f\\]/.test(value)) return false;
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.hash || value.includes('#') || url.username || url.password) return false;
  if (url.protocol === 'https:') return url.hostname.length > 0;
  if (url.protocol === 'http:') return LOOPBACK_HOSTS.has(url.hostname);
  return !FORBIDDEN_SCHEMES.has(url.protocol) && /^[a-z][a-z0-9+.-]*:$/.test(url.protocol);
}

/**
 * What the consent screen and the connected-apps list show for a client. The name is chosen by whoever registered the client,
 * so it is plain text of bounded length with control and direction-override characters removed.
 */
export function cleanClientName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT);
}

/** `host` of a redirect URI, shown beside the name so a look-alike name does not hide where the user is sent. */
export function redirectLabel(uri: string): string {
  try { const url = new URL(uri); return url.host || url.protocol.replace(/:$/, ''); } catch { return ''; }
}

export type Registration = { ok: true; client: Record<string, unknown> } | { ok: false; error: InvalidClientMetadataError };

export async function registerClient(input: unknown): Promise<Registration> {
  const parsed = OAuthClientMetadataSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: new InvalidClientMetadataError('The client metadata is not valid.') };
  const metadata = parsed.data;
  const redirectUris = [...new Set(metadata.redirect_uris)];
  if (redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS || !redirectUris.every(isAllowedRedirectUri)) {
    return { ok: false, error: new InvalidClientMetadataError('redirect_uris must list 1 to 10 https, loopback http or app-scheme URIs without a fragment.') };
  }
  const grants = ['authorization_code', 'refresh_token'];
  const requested = metadata.grant_types?.filter(grant => grants.includes(grant)) ?? grants;
  if (!requested.includes('authorization_code')) return { ok: false, error: new InvalidClientMetadataError('grant_types must include authorization_code.') };
  if (metadata.response_types && !metadata.response_types.includes('code')) return { ok: false, error: new InvalidClientMetadataError('response_types must include code.') };

  const id = `mcp_${randomToken(18)}`;
  const name = cleanClientName(metadata.client_name);
  const now = Date.now();
  await firestore().collection(COLLECTIONS.clients).doc(id).create({
    name, redirectUris, grantTypes: requested, disabled: false, createdAtMs: now, createdAt: Timestamp.fromMillis(now),
  });
  // RFC 7591 lets the server substitute what it supports: the client is registered as a public client whatever it asked for.
  return { ok: true, client: {
    client_id: id, client_id_issued_at: Math.floor(now / 1000), client_name: name || undefined, redirect_uris: redirectUris,
    grant_types: requested, response_types: ['code'], token_endpoint_auth_method: 'none',
  } };
}

export function toClient(id: string, data: Record<string, unknown> | undefined): OAuthClient | null {
  if (!data || !Array.isArray(data.redirectUris)) return null;
  return { id, name: cleanClientName(data.name), redirectUris: data.redirectUris.filter((uri): uri is string => typeof uri === 'string'), disabled: data.disabled === true };
}

export async function getClient(id: string): Promise<OAuthClient | null> {
  if (!/^mcp_[A-Za-z0-9_-]{20,40}$/.test(id)) return null;
  const snapshot = await firestore().collection(COLLECTIONS.clients).doc(id).get();
  return snapshot.exists ? toClient(id, snapshot.data()) : null;
}

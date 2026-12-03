import { SITE_URL, absoluteUrl } from '@/lib/seo/site';

// Names and lifetimes of the MCP authorization server. Pure: no Firestore, no request.

/** The one protected resource: the MCP endpoint. Tokens are bound to exactly this audience (RFC 8707). */
export const mcpResource = () => absoluteUrl('/mcp');
export const issuer = () => SITE_URL;
export const MCP_SCOPE = 'read';

export const endpoints = () => ({
  resourceMetadata: absoluteUrl('/.well-known/oauth-protected-resource/mcp'),
  authorize: absoluteUrl('/oauth/authorize'),
  token: absoluteUrl('/oauth/token'),
  register: absoluteUrl('/oauth/register'),
  consent: '/oauth/consent',
  membership: absoluteUrl('/membership'),
});

export const MINUTE = 60_000;
export const ACCESS_TOKEN_TTL_MS = 60 * MINUTE;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * MINUTE;
export const CODE_TTL_MS = 5 * MINUTE;
export const REQUEST_TTL_MS = 10 * MINUTE;

export const COLLECTIONS = {
  clients: 'oauthClients',
  requests: 'oauthRequests',
  codes: 'oauthCodes',
  grants: 'oauthGrants',
  accessTokens: 'oauthAccessTokens',
  refreshTokens: 'oauthRefreshTokens',
} as const;

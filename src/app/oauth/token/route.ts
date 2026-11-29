import { InvalidRequestError, ServerError, UnsupportedGrantTypeError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { exchangeCode, exchangeRefreshToken, type TokenResult } from '@/lib/oauth/grants';
import { mcpSwitchGate, oauthErrorResponse, oauthJson } from '@/lib/oauth/http';
import { route } from '@/lib/security/policy';

// Token endpoint (OAuth 2.1): authorization_code with PKCE, and refresh_token with rotation. Public clients only.
export const dynamic = 'force-dynamic';

export const POST = route('oauth.token', { sameOrigin: false, gate: mcpSwitchGate, body: { type: 'form', maxBytes: 8_000 } }, async ({ body }) => {
  const field = (name: string) => { const value = body.get(name); return typeof value === 'string' && value !== '' ? value : undefined; };
  try {
    const grantType = field('grant_type');
    let result: TokenResult;
    if (grantType === 'authorization_code') {
      result = await exchangeCode({ code: field('code'), clientId: field('client_id'), redirectUri: field('redirect_uri'), verifier: field('code_verifier'), resource: field('resource') });
    } else if (grantType === 'refresh_token') {
      result = await exchangeRefreshToken({ refreshToken: field('refresh_token'), clientId: field('client_id'), resource: field('resource') });
    } else {
      return oauthErrorResponse(grantType === undefined ? new InvalidRequestError('grant_type is required.') : new UnsupportedGrantTypeError('Only authorization_code and refresh_token are supported.'));
    }
    return result.ok ? oauthJson(result.tokens) : oauthErrorResponse(result.error);
  } catch (error) {
    console.error(JSON.stringify({ event: 'oauth_token_error', severity: 'ERROR', error: error instanceof Error ? error.name : 'Error' }));
    return oauthErrorResponse(new ServerError('The request could not be completed.'));
  }
});

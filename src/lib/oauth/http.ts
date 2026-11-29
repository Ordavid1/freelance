import 'server-only';
import { InvalidClientError, OAuthError, ServerError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { featureEnabled } from '@/lib/security/runtime-switch';
import type { GateOk, GateResult } from '@/lib/security/policy';

// Shared HTTP details of the OAuth routes (src/app/oauth, src/app/.well-known, src/app/api/oauth).

/** The whole authorization server exists only while the MCP switch is on, like /mcp and /ai. */
export async function mcpSwitchGate(): Promise<GateResult<GateOk>> {
  if (await featureEnabled('mcp')) return { ok: true };
  return { ok: false, response: new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } }) };
}

const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

/** RFC 6749 section 5.2 error response. */
export function oauthErrorResponse(error: OAuthError): Response {
  const status = error instanceof InvalidClientError ? 401 : error instanceof ServerError ? 500 : 400;
  return Response.json(error.toResponseObject(), { status, headers: NO_STORE });
}

export const oauthJson = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

/** Public metadata documents: cacheable, and readable by browser-based clients. */
export const metadataJson = (body: unknown) => Response.json(body, { headers: { 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' } });

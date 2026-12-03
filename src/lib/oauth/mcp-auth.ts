import 'server-only';
import { endpoints } from '@/lib/oauth/config';
import { verifyAccessToken, type AccessIdentity } from '@/lib/oauth/grants';
import { getMembershipAccess } from '@/lib/membership/access';
import { operationFor } from '@/lib/security/operations';

// Who is calling /mcp. Every request must carry a bearer access token issued by this site (src/lib/oauth), for a user whose
// membership allows marketplace use RIGHT NOW: the same `canUseMarketplace` rule as the website, read from the same membership
// record on every request, so a trial that ends or a revoked grant stops the very next call.
//
// 401 (no token, or a token that is unknown, expired, revoked, for another resource or of a switched-off client) carries the
// RFC 9728 `WWW-Authenticate: Bearer resource_metadata="..."` challenge a client starts the sign-in flow from.
// 403 means the token is good but the account has no active trial or membership; the body links to the membership page.

export type McpAuthResult =
  | { ok: true; user: AccessIdentity }
  | { ok: false; response: Response; user?: AccessIdentity };

const BEARER = /^Bearer +([A-Za-z0-9_-]+)$/i;

function unauthorized(error?: 'invalid_token'): McpAuthResult {
  const challenge = `Bearer resource_metadata="${endpoints().resourceMetadata}"${error ? ', error="invalid_token", error_description="The access token is missing, expired or revoked"' : ''}`;
  return { ok: false, response: Response.json(operationFor('mcp.transport')?.errors?.unauthenticated, { status: 401, headers: { 'WWW-Authenticate': challenge, 'Cache-Control': 'no-store' } }) };
}

export async function authenticateMcp(request: Request): Promise<McpAuthResult> {
  const header = request.headers.get('authorization');
  if (!header) return unauthorized();
  const token = BEARER.exec(header.trim())?.[1];
  if (!token) return unauthorized('invalid_token');

  let user: AccessIdentity | null;
  try { user = await verifyAccessToken(token); } catch { return unavailable(); }
  if (!user) return unauthorized('invalid_token');

  try {
    // The site's own reader of the membership record and its own rule: nothing about trials is calculated here.
    const access = await getMembershipAccess(user.uid);
    if (!access.canUseMarketplace) return { ok: false, user, response: Response.json(operationFor('mcp.transport')?.errors?.forbidden, { status: 403, headers: { 'Cache-Control': 'no-store' } }) };
  } catch { return { ...unavailable(), user }; }
  return { ok: true, user };
}

// A failed read must neither let the request through nor pretend the credentials were wrong.
function unavailable(): { ok: false; response: Response } {
  return { ok: false, response: Response.json({ jsonrpc: '2.0', error: { code: -32603, message: 'The sign-in check is unavailable. Try again shortly.' }, id: null }, { status: 503, headers: { 'Retry-After': '10', 'Cache-Control': 'no-store' } }) };
}

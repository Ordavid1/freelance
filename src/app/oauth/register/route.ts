import { registerClient } from '@/lib/oauth/clients';
import { mcpSwitchGate, oauthErrorResponse, oauthJson } from '@/lib/oauth/http';
import { route } from '@/lib/security/policy';
import { ServerError } from '@modelcontextprotocol/sdk/server/auth/errors.js';

// RFC 7591 dynamic client registration. Registering grants nothing: a client gets access only when a signed-in user approves it.
export const dynamic = 'force-dynamic';

export const POST = route('oauth.register', { sameOrigin: false, gate: mcpSwitchGate, body: { type: 'json', maxBytes: 16_000 } }, async ({ body }) => {
  try {
    const registered = await registerClient(body);
    return registered.ok ? oauthJson(registered.client, 201) : oauthErrorResponse(registered.error);
  } catch (error) {
    console.error(JSON.stringify({ event: 'oauth_register_error', severity: 'ERROR', error: error instanceof Error ? error.name : 'Error' }));
    return oauthErrorResponse(new ServerError('Registration failed.'));
  }
});

import { mcpSwitchGate, metadataJson } from '@/lib/oauth/http';
import { protectedResourceMetadata } from '@/lib/oauth/metadata';
import { route } from '@/lib/security/policy';

// RFC 9728 protected resource metadata. A client that was challenged by /mcp reads it from the URL in the WWW-Authenticate header,
// /.well-known/oauth-protected-resource/mcp (the well-known path with the resource's path appended); the bare path answers too.
export const dynamic = 'force-dynamic';

export const GET = route('oauth.metadata.resource', { gate: mcpSwitchGate }, ({ request }) => {
  const suffix = new URL(request.url).pathname.replace(/^\/\.well-known\/oauth-protected-resource\/?/, '');
  if (suffix !== '' && suffix !== 'mcp') return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return metadataJson(protectedResourceMetadata());
});

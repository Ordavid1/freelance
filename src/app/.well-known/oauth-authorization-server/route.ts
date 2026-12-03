import { mcpSwitchGate, metadataJson } from '@/lib/oauth/http';
import { authorizationServerMetadata } from '@/lib/oauth/metadata';
import { route } from '@/lib/security/policy';

// RFC 8414 authorization server metadata of the MCP endpoint's authorization server. The issuer is the site origin.
export const dynamic = 'force-dynamic';

export const GET = route('oauth.metadata.server', { gate: mcpSwitchGate }, () => metadataJson(authorizationServerMetadata()));

import { MCP_SCOPE, endpoints, issuer, mcpResource } from '@/lib/oauth/config';
import { absoluteUrl } from '@/lib/seo/site';

// The two discovery documents of the MCP authorization specification (2025-11-25): RFC 9728 protected resource metadata
// (what /mcp is and who may issue tokens for it) and RFC 8414 authorization server metadata (where and how).
// Public by design: they contain no secret and no per-user data.

export function protectedResourceMetadata() {
  return {
    resource: mcpResource(),
    authorization_servers: [issuer()],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Freelance Place MCP',
    resource_documentation: absoluteUrl('/ai'),
  };
}

export function authorizationServerMetadata() {
  const urls = endpoints();
  return {
    issuer: issuer(),
    authorization_endpoint: urls.authorize,
    token_endpoint: urls.token,
    registration_endpoint: urls.register,
    scopes_supported: [MCP_SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    // Every client is public: it proves possession of its code with PKCE, never with a secret.
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    service_documentation: absoluteUrl('/ai'),
  };
}

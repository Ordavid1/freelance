import { NextResponse } from 'next/server';
import { absoluteUrl } from '@/lib/seo/site';
import { consentPath, startAuthorization } from '@/lib/oauth/authorize';
import { mcpSwitchGate, oauthJson } from '@/lib/oauth/http';
import { route } from '@/lib/security/policy';

// Authorization endpoint. A browser navigation from the client app. It validates the request (client, exact redirect URI, PKCE S256)
// and continues on the consent page, which needs the signed-in site session; nothing is granted here.
export const dynamic = 'force-dynamic';

export const GET = route('oauth.authorize', { gate: mcpSwitchGate }, async ({ request }) => {
  try {
    const outcome = await startAuthorization(new URL(request.url).searchParams);
    if (outcome.kind === 'consent') return NextResponse.redirect(absoluteUrl(consentPath(outcome.requestId)), { status: 302, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    if (outcome.kind === 'redirect') return NextResponse.redirect(outcome.location, { status: 302, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    return oauthJson({ error: outcome.error, error_description: outcome.description }, 400);
  } catch (error) {
    console.error(JSON.stringify({ event: 'oauth_authorize_error', severity: 'ERROR', error: error instanceof Error ? error.name : 'Error' }));
    return oauthJson({ error: 'server_error', error_description: 'The request could not be completed.' }, 500);
  }
});

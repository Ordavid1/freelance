import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { publicAppOrigin } from '@/lib/auth/session';
import { logFailure } from '@/lib/observability/failure-log';
import { createSocialOAuthState, SOCIAL_STATE_TTL_SECONDS, socialAuthorizeUrl, socialConfig, socialStateCookie } from '@/lib/integrations/social-oauth';
import { route } from '@/lib/security/policy';
import { providerOf } from '../provider';

export const runtime = 'nodejs';

const IMPORT_PATH = '/profile/import';
const signInRedirect = (request: Request) => NextResponse.redirect(new URL(`/signin?next=${encodeURIComponent(IMPORT_PATH)}`, publicAppOrigin(request)));

export const GET = route('social.connect', { onUnauthenticated: signInRedirect }, async ({ request, user }) => {
  const provider = providerOf(request);
  if (!provider) return NextResponse.json({ error: 'ספק החיבור לא תקין.' }, { status: 404 });
  const config = socialConfig(provider);
  if (!config) {
    // A connect button that cannot start is a deployment fault (missing env or secret), not something the visitor did.
    logFailure('integration_unconfigured', { provider, flow: 'connect' });
    return NextResponse.redirect(new URL(`${IMPORT_PATH}?${provider}=unconfigured`, publicAppOrigin(request)));
  }

  const { state, cookieValue } = createSocialOAuthState(user.uid);
  const cookieStore = await cookies();
  cookieStore.set(socialStateCookie(provider), cookieValue, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SOCIAL_STATE_TTL_SECONDS,
  });
  return NextResponse.redirect(socialAuthorizeUrl(provider, config, state));
});

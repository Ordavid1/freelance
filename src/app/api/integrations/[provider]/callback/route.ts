import { cookies } from 'next/headers';
import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { publicAppOrigin } from '@/lib/auth/session';
import { firestore } from '@/lib/db/firestore';
import { exchangeSocialCode, fetchSocialImport, socialConfig, socialStateCookie, validateSocialOAuthState, type SocialProvider } from '@/lib/integrations/social-oauth';
import { route } from '@/lib/security/policy';
import { providerOf } from '../provider';

export const runtime = 'nodejs';

function resultRedirect(request: Request, provider: SocialProvider, status: string) {
  const target = new URL('/profile/import', publicAppOrigin(request));
  target.searchParams.set(provider, status);
  return NextResponse.redirect(target);
}

const signInRedirect = (request: Request) => NextResponse.redirect(new URL('/signin?next=%2Fprofile%2Fimport', publicAppOrigin(request)));

export const GET = route('social.callback', { onUnauthenticated: signInRedirect }, async ({ request, user }) => {
  const provider = providerOf(request);
  if (!provider) return NextResponse.json({ error: 'ספק החיבור לא תקין.' }, { status: 404 });
  const cookieStore = await cookies();
  const stateCookie = cookieStore.get(socialStateCookie(provider))?.value;
  const params = new URL(request.url).searchParams;

  try {
    if (!validateSocialOAuthState(stateCookie, params.get('state'), user.uid)) return resultRedirect(request, provider, 'state-error');
    if (params.has('error')) return resultRedirect(request, provider, params.get('error') === 'access_denied' || params.get('error') === 'user_cancelled_authorize' ? 'denied' : 'failed');

    const code = params.get('code') || '';
    if (!code || code.length > 2048 || !socialConfig(provider)) return resultRedirect(request, provider, 'failed');
    const accessToken = await exchangeSocialCode(provider, code);
    const imported = await fetchSocialImport(provider, accessToken);
    await firestore().collection('users').doc(user.uid).collection('profileSources').doc(provider).set({
      import: imported,
      ownerUid: user.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return resultRedirect(request, provider, 'connected');
  } catch (error) {
    // Provider status only; never the code, token or response body.
    console.error('social oauth callback failed', { provider, error: error instanceof Error ? error.message : String(error) });
    return resultRedirect(request, provider, 'failed');
  } finally {
    cookieStore.delete(socialStateCookie(provider));
  }
});

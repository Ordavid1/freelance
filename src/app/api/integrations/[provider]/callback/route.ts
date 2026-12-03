import { cookies } from 'next/headers';
import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { publicAppOrigin } from '@/lib/auth/session';
import { firestore } from '@/lib/db/firestore';
import { errorMessage, logFailure } from '@/lib/observability/failure-log';
import { exchangeSocialCode, fetchSocialImport, IntegrationError, socialConfig, socialStateCookie, validateSocialOAuthState, type SocialProvider } from '@/lib/integrations/social-oauth';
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
    if (!validateSocialOAuthState(stateCookie, params.get('state'), user.uid)) {
      // The visitor's own browser state (expired, reused or another tab), not a platform fault: logged, not alerted.
      logFailure('integration_oauth_rejected', { provider, reason: 'state' }, 'WARNING');
      return resultRedirect(request, provider, 'state-error');
    }
    if (params.has('error')) {
      const denied = params.get('error') === 'access_denied' || params.get('error') === 'user_cancelled_authorize';
      // `error` is a short provider code (never the code or a token); anything but a plain refusal is the app or the provider.
      logFailure('integration_oauth_failed', { provider, stage: 'authorize', providerError: params.get('error')?.slice(0, 80) }, denied ? 'WARNING' : 'ERROR');
      return resultRedirect(request, provider, denied ? 'denied' : 'failed');
    }

    const code = params.get('code') || '';
    if (!code || code.length > 2048 || !socialConfig(provider)) {
      logFailure('integration_oauth_failed', { provider, stage: code ? 'config' : 'authorize', reason: code ? 'unconfigured' : 'no_code' });
      return resultRedirect(request, provider, 'failed');
    }
    const accessToken = await exchangeSocialCode(provider, code);
    const imported = await fetchSocialImport(provider, accessToken);
    await firestore().collection('users').doc(user.uid).collection('profileSources').doc(provider).set({
      import: imported,
      ownerUid: user.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return resultRedirect(request, provider, 'connected');
  } catch (error) {
    // Stage and provider status only; never the code, token or response body.
    const known = error instanceof IntegrationError ? error : null;
    logFailure('integration_oauth_failed', { provider, stage: known?.stage ?? 'store', providerStatus: known?.providerStatus, providerError: known?.providerError, message: errorMessage(error) });
    return resultRedirect(request, provider, 'failed');
  } finally {
    cookieStore.delete(socialStateCookie(provider));
  }
});

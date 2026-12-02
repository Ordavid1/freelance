import { cookies } from 'next/headers';
import { FieldValue } from 'firebase-admin/firestore';
import { NextResponse } from 'next/server';
import { publicAppOrigin } from '@/lib/auth/session';
import { firestore } from '@/lib/db/firestore';
import { dribbbleConfig, DRIBBBLE_STATE_COOKIE, exchangeDribbbleCode, fetchDribbbleImport, validateDribbbleOAuthState } from '@/lib/integrations/dribbble';
import { errorMessage, logFailure } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

function resultRedirect(request: Request, status: string) {
  const target = new URL('/profile/import', publicAppOrigin(request));
  target.searchParams.set('dribbble', status);
  return NextResponse.redirect(target);
}

const signInRedirect = (request: Request) => NextResponse.redirect(new URL('/signin?next=%2Fprofile%2Fimport', publicAppOrigin(request)));

export const GET = route('dribbble.callback', { onUnauthenticated: signInRedirect }, async ({ request, user }) => {
  const cookieStore = await cookies();
  const stateCookie = cookieStore.get(DRIBBBLE_STATE_COOKIE)?.value;
  const params = new URL(request.url).searchParams;

  try {
    if (!validateDribbbleOAuthState(stateCookie, params.get('state'), user.uid)) {
      logFailure('integration_oauth_rejected', { provider: 'dribbble', reason: 'state' }, 'WARNING');
      return resultRedirect(request, 'state-error');
    }
    if (params.has('error')) {
      const denied = params.get('error') === 'access_denied';
      logFailure('integration_oauth_failed', { provider: 'dribbble', stage: 'authorize', providerError: params.get('error')?.slice(0, 80) }, denied ? 'WARNING' : 'ERROR');
      return resultRedirect(request, denied ? 'denied' : 'failed');
    }

    const code = params.get('code') || '';
    if (!code || code.length > 2048 || !dribbbleConfig()) {
      logFailure('integration_oauth_failed', { provider: 'dribbble', stage: code ? 'config' : 'authorize', reason: code ? 'unconfigured' : 'no_code' });
      return resultRedirect(request, 'failed');
    }
    const accessToken = await exchangeDribbbleCode(code);
    const imported = await fetchDribbbleImport(accessToken);
    await firestore().collection('users').doc(user.uid).collection('profileSources').doc('dribbble').set({
      import: imported,
      ownerUid: user.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return resultRedirect(request, 'connected');
  } catch (error) {
    logFailure('integration_oauth_failed', { provider: 'dribbble', stage: 'import', message: errorMessage(error) });
    return resultRedirect(request, 'failed');
  } finally {
    cookieStore.delete(DRIBBBLE_STATE_COOKIE);
  }
});

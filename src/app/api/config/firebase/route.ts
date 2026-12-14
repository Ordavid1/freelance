import { NextResponse } from 'next/server';
import { route } from '@/lib/security/policy';
import { featureEnabled } from '@/lib/security/runtime-switch';

export const dynamic = 'force-dynamic';

export const GET = route('config.firebase', {}, async () => {
  const { FIREBASE_WEB_API_KEY, FIREBASE_AUTH_DOMAIN, GOOGLE_CLOUD_PROJECT, FIREBASE_WEB_APP_ID } = process.env;
  if (!FIREBASE_WEB_API_KEY || !FIREBASE_AUTH_DOMAIN || !GOOGLE_CLOUD_PROJECT || !FIREBASE_WEB_APP_ID) {
    return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({
    apiKey: FIREBASE_WEB_API_KEY,
    authDomain: FIREBASE_AUTH_DOMAIN,
    projectId: GOOGLE_CLOUD_PROJECT,
    appId: FIREBASE_WEB_APP_ID,
    googleSignInEnabled: true,
    // Email-and-password sign-in is shown only while its runtime switch is on.
    passwordSignInEnabled: await featureEnabled('passwordSignIn'),
  }, { headers: { 'Cache-Control': 'no-store' } });
});

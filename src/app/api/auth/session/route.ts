import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { after, NextResponse } from 'next/server';
import { adminAuth } from '@/lib/auth/firebase-admin';
import { FIVE_DAYS_MS, SESSION_COOKIE, acceptedSession, sessionCookieOptions, isSameOrigin, readSessionCookie, verifySession } from '@/lib/auth/session';
import { LEGACY_SESSION_COOKIE, SESSION_COOKIE_NAMES, allSessionCookies } from '@/lib/auth/session-cookie';
import { revokeSessionCookie } from '@/lib/auth/session-revocation';
import { readJsonBody } from '@/lib/security/request-body';
import { recordSignInContact } from '@/lib/audience/signin-sync';
import { PROVIDER_SWITCH, acceptedSignIn, sessionSignInProvider } from '@/lib/auth/providers';
import { featureEnabled } from '@/lib/security/runtime-switch';

import { SUPPORT_COOKIE } from '@/lib/support/shared';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

function sameToken(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const POST = route('auth.session.create', {}, async ({ request }) => {
  if (!isSameOrigin(request)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });

  const cookieStore = await cookies();
  const cookieToken = cookieStore.get('fz_csrf')?.value || '';
  const parsedBody = await readJsonBody(request, 24_000);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.value;
  if (typeof body.csrfToken !== 'string' || !cookieToken || !sameToken(body.csrfToken, cookieToken)) {
    return NextResponse.json({ error: 'Refresh the page and try again.' }, { status: 403 });
  }
  if (typeof body.idToken !== 'string' || body.idToken.length > 20_000) {
    return NextResponse.json({ error: 'Invalid sign-in token.' }, { status: 400 });
  }

  try {
    const decoded = await adminAuth().verifyIdToken(body.idToken, true);
    const provider = sessionSignInProvider(decoded);
    if (!provider) return NextResponse.json({ error: 'שיטת ההתחברות אינה נתמכת.' }, { status: 401 });
    // A provider behind a runtime switch (password) can only open a session while its switch is on.
    const feature = PROVIDER_SWITCH[provider];
    if (feature && !(await featureEnabled(feature))) return NextResponse.json({ error: 'שיטת ההתחברות אינה נתמכת.' }, { status: 401 });
    // Every provider needs a verified address, and the sign-in must be fresh.
    if (!acceptedSignIn(decoded) || Date.now() / 1000 - decoded.auth_time > 5 * 60) {
      return NextResponse.json({ error: 'Verify your email and sign in again.' }, { status: 401 });
    }
    const session = await adminAuth().createSessionCookie(body.idToken, { expiresIn: FIVE_DAYS_MS });
    // Mirror the verified identity into the Resend audience after the response is sent. The name parts come from the signed-in person's
    // own Google profile, or (password accounts) from the names typed on the sign-up form, which register stored beside the contact;
    // they only fill a greeting and are sanitised and length-limited, never used for access decisions.
    const profile = body.profile && typeof body.profile === 'object' ? body.profile as Record<string, unknown> : {};
    if (typeof decoded.email === 'string') {
      const identity = { uid: decoded.uid, email: decoded.email, displayName: typeof decoded.name === 'string' ? decoded.name : null, givenName: profile.givenName, familyName: profile.familyName };
      after(() => recordSignInContact(identity));
    }
    const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
    response.cookies.set(SESSION_COOKIE, session, sessionCookieOptions());
    // The pre-`__Host-` cookie must not linger beside the new one (the reader prefers the new name, but a stale copy is clutter and risk).
    if (SESSION_COOKIE !== LEGACY_SESSION_COOKIE) response.cookies.set(LEGACY_SESSION_COOKIE, '', { ...sessionCookieOptions(), maxAge: 0 });
    response.cookies.set('fz_csrf', '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 0 });
    return response;
  } catch {
    return NextResponse.json({ error: 'Sign-in could not be completed. Try again.' }, { status: 401 });
  }
});

export const GET = route('auth.session.read', {}, async () => {
  const value = await readSessionCookie();
  if (!value) return NextResponse.json({ user: null }, { headers: { 'Cache-Control': 'no-store' } });
  try {
    const token = await verifySession(value);
    if (!(await acceptedSession(token))) return NextResponse.json({ user: null }, { headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json({ user: {
      uid: token.uid,
      email: typeof token.email === 'string' ? token.email : null,
      name: typeof token.name === 'string' ? token.name : null,
      picture: typeof token.picture === 'string' ? token.picture : null,
    } }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ user: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
});

export const DELETE = route('auth.session.destroy', {}, async ({ request }) => {
  if (!isSameOrigin(request)) return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  const cookieStore = await cookies();
  // Clearing the browser's copy does not invalidate a stolen one: denylist every session cookie presented until it expires.
  // A failed write must not trap the person in a signed-in state, so it is logged and sign-out still completes.
  for (const cookie of allSessionCookies((name) => cookieStore.get(name)?.value)) {
    if (!(await revokeSessionCookie(cookie))) console.error(JSON.stringify({ severity: 'ERROR', event: 'session_revoke_failed' }));
  }
  const response = NextResponse.json({ ok: true });
  for (const name of SESSION_COOKIE_NAMES) response.cookies.set(name, '', { ...sessionCookieOptions(), maxAge: 0 });
  // End the browser's support session too, especially on shared devices.
  response.cookies.set(SUPPORT_COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/api/support', maxAge: 0 });
  response.cookies.set('fz_csrf', '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 0 });
  return response;
});

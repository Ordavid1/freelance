import { adminAuth } from '@/lib/auth/firebase-admin';
import { auditPasswordEvent } from '@/lib/auth/audit';
import { passwordSignInGate } from '@/lib/auth/password-gate';
import { endOtherSessions, signInMethods } from '@/lib/auth/password-accounts';
import { invalid, noStore } from '@/lib/auth/password-request';
import { passwordCopy } from '@/lib/auth/password-copy';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

// Reported by the browser right after the signed-in person added a password (`added`: Google confirmation, then link) or changed it
// (`changed`: current password, then update). The fresh ID token proves the browser just did it as this very account.
// `changed` ends every other sign-in by revoking the refresh tokens; the browser then signs in again to get a new session cookie.
const FRESH_SECONDS = 5 * 60;

export const POST = route('auth.password.updated', { gate: passwordSignInGate, body: { type: 'json', maxBytes: 24_000 } }, async ({ user, body }) => {
  const change = body.change;
  if ((change !== 'added' && change !== 'changed') || typeof body.idToken !== 'string' || body.idToken.length > 20_000) return invalid(passwordCopy.genericFailure, 'INVALID');
  try {
    const decoded = await adminAuth().verifyIdToken(body.idToken, true);
    if (decoded.uid !== user.uid || Date.now() / 1000 - decoded.auth_time > FRESH_SECONDS) return invalid(passwordCopy.genericFailure, 'STALE', 401);
    if (!(await signInMethods(user.uid)).password) return invalid(passwordCopy.genericFailure, 'NO_PASSWORD', 409);
    if (change === 'changed') await endOtherSessions(user.uid);
    else await auditPasswordEvent('auth.password.added', user.uid);
    return Response.json({ ok: true }, { headers: noStore });
  } catch {
    return invalid(passwordCopy.genericFailure, 'INVALID', 401);
  }
});

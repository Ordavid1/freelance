import { passwordSignInGate } from '@/lib/auth/password-gate';
import { invalid, noStore, WEAK_PASSWORD } from '@/lib/auth/password-request';
import { isOobCode } from '@/lib/auth/action-links';
import { checkPassword } from '@/lib/auth/password-policy';
import { passwordCopy } from '@/lib/auth/password-copy';
import { confirmPasswordReset } from '@/lib/auth/password-accounts';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

// Sets the new password from the emailed link. The policy is enforced HERE (not only in the browser), the code is redeemed server-side, and
// the account's other sign-ins end in the same call (refresh tokens revoked), so there is no separate, unauthenticated "revoke" request.
export const POST = route('auth.password.reset', { gate: passwordSignInGate, body: { type: 'json', maxBytes: 2_000 } }, async ({ body }) => {
  if (!isOobCode(body.oobCode)) return invalid(passwordCopy.action.invalidLink, 'INVALID_CODE');
  if (!checkPassword(body.password).valid) return WEAK_PASSWORD();
  const result = await confirmPasswordReset(body.oobCode, body.password as string);
  if (result.ok) {
    // The password is saved. `verified: false` means the address could not be marked verified (no sign-in until the owner finishes via "forgot password").
    const { firstSignUp, verified, sessionsEnded } = result;
    const message = !verified ? passwordCopy.action.savedVerifyPending : !sessionsEnded ? passwordCopy.action.savedSessionsNotEnded : passwordCopy.action.savedSignIn;
    return Response.json({ ok: true, firstSignUp, verified, sessionsEnded, message }, { headers: noStore });
  }
  if (result.reason === 'invalid-code') return invalid(passwordCopy.action.invalidLink, 'INVALID_CODE');
  if (result.reason === 'weak-password') return WEAK_PASSWORD();
  return invalid(passwordCopy.genericFailure, 'UNAVAILABLE', 503);
});

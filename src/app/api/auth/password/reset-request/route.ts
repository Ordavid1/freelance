import { publicAppOrigin } from '@/lib/auth/session';
import { passwordSignInGate } from '@/lib/auth/password-gate';
import { INVALID_EMAIL, noStore, normalizedEmail } from '@/lib/auth/password-request';
import { requestPasswordReset } from '@/lib/auth/password-accounts';
import { logFailure, errorMessage } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

// "Forgot password". The same `{ ok: true }` for every address; the mail goes only to an address that has an account.
export const POST = route('auth.password.resetRequest', { gate: passwordSignInGate, body: { type: 'json', maxBytes: 1_000 }, deferBudgets: true }, async ({ request, body, charge }) => {
  const email = normalizedEmail(body.email);
  if (!email) return INVALID_EMAIL();
  const limited = await charge();
  if (limited) return limited;
  try {
    await requestPasswordReset(email, publicAppOrigin(request));
  } catch (error) {
    // Swallowed on purpose: a failure that depends on the account must not become an answer that differs per address.
    logFailure('password_reset_request_failed', { message: errorMessage(error) });
  }
  return Response.json({ ok: true }, { headers: noStore });
});

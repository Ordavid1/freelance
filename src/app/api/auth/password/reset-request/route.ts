import { publicAppOrigin } from '@/lib/auth/session';
import { passwordSignInGate } from '@/lib/auth/password-gate';
import { INVALID_EMAIL, noStore, normalizedEmail } from '@/lib/auth/password-request';
import { requestPasswordReset } from '@/lib/auth/password-accounts';
import { logFailure, errorMessage } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';
import { consumeAddressMailLimit } from '@/lib/security/rate-limit';

export const runtime = 'nodejs';

// "Forgot password". The same `{ ok: true }` for every address; the mail goes only to an address that has an account. Limits, in order: the
// bot check, the per-client-address budget, then the per-mailbox budget of its own, separate from the sign-up one (5 mails an hour, 15 a day per address); over it, the same answer and no mail.
export const POST = route('auth.password.resetRequest', { gate: passwordSignInGate, body: { type: 'json', maxBytes: 1_000 }, deferBudgets: true }, async ({ request, body, charge }) => {
  const email = normalizedEmail(body.email);
  if (!email) return INVALID_EMAIL();
  const limited = await charge();
  if (limited) return limited;
  const mailbox = await consumeAddressMailLimit('reset', email);
  if (mailbox.status === 'unavailable') return mailbox.response;
  if (mailbox.status === 'limited') return Response.json({ ok: true }, { headers: noStore });
  try {
    await requestPasswordReset(email, publicAppOrigin(request));
  } catch (error) {
    // Swallowed on purpose: a failure that depends on the account must not become an answer that differs per address.
    logFailure('password_reset_request_failed', { message: errorMessage(error) });
  }
  return Response.json({ ok: true }, { headers: noStore });
});

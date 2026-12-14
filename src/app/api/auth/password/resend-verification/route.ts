import { publicAppOrigin } from '@/lib/auth/session';
import { passwordSignInGate } from '@/lib/auth/password-gate';
import { INVALID_EMAIL, noStore, normalizedEmail } from '@/lib/auth/password-request';
import { resendVerification } from '@/lib/auth/password-accounts';
import { logFailure, errorMessage } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';
import { consumeAddressMailLimit } from '@/lib/security/rate-limit';

export const runtime = 'nodejs';

// The verification mail again, for a password account that has not verified yet. The same `{ ok: true }` for every address. Limits, in order:
// the bot check, the per-client-address budget, then the per-mailbox budget (3 mails an hour, 10 a day per address); over it, the same answer and no mail.
export const POST = route('auth.password.resendVerification', { gate: passwordSignInGate, body: { type: 'json', maxBytes: 1_000 }, deferBudgets: true }, async ({ request, body, charge }) => {
  const email = normalizedEmail(body.email);
  if (!email) return INVALID_EMAIL();
  const limited = await charge();
  if (limited) return limited;
  const mailbox = await consumeAddressMailLimit(email);
  if (mailbox.status === 'unavailable') return mailbox.response;
  if (mailbox.status === 'limited') return Response.json({ ok: true }, { headers: noStore });
  try {
    await resendVerification(email, publicAppOrigin(request));
  } catch (error) {
    logFailure('password_resend_verification_failed', { message: errorMessage(error) });
  }
  return Response.json({ ok: true }, { headers: noStore });
});

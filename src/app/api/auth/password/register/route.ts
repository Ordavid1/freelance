import { publicAppOrigin } from '@/lib/auth/session';
import { passwordSignInGate } from '@/lib/auth/password-gate';
import { noStore, parseRegisterBody } from '@/lib/auth/password-request';
import { passwordCopy } from '@/lib/auth/password-copy';
import { registerPasswordAccount } from '@/lib/auth/password-accounts';
import { logFailure, errorMessage } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';
import { consumeAddressMailLimit } from '@/lib/security/rate-limit';

export const runtime = 'nodejs';

// Sign-up with email and password. The answer is `{ ok: true, result: 'check-email' }` for every address (new, already registered, unverified,
// disabled), so it cannot be used to list accounts. The one owner-approved exception is an address that already has a Google-only account:
// that caller gets `result: 'google-merge'` after the bot check and both limits, and the merge email goes out.
// Limits, in order: the bot check (policy), the per-client-address budget (`charge`), then the per-mailbox budget (the `signup` bucket: 3 mails an hour, 10 a day
// per email address, keyed on a hash). A mailbox over its budget gets the generic `check-email` answer and no mail, so it cannot be told apart.
export const POST = route('auth.password.register', { gate: passwordSignInGate, body: { type: 'json', maxBytes: 4_000 }, deferBudgets: true }, async ({ request, body, charge }) => {
  const parsed = parseRegisterBody(body);
  if (!parsed.ok) return parsed.response;
  // Requests rejected as invalid above never spend either budget; everything that reaches an account lookup spends both.
  const limited = await charge();
  if (limited) return limited;
  const mailbox = await consumeAddressMailLimit('signup', parsed.value.email);
  if (mailbox.status === 'unavailable') return mailbox.response;
  if (mailbox.status === 'limited') return Response.json({ ok: true, result: 'check-email' }, { headers: noStore });
  try {
    const result = await registerPasswordAccount(parsed.value, publicAppOrigin(request));
    return Response.json({ ok: true, result }, { headers: noStore });
  } catch (error) {
    // Losing a race with another sign-up for the same address is the same as the address already existing.
    if ((error as { code?: unknown } | null)?.code === 'auth/email-already-exists') return Response.json({ ok: true, result: 'check-email' }, { headers: noStore });
    logFailure('password_register_failed', { message: errorMessage(error) });
    return Response.json({ error: passwordCopy.genericFailure, code: 'UNAVAILABLE' }, { status: 503, headers: noStore });
  }
});

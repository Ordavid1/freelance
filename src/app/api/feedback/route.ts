import { featureEnabled } from '@/lib/security/runtime-switch';
import { acceptedFeedbackRetry, feedbackInput, submitFeedback } from '@/lib/feedback/service';
import { SupportError, supportFailure, supportJson } from '@/lib/support/http';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

// Off until `runtimeSwitches/feedback` says `enabled: true` (docs/feedback-intake.md). The gate answers before anything else is checked.
const gate = async () => await featureEnabled('feedback')
  ? { ok: true as const }
  : { ok: false as const, response: supportJson({ error: 'שליחת הצעות אינה זמינה כרגע.', code: 'FEATURE_OFF' }, 503) };

// Guests are limited per client address, signed-in accounts per account, and the human check runs before either budget is
// spent (see the operation's entry in security/operations.ts). A restricted or suspended account is refused by the policy layer.
export const POST = route('feedback.submit', { gate, deferBudgets: true, body: { type: 'raw', maxBytes: 8_000 } }, async ({ request, user, ip, charge, body: raw }) => {
  try {
    if (!request.headers.get('content-type')?.startsWith('application/json')) throw new SupportError('INVALID', 400, 'הבקשה אינה תקינה.');
    let body: unknown;
    try { body = JSON.parse(new TextDecoder().decode(raw)); }
    catch { throw new SupportError('INVALID', 400, 'הבקשה אינה תקינה.'); }
    const input = feedbackInput(body);
    // A retry of a suggestion that was already stored is confirmed without spending budget (the response was lost, not the request).
    if (await acceptedFeedbackRetry(input)) return supportJson({ id: input.id, received: true }, 200);
    // Budgets are spent only for a suggestion that passed validation, so typos and bot probes cannot exhaust a person's allowance.
    const limited = await charge();
    if (limited) return limited;
    const result = await submitFeedback(user, ip, input);
    return supportJson({ id: result.id, received: true }, result.retried ? 200 : 201);
  } catch (error) { return supportFailure(error); }
});

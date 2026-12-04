import { featureEnabled } from '@/lib/security/runtime-switch';
import { setVote } from '@/lib/feedback/votes';
import { SupportError, supportFailure, supportJson } from '@/lib/support/http';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

// Same gate as the ideas list: both switches must be on.
const gate = async () => await featureEnabled('feedback') && await featureEnabled('feedbackVotes')
  ? { ok: true as const }
  : { ok: false as const, response: supportJson({ error: 'התמיכה ברעיונות אינה זמינה כרגע.', code: 'FEATURE_OFF' }, 503) };

// route() never forwards params: /api/feedback/ideas/{id}/vote, so the id is the fifth path segment.
export const PUT = route('feedback.vote', { gate, body: { type: 'json', maxBytes: 1_000 } }, async ({ request, user, body }) => {
  try {
    if (Object.keys(body).length !== 1 || typeof body.supported !== 'boolean') throw new SupportError('INVALID', 400, 'הבקשה אינה תקינה.');
    const id = new URL(request.url).pathname.split('/')[4] ?? '';
    return supportJson(await setVote(user.uid, id, body.supported));
  } catch (error) { return supportFailure(error); }
});

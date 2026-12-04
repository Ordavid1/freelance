import { featureEnabled } from '@/lib/security/runtime-switch';
import { listIdeas } from '@/lib/feedback/votes';
import { supportFailure, supportJson } from '@/lib/support/http';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

// Off until both `runtimeSwitches/feedback` and `runtimeSwitches/feedbackVotes` say `enabled: true` (docs/feedback-intake.md).
const gate = async () => await featureEnabled('feedback') && await featureEnabled('feedbackVotes')
  ? { ok: true as const }
  : { ok: false as const, response: supportJson({ error: 'רשימת הרעיונות אינה זמינה כרגע.', code: 'FEATURE_OFF' }, 503) };

export const GET = route('feedback.ideas', { gate }, async ({ user }) => {
  try { return supportJson(await listIdeas(user?.uid ?? null)); }
  catch (error) { return supportFailure(error); }
});

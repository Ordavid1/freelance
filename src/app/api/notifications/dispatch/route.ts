import { dispatchNotifications } from '@/lib/notifications/delivery';
import { processDueHeadhunterMailJobs } from '@/lib/notifications/headhunter-outbox';
import { route } from '@/lib/security/policy';
export const runtime = 'nodejs';
export const POST = route('notifications.dispatch', {}, async () => {
  // The headhunter decision-mail outbox rides on this scheduler job but is independent of the digest: it runs first, in its own
  // try/catch, so a digest that is off (dispatchNotifications throws) or failing never holds back decision emails, and a failure
  // here never changes the digest outcome.
  let headhunters: Awaited<ReturnType<typeof processDueHeadhunterMailJobs>> | { error: true } = { error: true };
  try { headhunters = await processDueHeadhunterMailJobs(25); } catch { console.error(JSON.stringify({ event: 'headhunter_mail_dispatch_failed' })); }
  try {
    const result = await dispatchNotifications();
    console.info(JSON.stringify({ event: 'project_mail_dispatch', ...result, headhunters }));
    return Response.json(result, { status: result.failed ? 503 : 200 });
  } catch (error) {
    // The scheduler also exists for the decision-mail outbox, so a digest that is switched off is a normal state, not a failure.
    if ((error as { message?: unknown } | null)?.message === 'NOTIFICATIONS_NOT_CONFIGURED') {
      console.info(JSON.stringify({ event: 'project_mail_dispatch', digest: 'off', headhunters }));
      return Response.json({ digest: 'off' });
    }
    console.info(JSON.stringify({ event: 'project_mail_dispatch_failed', headhunters }));
    return Response.json({ error: 'DELIVERY_UNAVAILABLE' }, { status: 503 });
  }
});

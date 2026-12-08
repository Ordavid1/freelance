import { revalidateTag } from 'next/cache';
import { firestore } from '@/lib/db/firestore';
import { logFailure } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';
import { handleReport, reportBodySchema } from '@/lib/external/report';
import { EXTERNAL_PROJECTS_TAG } from '@/lib/external/store';

export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'no-store' };

// Takedown, claim and correction reports. Open to guests (human check and per-address limits are declared in the
// registry) and deliberately NOT behind the `externalListings` switch: a takedown must work whatever the switch says.
export const POST = route('externalProject.report', { deferBudgets: true, body: { type: 'json', maxBytes: 4_096 } }, async ({ body, charge }) => {
  const parsed = reportBodySchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: 'הבקשה אינה תקינה.', code: 'INVALID' }, { status: 400, headers });
  // Budgets are spent only for a well-formed report, so typos and probes cannot use up a person's allowance.
  const limited = await charge();
  if (limited) return limited;
  try {
    // `expire: 0`: a removed listing must disappear from the next read, not after a stale-while-revalidate window.
    await handleReport(firestore(), parsed.data, { now: () => Date.now(), log: (event, fields, severity) => (severity === 'INFO' ? console.info(JSON.stringify({ severity, event, ...fields })) : logFailure(event, fields, severity)), revalidate: () => revalidateTag(EXTERNAL_PROJECTS_TAG, { expire: 0 }) });
  } catch {
    logFailure('external_report_failed');
    return Response.json({ error: 'לא הצלחנו לקבל את הדיווח כרגע. אפשר לנסות שוב.', code: 'UNAVAILABLE' }, { status: 503, headers });
  }
  return Response.json({ ok: true }, { headers });
});

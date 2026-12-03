import { checkIntegrations } from '@/lib/integrations/health';
import { logFailure } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

// Called daily by Cloud Scheduler. One ERROR line per integration whose configuration is missing, which the log-based alert emails.
export const POST = route('maintenance.integrations', {}, async () => {
  const checks = checkIntegrations();
  for (const check of checks) if (!check.ok) logFailure('integration_unconfigured', { flow: 'health_check', integration: check.id, missing: check.missing.join(',') });
  return Response.json({ ok: checks.every((check) => check.ok), checks }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
});

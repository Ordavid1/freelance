import { featureEnabled } from '@/lib/security/runtime-switch';
import { logFailure } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';
import { runDueSources } from '@/lib/external/run';
import { makeRunDeps } from '@/lib/external/wiring';

export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'no-store' };

// Cloud Scheduler entry for the external listings run. Dark until EXTERNAL_INGEST_SCHEDULER_EMAIL is set (503 from the
// registry), until `runtimeSwitches/externalListings` says `enabled: true`, and per source until `externalSources/<id>`
// says `enabled: true`. The answer carries counts only, never listing text.
export const POST = route('external.ingest', {}, async () => {
  if (!(await featureEnabled('externalListings'))) return Response.json({ skipped: 'switch-off' }, { headers });
  try {
    const sources = await runDueSources(await makeRunDeps());
    return Response.json({ sources }, { headers });
  } catch {
    logFailure('external_ingest_failed');
    return Response.json({ error: 'EXTERNAL_INGEST_UNAVAILABLE' }, { status: 503, headers });
  }
});

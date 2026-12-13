import { listExternalProjects } from '@/lib/db/external-projects';
import { logFailure } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'private, no-store' };

// The signed-in read of the external opportunities section. Free and ungated (no membership check). The reader answers an
// empty list while the `externalListings` switch is off or no source is live, so this route does not repeat those checks.
// Nothing about the listings is logged: a failure writes the event name only.
export const GET = route('externalProject.list', {}, async () => {
  try {
    const { items, sources } = await listExternalProjects();
    return Response.json({ items, sources }, { headers });
  } catch {
    logFailure('external_list_failed');
    return Response.json({ error: 'הרשימה אינה זמינה כרגע.', code: 'UNAVAILABLE' }, { status: 503, headers });
  }
});

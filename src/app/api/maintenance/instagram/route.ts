import { instagramCredentials } from '@/lib/instagram/config';
import { processDueInstagramPosts } from '@/lib/instagram/publish';
import { logFailure } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';
import { featureEnabled } from '@/lib/security/runtime-switch';

export const runtime = 'nodejs';

const headers = { 'Cache-Control': 'no-store' };

// Cloud Scheduler entry that publishes due Instagram posts (docs/instagram-autopost.md). Dark: 503 until
// INSTAGRAM_SCHEDULER_EMAIL (registry), INSTAGRAM_AUTOPOST_ENABLED=true and both credentials are set,
// or while runtimeSwitches/instagramAutopost says `enabled: false`. Counts only.
export const POST = route('instagram.publish', {}, async () => {
  const credentials = instagramCredentials();
  if (!credentials || !(await featureEnabled('instagramAutopost'))) return Response.json({ error: 'INSTAGRAM_NOT_CONFIGURED' }, { status: 503, headers });
  try {
    return Response.json(await processDueInstagramPosts(credentials), { headers });
  } catch {
    logFailure('instagram_sweep_failed');
    return Response.json({ error: 'INSTAGRAM_UNAVAILABLE' }, { status: 503, headers });
  }
});

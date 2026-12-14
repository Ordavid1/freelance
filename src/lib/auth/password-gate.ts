import 'server-only';
import { featureEnabled } from '@/lib/security/runtime-switch';

/** Gate of every email-and-password route: while `runtimeSwitches/passwordSignIn` is off (or missing) the route does not exist (404). */
export async function passwordSignInGate() {
  return await featureEnabled('passwordSignIn')
    ? { ok: true as const }
    : { ok: false as const, response: Response.json({ error: 'NOT_FOUND' }, { status: 404, headers: { 'Cache-Control': 'no-store' } }) };
}

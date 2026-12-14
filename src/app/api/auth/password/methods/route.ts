import { passwordSignInGate } from '@/lib/auth/password-gate';
import { noStore } from '@/lib/auth/password-request';
import { signInMethods } from '@/lib/auth/password-accounts';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';

// The sign-in methods of the caller's own account, for the "Sign-in methods" section of the settings page.
export const GET = route('auth.password.methods', { gate: passwordSignInGate }, async ({ user }) => {
  return Response.json(await signInMethods(user.uid), { headers: noStore });
});

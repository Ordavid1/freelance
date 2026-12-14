import 'server-only';
import type { UserRecord } from 'firebase-admin/auth';
import { adminAuth } from '@/lib/auth/firebase-admin';
import { seedContactName } from '@/lib/audience/signin-sync';
import { cleanNamePart } from '@/lib/audience/names';
import { ourActionLink, type ActionFlow, type ActionMode } from './action-links';
import { auditPasswordEvent } from './audit';
import { buildAuthMail, type AuthMailKind } from './auth-mail';
import { sendAuthMail } from './auth-mail-send';

// Server side of email-and-password sign-in: every operation that creates or changes a password account goes through here, so the
// routes stay thin and the rules (one account per email, mail from our domain, links to our page) live in one place.
//
// One account per email: an address that already has an account is never given a second one. A Google-only account gets the merge email
// (a one-time link that sets the password on the SAME uid); any existing password account, verified or not, gets a reset link and keeps its password.
//
// The mailbox owner, and nobody else, chooses the password (account pre-hijacking): sign-up collects names and email only, creates the account
// WITHOUT a password and unverified, and mails one "set your password" link (a password-reset link, shown by /auth/action as flow=signup).
// Redeeming it sets the chosen password, marks the address verified and revokes tokens, so proving the mailbox and choosing the password are one
// step. Nobody who lacks the mailbox can ever cause a password to exist on the account.

const GOOGLE = 'google.com';
const PASSWORD = 'password';
// Google's REST endpoint behind confirmPasswordReset. The Admin SDK has no call that redeems an emailed reset code, and the client SDK
// call cannot be policed by us, so the reset page posts the code to our route, which redeems it here.
const IDENTITY_TOOLKIT = 'https://identitytoolkit.googleapis.com/v1';

export type RegisterOutcome = 'check-email' | 'google-merge';

const hasProvider = (user: UserRecord, providerId: string) => user.providerData.some((provider) => provider.providerId === providerId);

export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  try {
    return await adminAuth().getUserByEmail(email);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'auth/user-not-found') return null;
    throw error;
  }
}

async function sendActionMail(kind: AuthMailKind, user: UserRecord & { email: string }, origin: string, audit: Parameters<typeof auditPasswordEvent>[0]): Promise<boolean> {
  const auth = adminAuth();
  const mode: ActionMode = 'resetPassword';
  const flow: ActionFlow | undefined = kind === 'googleMerge' ? 'merge' : kind === 'signUp' ? 'signup' : undefined;
  const link = ourActionLink(await auth.generatePasswordResetLink(user.email), origin, { expectedMode: mode, flow });
  const sent = await sendAuthMail(user.email, buildAuthMail(kind, link, user.displayName?.split(' ')[0]));
  if (sent) await auditPasswordEvent(audit, user.uid);
  return sent;
}

const mailable = (user: UserRecord): user is UserRecord & { email: string } => !user.disabled && typeof user.email === 'string' && user.email.length > 0;

export type RegisterInput = { email: string; firstName: string; lastName: string };

/**
 * Creates the account, or follows the one-account-per-email rule for an address that already has one. The caller has validated the input
 * (address syntax, names; there is no password at sign-up) and passed the human check and rate limits. A mail failure never changes the outcome.
 */
export async function registerPasswordAccount(input: RegisterInput, origin: string): Promise<RegisterOutcome> {
  const email = input.email.trim().toLowerCase();
  const firstName = cleanNamePart(input.firstName);
  const lastName = cleanNamePart(input.lastName);
  const displayName = [firstName, lastName].filter(Boolean).join(' ');
  const existing = await findUserByEmail(email);

  if (!existing) {
    // No password field at all: the account cannot be signed into until the mailbox owner redeems the emailed link and chooses one.
    const created = await adminAuth().createUser({ email, displayName, emailVerified: false, disabled: false });
    await auditPasswordEvent('auth.password.registered', created.uid);
    await seedContactName(created.uid, { firstName, lastName });
    if (mailable(created)) await sendActionMail('signUp', created, origin, 'auth.password.signup_mail_sent');
    return 'check-email';
  }
  if (!mailable(existing)) return 'check-email';

  // Google only, no password yet: the owner-approved merge. The same uid gets a password after the person proves the mailbox by link.
  if (hasProvider(existing, GOOGLE) && !hasProvider(existing, PASSWORD)) {
    await sendActionMail('googleMerge', existing, origin, 'auth.password.merge_mail_sent');
    return 'google-merge';
  }
  // An earlier sign-up whose link was never used (no sign-in method yet): the same link again, a fresh one. This is also how a lost mail is
  // resent, so there is no separate "resend" route; the per-mailbox mail limit applies as to every other mail.
  if (existing.providerData.length === 0) {
    await sendActionMail('signUp', existing, origin, 'auth.password.signup_mail_sent');
    return 'check-email';
  }
  // Any other existing password account, verified or not: its credentials are NEVER touched by a sign-up (the caller has not proven the
  // mailbox, and a verification could land between lookup and write). The mail carries a reset link only the mailbox owner can use; redeeming
  // it also verifies the address. The answer is the same as for a new address.
  await sendActionMail('resetPassword', existing, origin, 'auth.password.reset_mail_sent');
  return 'check-email';
}

/** "Forgot password": works for password accounts, and for Google-only ones (the link then adds the password, shown as a merge). */
export async function requestPasswordReset(emailInput: string, origin: string): Promise<void> {
  const user = await findUserByEmail(emailInput.trim().toLowerCase());
  if (!user || !mailable(user)) return;
  const googleOnly = hasProvider(user, GOOGLE) && !hasProvider(user, PASSWORD);
  // An unfinished sign-up (no sign-in method yet) gets the sign-up link, so the page welcomes and signs the person in afterwards.
  if (user.providerData.length === 0) await sendActionMail('signUp', user, origin, 'auth.password.signup_mail_sent');
  else await sendActionMail(googleOnly ? 'googleMerge' : 'resetPassword', user, origin, googleOnly ? 'auth.password.merge_mail_sent' : 'auth.password.reset_mail_sent');
}

export type ResetResult = { ok: true } | { ok: false; reason: 'invalid-code' | 'weak-password' | 'unavailable' };

/**
 * Redeems an emailed reset code with the new password (already checked against the policy by the caller), then ends every other sign-in
 * of the account: the refresh tokens are revoked, which also invalidates its session cookies. Redeeming the code proves the mailbox, so
 * the address is marked verified (a Google-only account gains its password here).
 */
export async function confirmPasswordReset(oobCode: string, newPassword: string): Promise<ResetResult> {
  const apiKey = process.env.FIREBASE_WEB_API_KEY?.trim();
  if (!apiKey) return { ok: false, reason: 'unavailable' };
  let email: string;
  try {
    const response = await fetch(`${IDENTITY_TOOLKIT}/accounts:resetPassword?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oobCode, newPassword }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json().catch(() => ({})) as { email?: unknown; error?: { message?: unknown } };
    if (!response.ok) {
      const code = String(data.error?.message ?? '');
      if (/WEAK_PASSWORD/.test(code)) return { ok: false, reason: 'weak-password' };
      return { ok: false, reason: /OOB_CODE|INVALID_|EXPIRED/.test(code) ? 'invalid-code' : 'unavailable' };
    }
    if (typeof data.email !== 'string') return { ok: false, reason: 'unavailable' };
    email = data.email;
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
  const user = await findUserByEmail(email.toLowerCase());
  if (!user) return { ok: true };
  if (!user.emailVerified) await adminAuth().updateUser(user.uid, { emailVerified: true });
  await adminAuth().revokeRefreshTokens(user.uid);
  await auditPasswordEvent('auth.password.reset', user.uid);
  return { ok: true };
}

/** Methods the account currently has, for the settings screen. */
export async function signInMethods(uid: string): Promise<{ google: boolean; password: boolean }> {
  const user = await adminAuth().getUser(uid);
  return { google: hasProvider(user, GOOGLE), password: hasProvider(user, PASSWORD) };
}

/** Ends every other sign-in of the account after its password changed (refresh tokens revoked; session cookies stop verifying). */
export async function endOtherSessions(uid: string): Promise<void> {
  await adminAuth().revokeRefreshTokens(uid);
  await auditPasswordEvent('auth.password.changed', uid);
}

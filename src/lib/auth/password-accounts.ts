import 'server-only';
import type { UserRecord } from 'firebase-admin/auth';
import { adminAuth } from '@/lib/auth/firebase-admin';
import { seedContactName } from '@/lib/audience/signin-sync';
import { cleanNamePart } from '@/lib/audience/names';
import { ourActionLink, type ActionFlow, type ActionMode } from './action-links';
import { auditPasswordEvent } from './audit';
import { buildAuthMail, type AuthMailKind } from './auth-mail';
import { sendAuthMail } from './auth-mail-send';
import { errorMessage, logFailure } from '@/lib/observability/failure-log';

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

export type ResetResult =
  | { ok: true; firstSignUp: boolean; verified: boolean; sessionsEnded: boolean }
  | { ok: false; reason: 'invalid-code' | 'weak-password' | 'unavailable' };

type ToolkitAnswer = { ok: true; email: string } | { ok: false; reason: 'invalid-code' | 'weak-password' | 'unavailable' };

// One accounts:resetPassword call. With only the code it merely looks the code up (the email it belongs to) and spends nothing; with a
// new password it redeems the code.
async function resetPasswordCall(apiKey: string, payload: { oobCode: string; newPassword?: string }): Promise<ToolkitAnswer> {
  try {
    const response = await fetch(`${IDENTITY_TOOLKIT}/accounts:resetPassword?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json().catch(() => ({})) as { email?: unknown; error?: { message?: unknown } };
    if (!response.ok) {
      const code = String(data.error?.message ?? '');
      if (/WEAK_PASSWORD/.test(code)) return { ok: false, reason: 'weak-password' };
      return { ok: false, reason: /OOB_CODE|INVALID_|EXPIRED/.test(code) ? 'invalid-code' : 'unavailable' };
    }
    if (typeof data.email !== 'string') return { ok: false, reason: 'unavailable' };
    return { ok: true, email: data.email };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

// Runs one step of the post-redemption tail; a failure is logged with its stage and reported as false, never thrown.
async function tailStep(stage: string, step: () => Promise<unknown>): Promise<boolean> {
  try { await step(); return true; } catch (error) {
    logFailure('password_reset_tail_failed', { stage, message: errorMessage(error) });
    return false;
  }
}

/**
 * Redeems an emailed reset code with the new password (already checked against the policy by the caller), then ends every other sign-in
 * of the account: the refresh tokens are revoked, which also invalidates its session cookies. Redeeming the code proves the mailbox, so
 * the address is marked verified (a Google-only account gains its password here).
 *
 * Once the code is spent the password IS saved, so nothing after that point may throw: each tail step is logged by stage and reported in
 * the result (`verified`: the address could be marked verified, after one retry; `sessionsEnded`: other sign-ins were revoked), and the
 * route turns that into a clear message. `firstSignUp` is true when the account had no sign-in method (so no password provider) before this reset (read before
 * the code is spent, because redeeming it adds the provider); it is the server's word for GA4 `sign_up`.
 */
export async function confirmPasswordReset(oobCode: string, newPassword: string): Promise<ResetResult> {
  const apiKey = process.env.FIREBASE_WEB_API_KEY?.trim();
  if (!apiKey) return { ok: false, reason: 'unavailable' };
  // Look the code up first (spends nothing) to learn the account before the reset adds its password provider.
  const lookup = await resetPasswordCall(apiKey, { oobCode });
  if (!lookup.ok) return lookup;
  let user: UserRecord | null = null;
  let lookedUp = true;
  try { user = await findUserByEmail(lookup.email.toLowerCase()); } catch (error) {
    lookedUp = false;
    logFailure('password_reset_tail_failed', { stage: 'find_user_before', message: errorMessage(error) });
  }
  // A sign-up account has no sign-in method at all yet; a Google-only account gaining a password is a merge, not a new account.
  const firstSignUp = !!user && user.providerData.length === 0;
  const redeemed = await resetPasswordCall(apiKey, { oobCode, newPassword });
  if (!redeemed.ok) return redeemed;

  // The code is spent: the password is saved. From here on, report instead of throwing.
  if (!user && !lookedUp) {
    try { user = await findUserByEmail(redeemed.email.toLowerCase()); } catch (error) {
      logFailure('password_reset_tail_failed', { stage: 'find_user', message: errorMessage(error) });
      return { ok: true, firstSignUp: false, verified: false, sessionsEnded: false };
    }
  }
  if (!user) return { ok: true, firstSignUp: false, verified: true, sessionsEnded: true };
  const uid = user.uid;
  let verified = user.emailVerified;
  if (!verified) {
    verified = await tailStep('verify_email', () => adminAuth().updateUser(uid, { emailVerified: true }))
      || await tailStep('verify_email_retry', () => adminAuth().updateUser(uid, { emailVerified: true }));
  }
  const sessionsEnded = await tailStep('end_sessions', () => adminAuth().revokeRefreshTokens(uid));
  await tailStep('audit', () => auditPasswordEvent('auth.password.reset', uid));
  return { ok: true, firstSignUp, verified, sessionsEnded };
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

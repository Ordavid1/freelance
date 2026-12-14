// The sign-in providers a site session may be built from, in ONE place. The session route (POST and GET) and getCurrentUser()
// all decide through `acceptedSignIn`, so adding or removing a provider is a change to this file only.
//
// Pure on purpose (no server-only imports): the same list is read by tests and by every transport.

export const SESSION_SIGN_IN_PROVIDERS = ['google.com', 'password'] as const;
export type SessionSignInProvider = (typeof SESSION_SIGN_IN_PROVIDERS)[number];

/** The provider that produced a verified Firebase ID token or session cookie, or null when it is not one the site accepts. */
export function sessionSignInProvider(token: { firebase?: { sign_in_provider?: unknown } } | null | undefined): SessionSignInProvider | null {
  const provider = token?.firebase?.sign_in_provider;
  return SESSION_SIGN_IN_PROVIDERS.find((accepted) => accepted === provider) ?? null;
}

/**
 * Whether a verified token may open or keep a site session. Google asserts its own addresses are verified, but a password account is
 * only as trustworthy as the mailbox check, so BOTH providers need `email_verified`; the password provider can never skip it.
 */
export function acceptedSignIn(token: { email_verified?: unknown; firebase?: { sign_in_provider?: unknown } } | null | undefined): boolean {
  return sessionSignInProvider(token) !== null && token?.email_verified === true;
}

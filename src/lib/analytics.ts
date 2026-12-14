export const MEASUREMENT_ID = 'G-CM5KEE7G13';
type EventParameters = Record<string, string | number | boolean>;

function pushEvent(name: string, parameters: Record<string, unknown>) {
  const target = window as Window & { dataLayer?: unknown[] };
  target.dataLayer = target.dataLayer || [];
  // Google tag consumes argument objects, including events queued before it loads.
  function gtag(..._args: unknown[]) { target.dataLayer!.push(arguments); }
  gtag('event', name, { ...parameters, send_to: MEASUREMENT_ID });
}

export function trackEvent(name: string, parameters: EventParameters = {}) {
  if (typeof window === 'undefined') return;
  pushEvent(name, parameters);
}

/**
 * trackEvent for an event that is followed straight away by a full page load (a reload or location.assign), which
 * would otherwise unload the page before Google's tag sends the hit. Resolves when the tag reports the event sent
 * (event_callback), or after `timeoutMs` when the tag is blocked, missing or slow, so the navigation never hangs.
 */
export function trackEventBeforeNavigation(name: string, parameters: EventParameters = {}, timeoutMs = 1000): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; resolve(); } };
    window.setTimeout(done, timeoutMs);
    pushEvent(name, { ...parameters, event_callback: done, event_timeout: timeoutMs });
  });
}

const PENDING_SIGN_UP_KEY = 'fp-pending-sign-up-uid';

function pendingSignUpUid(): string | null {
  try { return window.localStorage.getItem(PENDING_SIGN_UP_KEY); } catch { return null; }
}

function setPendingSignUpUid(uid: string | null) {
  try {
    if (uid) window.localStorage.setItem(PENDING_SIGN_UP_KEY, uid);
    else window.localStorage.removeItem(PENDING_SIGN_UP_KEY);
  } catch { /* storage blocked: the sign-up is then only counted when the first attempt succeeds */ }
}

/**
 * Call right after Firebase signs the visitor in, before the site's own session is set up. Firebase reports
 * `isNewUser` only on the one sign-in that created the account, so when session setup then fails, a retry would see an
 * existing account and report a login. The account's uid is remembered until the sign-up has been reported, and this
 * returns whether the sign-in should count as a sign-up (new now, or created by an earlier attempt that never finished).
 */
export function beginGoogleSignIn(uid: string, isNewUser: boolean): boolean {
  if (typeof window === 'undefined') return isNewUser;
  if (isNewUser) setPendingSignUpUid(uid);
  return isNewUser || pendingSignUpUid() === uid;
}

/**
 * GA4's recommended sign_up / login events for a completed Google sign-in (the session cookie is already set).
 * `isNewUser` is the value `beginGoogleSignIn` returned: true for the sign-in that created the account, including a
 * retry after a failed session setup, so sign_up counts new accounts once and can be imported into Google Ads as a
 * conversion. The pending marker is cleared here, so a later sign-in on the same account is a login.
 */
export function trackGoogleSignIn(isNewUser: boolean, uid?: string): Promise<void> {
  if (typeof window !== 'undefined' && uid && pendingSignUpUid() === uid) setPendingSignUpUid(null);
  return trackEventBeforeNavigation(isNewUser ? 'sign_up' : 'login', { method: 'Google' });
}

/** GA4 `sign_up` for a password account that just chose its password from the emailed sign-up link (the mailbox is proven, the account is usable). Fires once per account, on /auth/action. */
export function trackPasswordSignUp() {
  trackEvent('sign_up', { method: 'password' });
}

/** GA4 `login` for a completed password sign-in (the session cookie is already set), held until the hit is sent because a page load follows. */
export function trackPasswordLogin(): Promise<void> {
  return trackEventBeforeNavigation('login', { method: 'password' });
}

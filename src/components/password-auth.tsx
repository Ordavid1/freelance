'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AuthCredential } from '@firebase/auth';
import { trackPasswordLogin, trackPasswordSignUp } from '@/lib/analytics';
import { createSiteSession, postPasswordApi } from '@/lib/auth/client-session';
import { getClientAuth } from '@/lib/auth/firebase-client';
import { passwordCopy as copy } from '@/lib/auth/password-copy';
import { checkPassword } from '@/lib/auth/password-policy';
import { humanCheckHeaders } from '@/lib/security/human-token-client';
import { PasswordRules } from './password-rules';
import styles from './password-auth.module.css';

type Mode = 'signin' | 'signup' | 'forgot';
type Loaded = Awaited<ReturnType<typeof load>>;

async function load() {
  const [sdk, client] = await Promise.all([import('@firebase/auth'), getClientAuth()]);
  await sdk.setPersistence(client.auth, client.persistence);
  return { sdk, auth: client.auth };
}

const code = (error: unknown) => String((error as { code?: unknown } | null)?.code ?? '');
const nameParts = (profile: Record<string, unknown> | null | undefined) => {
  const part = (value: unknown) => (typeof value === 'string' ? value.slice(0, 100) : undefined);
  return { givenName: part(profile?.given_name), familyName: part(profile?.family_name) };
};

/**
 * Email and password, below "or with email": sign in, create account, forgot password, plus the optional Google shortcut that connects a
 * password to an account that already signs in with Google. Nothing here says whether an address is registered, except the single
 * owner-approved notice when the sign-up address already has a Google-only account (the server answers `google-merge`).
 *
 * `onSignedIn` runs after the site session is set (a redirect on the sign-in page, a reload in the header).
 * `pendingGoogle`: a Google credential that failed to sign in because the address already has a password; it is linked after the password sign-in.
 */
export function PasswordAuth({ onSignedIn, pendingGoogle, initialEmail = '' }: { onSignedIn: () => void; pendingGoogle?: AuthCredential | null; initialEmail?: string }) {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [unverified, setUnverified] = useState(false);
  const [googleMerge, setGoogleMerge] = useState(false);
  const [merged, setMerged] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const loading = useRef<Promise<void> | null>(null);

  // The SDK is fetched ahead of the click so the Google popup can open synchronously inside it (browsers block popups opened after an await).
  useEffect(() => {
    loading.current ??= load().then(setLoaded).catch(() => { loading.current = null; });
  }, []);

  function switchMode(next: Mode) { setMode(next); setError(''); setNotice(''); setUnverified(false); setGoogleMerge(false); }

  async function finish(user: Parameters<typeof createSiteSession>[0], profile?: Parameters<typeof createSiteSession>[1]) {
    if (!loaded) throw new Error(copy.genericFailure);
    await createSiteSession(user, profile);
    await loaded.sdk.signOut(loaded.auth);
    await trackPasswordLogin();
  }

  async function signIn(event: FormEvent) {
    event.preventDefault();
    if (!loaded) return;
    setBusy(true); setError(''); setNotice(''); setUnverified(false);
    try {
      const { sdk, auth } = loaded;
      const credential = await sdk.signInWithEmailAndPassword(auth, email.trim(), password);
      if (!credential.user.emailVerified) { await sdk.signOut(auth); setUnverified(true); return; }
      if (pendingGoogle) await sdk.linkWithCredential(credential.user, pendingGoogle);
      await finish(credential.user);
      onSignedIn();
    } catch (cause) {
      // The same message for a wrong password and an unknown address.
      setError(code(cause) === 'auth/too-many-requests' ? copy.tooManyAttempts : code(cause) === 'auth/network-request-failed' ? copy.genericFailure : copy.signInFailed);
    } finally { setBusy(false); }
  }

  async function signUp(event: FormEvent) {
    event.preventDefault();
    if (!checkPassword(password).valid) { setError(copy.passwordInvalid); return; }
    setBusy(true); setError(''); setNotice(''); setGoogleMerge(false);
    try {
      const { ok, status, data } = await postPasswordApi('/api/auth/password/register', { email, password, firstName, lastName }, await humanCheckHeaders('auth_register'));
      if (!ok) { setError(status === 429 ? copy.tooManyAttempts : String(data.error || copy.genericFailure)); return; }
      if (data.result === 'google-merge') { setGoogleMerge(true); setNotice(copy.googleMergeNotice); return; }
      trackPasswordSignUp();
      setNotice(copy.checkYourEmail);
    } catch { setError(copy.genericFailure); }
    finally { setBusy(false); }
  }

  async function requestReset(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const { ok, status, data } = await postPasswordApi('/api/auth/password/reset-request', { email }, await humanCheckHeaders('auth_password_reset'));
      if (ok) setNotice(copy.resetRequested); else setError(status === 429 ? copy.tooManyAttempts : String(data.error || copy.genericFailure));
    } catch { setError(copy.genericFailure); }
    finally { setBusy(false); }
  }

  async function resendVerification() {
    setBusy(true); setError('');
    try {
      const { ok, status } = await postPasswordApi('/api/auth/password/resend-verification', { email }, await humanCheckHeaders('auth_resend_verification'));
      if (ok) setNotice(copy.verificationResent); else setError(status === 429 ? copy.tooManyAttempts : copy.genericFailure);
    } catch { setError(copy.genericFailure); }
    finally { setBusy(false); }
  }

  // One Google popup proves the mailbox, then the typed password is attached to that same account. The popup opens synchronously.
  function connectWithGoogle() {
    setError('');
    if (!loaded) return;
    if (!email.trim() || !checkPassword(password).valid) { setError(copy.googleNeedsFormFirst); return; }
    const { sdk, auth } = loaded;
    let popup: ReturnType<typeof sdk.signInWithPopup>;
    try { popup = sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider()); } catch { setError(copy.genericFailure); return; }
    setBusy(true);
    void (async () => {
      try {
        const credential = await popup;
        const user = credential.user;
        if (user.email?.toLowerCase() !== email.trim().toLowerCase()) { await sdk.signOut(auth); setError(copy.googleEmailMismatch); return; }
        try { await sdk.linkWithCredential(user, sdk.EmailAuthProvider.credential(email.trim(), password)); }
        catch (cause) { if (code(cause) !== 'auth/provider-already-linked') throw cause; }
        await createSiteSession(user, nameParts(sdk.getAdditionalUserInfo(credential)?.profile));
        // The report is best effort: the account is already connected and signed in.
        await postPasswordApi('/api/auth/password/updated', { change: 'added', idToken: await user.getIdToken(true) }).catch(() => {});
        await sdk.signOut(auth);
        await trackPasswordLogin();
        setMerged(true);
      } catch (cause) {
        await sdk.signOut(auth).catch(() => {});
        setError(code(cause) === 'auth/popup-closed-by-user' || code(cause) === 'auth/cancelled-popup-request' ? '' : code(cause) === 'auth/email-already-in-use' || code(cause) === 'auth/credential-already-in-use' ? copy.accountExistsWithPassword : copy.genericFailure);
      } finally { setBusy(false); }
    })();
  }

  if (merged) return <div>
    <p className={styles.note} role="status">{copy.mergedNote}</p>
    <button type="button" className="button signin-submit" onClick={onSignedIn}>{copy.continue}</button>
  </div>;

  const disabled = busy || !loaded;
  const emailField = <label className={styles.field}>{copy.fields.email}<input type="email" name="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></label>;
  const failure = error && <p className={styles.fail} role="alert">{error}</p>;
  const status = notice && <p className="signin-notice" role="status">{notice}</p>;

  if (mode === 'forgot') return <form onSubmit={requestReset}>
    {emailField}
    <button type="submit" className="button signin-submit" disabled={disabled}>{busy ? copy.submit.busy : copy.submit.sendReset}</button>
    {status}{failure}
    <div className={styles.links}><button type="button" className={styles.link} onClick={() => switchMode('signin')}>{copy.backToSignIn}</button></div>
  </form>;

  if (mode === 'signup') return <div>
    <form onSubmit={signUp}>
      <div className={styles.row}>
        <label className={styles.field}>{copy.fields.firstName}<input name="given-name" autoComplete="given-name" required maxLength={100} value={firstName} onChange={(event) => setFirstName(event.target.value)} /></label>
        <label className={styles.field}>{copy.fields.lastName}<input name="family-name" autoComplete="family-name" required maxLength={100} value={lastName} onChange={(event) => setLastName(event.target.value)} /></label>
      </div>
      {emailField}
      <label className={styles.field}>{copy.fields.password}<input type="password" name="new-password" autoComplete="new-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} aria-describedby="signup-rules-heading" /></label>
      <PasswordRules password={password} id="signup-rules" />
      <button type="submit" className="button signin-submit" disabled={disabled}>{busy ? copy.submit.busy : copy.submit.signUp}</button>
      {status}{failure}
    </form>
    <div className={styles.googleBox}>
      {googleMerge && <p>{copy.googleMergeNoticeNext}</p>}
      {!googleMerge && <><strong>{copy.alreadyGoogleHeading}</strong><p>{copy.alreadyGoogleBody}</p></>}
      <button type="button" className={styles.secondary} disabled={disabled} onClick={connectWithGoogle}>{copy.connectWithGoogleNow}</button>
    </div>
    <div className={styles.links}><button type="button" className={styles.link} onClick={() => switchMode('signin')}>{copy.backToSignIn}</button></div>
  </div>;

  return <div>
    {pendingGoogle && <p className="signin-notice" role="status">{copy.accountExistsWithPassword}</p>}
    <form onSubmit={signIn}>
      {emailField}
      <label className={styles.field}>{copy.fields.password}<input type="password" name="current-password" autoComplete="current-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      <button type="submit" className="button signin-submit" disabled={disabled}>{busy ? copy.submit.busy : copy.submit.signIn}</button>
      {status}{failure}
      {unverified && <><p className="signin-notice" role="status">{copy.notVerified}</p><button type="button" className={styles.link} disabled={busy} onClick={resendVerification}>{copy.resendVerification}</button></>}
    </form>
    <div className={styles.links}>
      <button type="button" className={styles.link} onClick={() => switchMode('signup')}>{copy.tabSignUp}</button>
      <button type="button" className={styles.link} onClick={() => switchMode('forgot')}>{copy.forgotPassword}</button>
    </div>
  </div>;
}

'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { AuthCredential } from '@firebase/auth';
import { trackPasswordLogin } from '@/lib/analytics';
import { createSiteSession, postPasswordApi } from '@/lib/auth/client-session';
import { getClientAuth } from '@/lib/auth/firebase-client';
import { passwordCopy as copy } from '@/lib/auth/password-copy';
import { humanCheckHeaders } from '@/lib/security/human-token-client';
import styles from './password-auth.module.css';

type Mode = 'signin' | 'signup' | 'forgot';
type Loaded = Awaited<ReturnType<typeof load>>;

async function load() {
  const [sdk, client] = await Promise.all([import('@firebase/auth'), getClientAuth()]);
  await sdk.setPersistence(client.auth, client.persistence);
  return { sdk, auth: client.auth };
}

const code = (error: unknown) => String((error as { code?: unknown } | null)?.code ?? '');

/**
 * Email and password, below "or with email": sign in, create account, forgot password. Sign-up asks for names and email only: the password
 * is chosen on /auth/action after the person opens the emailed link, so nobody can pick a password for a mailbox they do not own.
 * Nothing here says whether an address is registered, except the single owner-approved notice when the sign-up address already has a
 * Google-only account (the server answers `google-merge`).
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
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const loading = useRef<Promise<void> | null>(null);
  const ids = useId();
  const tabRefs = useRef<Record<'signin' | 'signup', HTMLButtonElement | null>>({ signin: null, signup: null });

  // The SDK is fetched ahead of the click, so signing in does not wait for it.
  useEffect(() => {
    loading.current ??= load().then(setLoaded).catch(() => { loading.current = null; });
  }, []);

  function switchMode(next: Mode) { setMode(next); setError(''); setNotice(''); setUnverified(false); }

  async function finish(user: Parameters<typeof createSiteSession>[0]) {
    if (!loaded) throw new Error(copy.genericFailure);
    await createSiteSession(user);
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
    setBusy(true); setError(''); setNotice('');
    try {
      const { ok, status, data } = await postPasswordApi('/api/auth/password/register', { email, firstName, lastName }, await humanCheckHeaders('auth_register'));
      if (!ok) { setError(status === 429 ? copy.tooManyAttempts : String(data.error || copy.genericFailure)); return; }
      if (data.result === 'google-merge') { setNotice(copy.googleMergeNotice); return; }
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

  // Sign in | create account: an equal-width segmented control above the fields (roving tabindex, arrow keys switch and move focus).
  function onTabKey(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next: 'signin' | 'signup' = event.key === 'Home' ? 'signin' : event.key === 'End' ? 'signup' : mode === 'signin' ? 'signup' : 'signin';
    switchMode(next);
    tabRefs.current[next]?.focus();
  }
  const tabButton = (id: 'signin' | 'signup', label: string) => <button type="button" role="tab" id={`${ids}-${id}`} aria-selected={mode === id} aria-controls={`${ids}-panel`} tabIndex={mode === id ? 0 : -1} ref={(node) => { tabRefs.current[id] = node; }} className={`${styles.tab} ${mode === id ? styles.tabOn : ''}`} onClick={() => switchMode(id)}>{label}</button>;
  const tabs = <div className={styles.tabs} role="tablist" aria-label={copy.tabsLabel} onKeyDown={onTabKey}>{tabButton('signin', copy.modeSignIn)}{tabButton('signup', copy.modeSignUp)}</div>;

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
    {tabs}
    <div role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-signup`}>
    <form onSubmit={signUp}>
      <div className={styles.row}>
        <label className={styles.field}>{copy.fields.firstName}<input name="given-name" autoComplete="given-name" required maxLength={100} value={firstName} onChange={(event) => setFirstName(event.target.value)} /></label>
        <label className={styles.field}>{copy.fields.lastName}<input name="family-name" autoComplete="family-name" required maxLength={100} value={lastName} onChange={(event) => setLastName(event.target.value)} /></label>
      </div>
      {emailField}
      <button type="submit" className="button signin-submit" disabled={disabled}>{busy ? copy.submit.busy : copy.submit.signUp}</button>
      {status}{failure}
    </form>
    </div>
  </div>;

  return <div>
    {tabs}
    {pendingGoogle && <p className="signin-notice" role="status">{copy.accountExistsWithPassword}</p>}
    <div role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-signin`}>
    <form onSubmit={signIn}>
      {emailField}
      <label className={styles.field}>{copy.fields.password}<input type="password" name="current-password" autoComplete="current-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      <button type="submit" className="button signin-submit" disabled={disabled}>{busy ? copy.submit.busy : copy.submit.signIn}</button>
      {status}{failure}
      {unverified && <p className="signin-notice" role="status">{copy.notVerified}</p>}
    </form>
    <div className={styles.links}><button type="button" className={styles.link} onClick={() => switchMode('forgot')}>{copy.forgotPassword}</button></div>
    </div>
  </div>;
}

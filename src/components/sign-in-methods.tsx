'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createSiteSession, reportPasswordUpdated } from '@/lib/auth/client-session';
import { getClientAuth } from '@/lib/auth/firebase-client';
import { passwordCopy as copy } from '@/lib/auth/password-copy';
import { checkPassword } from '@/lib/auth/password-policy';
import { PasswordRules } from './password-rules';
import { useViewer } from './viewer-context';
import styles from './password-auth.module.css';
import panel from './connected-apps.module.css';

type Methods = { google: boolean; password: boolean };
type Loaded = Awaited<ReturnType<typeof load>>;

async function load() {
  const [sdk, client] = await Promise.all([import('@firebase/auth'), getClientAuth()]);
  await sdk.setPersistence(client.auth, client.persistence);
  return { sdk, auth: client.auth };
}

/**
 * "Sign-in methods" of the account (settings). Nothing renders while email-and-password sign-in is switched off: the methods endpoint then
 * answers 404. "Add password" asks for a fresh Google sign-in, then attaches the password to the same account; "Change password" asks for
 * the current password, then the server ends every other sign-in and this browser signs in again with the new one.
 */
export function SignInMethods() {
  const viewer = useViewer();
  const [methods, setMethods] = useState<Methods | null>(null);
  const [form, setForm] = useState<'add' | 'change' | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const loading = useRef(false);

  async function refresh() {
    const response = await fetch('/api/auth/password/methods', { cache: 'no-store' });
    if (response.ok) setMethods(await response.json());
  }
  useEffect(() => {
    if (viewer.status !== 'signed-in') return;
    refresh().catch(() => {});
  }, [viewer.status]);
  // Loaded ahead of the click so the Google popup opens synchronously inside the submit handler.
  useEffect(() => {
    if (!methods || loading.current) return;
    loading.current = true;
    load().then(setLoaded).catch(() => { loading.current = false; });
  }, [methods]);

  if (viewer.status !== 'signed-in' || methods === null) return null;
  const email = viewer.user.email ?? '';

  function open(which: 'add' | 'change') { setForm(which); setError(''); setDone(''); setCurrent(''); setNext(''); }

  function addPassword(event: FormEvent) {
    event.preventDefault();
    if (!loaded) return;
    if (!checkPassword(next).valid) { setError(copy.passwordInvalid); return; }
    const { sdk, auth } = loaded;
    let popup: ReturnType<typeof sdk.signInWithPopup>;
    try { popup = sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider()); } catch { setError(copy.genericFailure); return; }
    setBusy(true); setError('');
    void (async () => {
      try {
        const { user } = await popup;
        if (user.uid !== viewer.user!.uid) throw new Error('ACCOUNT_MISMATCH');
        await sdk.linkWithCredential(user, sdk.EmailAuthProvider.credential(email, next));
        // The password is linked already; the report only records it (nothing is ended for an added password), so a failure is not shown.
        await reportPasswordUpdated('added', user);
        await sdk.signOut(auth);
        setForm(null); setDone(copy.methods.added); await refresh();
      } catch (cause) {
        await sdk.signOut(auth).catch(() => {});
        const code = String((cause as { code?: unknown } | null)?.code ?? '');
        setError(code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' ? '' : copy.genericFailure);
      } finally { setBusy(false); setNext(''); }
    })();
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    if (!loaded) return;
    if (!checkPassword(next).valid) { setError(copy.passwordInvalid); return; }
    const { sdk, auth } = loaded;
    setBusy(true); setError('');
    try {
      // The browser keeps no Firebase session, so "confirm it is you" is a sign-in with the current password.
      const { user } = await sdk.signInWithEmailAndPassword(auth, email, current);
      await sdk.updatePassword(user, next);
      // Ordering matters. Changing the password already invalidated every session cookie of the account, this browser's included, and
      // /api/auth/password/updated is cookie-authenticated. So: (1) sign in with the new password and replace this browser's cookie, (2) report
      // the change, which revokes the refresh tokens and ends all other sign-ins, (3) only if that succeeded (it also killed the cookie from
      // step 1) sign in once more for a cookie minted after the revocation. If the report fails twice the step-1 cookie stays valid, the person
      // stays signed in, and we warn that other devices may still be signed in.
      const again = await sdk.signInWithEmailAndPassword(auth, email, next);
      await createSiteSession(again.user);
      const othersEnded = await reportPasswordUpdated('changed', again.user);
      if (othersEnded) await createSiteSession((await sdk.signInWithEmailAndPassword(auth, email, next)).user);
      await sdk.signOut(auth);
      setForm(null);
      if (othersEnded) setDone(copy.methods.changed); else setError(copy.methods.changedOthersNotEnded);
    } catch (cause) {
      await sdk.signOut(auth).catch(() => {});
      const code = String((cause as { code?: unknown } | null)?.code ?? '');
      setError(code === 'auth/invalid-credential' || code === 'auth/wrong-password' ? copy.methods.reauthFailed : code === 'auth/too-many-requests' ? copy.tooManyAttempts : copy.genericFailure);
    } finally { setBusy(false); setCurrent(''); setNext(''); }
  }

  return <section className={panel.panel} aria-labelledby="sign-in-methods-title">
    <h2 id="sign-in-methods-title">{copy.methods.heading}</h2>
    <ul className={panel.list}>
      <li className={panel.item}><span className={panel.name}>{copy.methods.google}<small className={panel.meta}>{methods.google ? copy.methods.on : copy.methods.off}</small></span></li>
      <li className={panel.item}><span className={panel.name}>{copy.methods.password}<small className={panel.meta}>{methods.password ? copy.methods.on : copy.methods.off}</small></span>
        {methods.password
          ? <button type="button" className={panel.disconnect} disabled={busy} onClick={() => open('change')}>{copy.methods.changePassword}</button>
          : methods.google && <button type="button" className={panel.disconnect} disabled={busy} onClick={() => open('add')}>{copy.methods.addPassword}</button>}
      </li>
    </ul>
    {form === 'add' && <form onSubmit={addPassword}>
      <p>{copy.methods.addPasswordHelp}</p>
      <label className={styles.field}>{copy.fields.newPassword}<input type="password" autoComplete="new-password" required maxLength={128} value={next} onChange={(event) => setNext(event.target.value)} /></label>
      <PasswordRules password={next} id="add-rules" />
      <button type="submit" className="button" disabled={busy || !loaded}>{busy ? copy.submit.busy : copy.methods.addPassword}</button>
    </form>}
    {form === 'change' && <form onSubmit={changePassword}>
      <label className={styles.field}>{copy.fields.currentPassword}<input type="password" autoComplete="current-password" required maxLength={128} value={current} onChange={(event) => setCurrent(event.target.value)} /></label>
      <label className={styles.field}>{copy.fields.newPassword}<input type="password" autoComplete="new-password" required maxLength={128} value={next} onChange={(event) => setNext(event.target.value)} /></label>
      <PasswordRules password={next} id="change-rules" />
      <button type="submit" className="button" disabled={busy || !loaded}>{busy ? copy.submit.busy : copy.methods.changePassword}</button>
    </form>}
    {error && <p className={panel.error} role="alert">{error}</p>}
    {done && <p className={styles.note} role="status">{done}</p>}
  </section>;
}

'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { trackPasswordLogin, trackPasswordSignUp } from '@/lib/analytics';
import { createSiteSession, postPasswordApi } from '@/lib/auth/client-session';
import { getClientAuth } from '@/lib/auth/firebase-client';
import { isActionMode, isOobCode } from '@/lib/auth/action-links';
import { passwordCopy as copy } from '@/lib/auth/password-copy';
import { checkPassword } from '@/lib/auth/password-policy';
import { PasswordRules } from './password-rules';
import styles from './password-auth.module.css';

type State =
  | { step: 'checking' }
  | { step: 'invalid' }
  | { step: 'reset'; email: string }
  | { step: 'signing-in' }
  | { step: 'done'; signInFailed?: boolean; notice?: string };

/**
 * Handles the one kind of link we email: a password-reset code (`resetPassword`: verifyPasswordResetCode, then the new password goes to our
 * server, which checks the policy, redeems the code, verifies the address and ends the account's other sign-ins). The `flow` says what the link is for:
 * - `signup`: a new account that has no password yet. Choosing one here proves the mailbox AND sets the password, then the person is signed in
 *   (password sign-in, site session) and GA4 `sign_up` fires only when the server says the account had no password before (`firstSignUp`; the
 *   query param is just a display hint), `login` otherwise. Nobody but the mailbox owner can ever choose the password.
 * - `merge`: the Google-account merge; the same step, followed by the merge note.
 * - none: a plain password reset.
 */
export function ActionHandler({ mode, oobCode, flow }: { mode: string; oobCode: string; flow: string }) {
  const [state, setState] = useState<State>({ step: 'checking' });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const started = useRef(false);
  const signup = flow === 'signup';

  useEffect(() => {
    // A one-time code must be redeemed once: React's development double effect and a re-render must not spend it twice.
    if (started.current) return;
    started.current = true;
    if (!isActionMode(mode) || !isOobCode(oobCode)) { setState({ step: 'invalid' }); return; }
    void (async () => {
      try {
        const [sdk, { auth }] = await Promise.all([import('@firebase/auth'), getClientAuth()]);
        setState({ step: 'reset', email: await sdk.verifyPasswordResetCode(auth, oobCode) });
      } catch { setState({ step: 'invalid' }); }
    })();
  }, [mode, oobCode]);

  // After the password was saved on a sign-up link: sign in with it and open the site session. A failure here never loses the account.
  async function signInAfterSignUp(email: string, chosen: string, firstSignUp: boolean) {
    setState({ step: 'signing-in' });
    try {
      const [sdk, client] = await Promise.all([import('@firebase/auth'), getClientAuth()]);
      await sdk.setPersistence(client.auth, client.persistence);
      const credential = await sdk.signInWithEmailAndPassword(client.auth, email, chosen);
      await createSiteSession(credential.user);
      await sdk.signOut(client.auth);
      if (firstSignUp) trackPasswordSignUp(); else await trackPasswordLogin();
      window.location.assign('/');
    } catch { setState({ step: 'done', signInFailed: true }); }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (state.step !== 'reset') return;
    if (!checkPassword(password).valid) { setError(copy.passwordInvalid); return; }
    if (signup && password !== confirm) { setError(copy.passwordsDiffer); return; }
    setBusy(true); setError('');
    try {
      const { ok, status, data } = await postPasswordApi('/api/auth/password/reset', { oobCode, password });
      if (ok) {
        const chosen = password;
        setPassword(''); setConfirm('');
        // The password is saved. The server says whether the address could be verified (no sign-in without it) and whether other sign-ins ended.
        const notice = data.verified === false || data.sessionsEnded === false ? String(data.message || '') || undefined : undefined;
        if (signup && data.verified !== false) await signInAfterSignUp(state.email, chosen, data.firstSignUp === true);
        else setState({ step: 'done', notice });
        return;
      }
      if (data.code === 'INVALID_CODE') { setState({ step: 'invalid' }); return; }
      setError(status === 429 ? copy.tooManyAttempts : String(data.error || copy.genericFailure));
    } catch { setError(copy.genericFailure); }
    finally { setBusy(false); }
  }

  const toSignIn = <p><Link href="/signin" className="button">{copy.action.toSignIn}</Link></p>;
  return <section className="signin-panel" aria-live="polite">
    {state.step === 'checking' && <p>{copy.action.working}</p>}
    {state.step === 'invalid' && <><p className="error-text" role="alert">{copy.action.invalidLink}</p>{toSignIn}</>}
    {state.step === 'reset' && <form onSubmit={savePassword}>
      <h2>{signup ? copy.action.signupTitle : copy.action.resetTitle}</h2>
      {signup && <p>{copy.action.signupIntro}</p>}
      <p>{signup ? copy.action.signupFor : copy.action.resetFor} <bdi dir="ltr">{state.email}</bdi></p>
      <label className={styles.field}>{copy.fields.newPassword}<input type="password" name="new-password" autoComplete="new-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} aria-describedby="action-rules-heading" /></label>
      {signup && <label className={styles.field}>{copy.fields.confirmPassword}<input type="password" name="confirm-password" autoComplete="new-password" required maxLength={128} value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label>}
      <PasswordRules password={password} id="action-rules" />
      <button type="submit" className="button signin-submit" disabled={busy}>{busy ? copy.submit.busy : signup ? copy.submit.completeSignUp : copy.submit.savePassword}</button>
      {error && <p className={styles.fail} role="alert">{error}</p>}
    </form>}
    {state.step === 'signing-in' && <p role="status">{copy.action.signupSigningIn}</p>}
    {state.step === 'done' && (state.signInFailed
      ? <><h2>{copy.action.resetDoneTitle}</h2><p>{copy.action.signupSignInFailed}</p>{toSignIn}</>
      : <><h2>{copy.action.resetDoneTitle}</h2><p>{state.notice ?? copy.action.resetDoneBody}</p>{flow === 'merge' && <p className={styles.note}>{copy.mergedNote}</p>}{toSignIn}</>)}
  </section>;
}

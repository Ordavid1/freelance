'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { postPasswordApi } from '@/lib/auth/client-session';
import { getClientAuth } from '@/lib/auth/firebase-client';
import { isActionMode, isOobCode } from '@/lib/auth/action-links';
import { passwordCopy as copy } from '@/lib/auth/password-copy';
import { checkPassword } from '@/lib/auth/password-policy';
import { PasswordRules } from './password-rules';
import styles from './password-auth.module.css';

type State =
  | { step: 'checking' }
  | { step: 'invalid' }
  | { step: 'verified' }
  | { step: 'reset'; email: string }
  | { step: 'done' };

/**
 * Handles the two links we email: `verifyEmail` (applyActionCode) and `resetPassword` (verifyPasswordResetCode, then the new password goes to
 * our server, which checks the policy, redeems the code and ends the account's other sign-ins). `flow=merge` is the Google-account merge:
 * the same reset step, followed by the merge note.
 */
export function ActionHandler({ mode, oobCode, flow }: { mode: string; oobCode: string; flow: string }) {
  const [state, setState] = useState<State>({ step: 'checking' });
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    // A one-time code must be redeemed once: React's development double effect and a re-render must not spend it twice.
    if (started.current) return;
    started.current = true;
    if (!isActionMode(mode) || !isOobCode(oobCode)) { setState({ step: 'invalid' }); return; }
    void (async () => {
      try {
        const [sdk, { auth }] = await Promise.all([import('@firebase/auth'), getClientAuth()]);
        if (mode === 'verifyEmail') { await sdk.applyActionCode(auth, oobCode); setState({ step: 'verified' }); }
        else setState({ step: 'reset', email: await sdk.verifyPasswordResetCode(auth, oobCode) });
      } catch { setState({ step: 'invalid' }); }
    })();
  }, [mode, oobCode]);

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (!checkPassword(password).valid) { setError(copy.passwordInvalid); return; }
    setBusy(true); setError('');
    try {
      const { ok, status, data } = await postPasswordApi('/api/auth/password/reset', { oobCode, password });
      if (ok) { setPassword(''); setState({ step: 'done' }); return; }
      if (data.code === 'INVALID_CODE') { setState({ step: 'invalid' }); return; }
      setError(status === 429 ? copy.tooManyAttempts : String(data.error || copy.genericFailure));
    } catch { setError(copy.genericFailure); }
    finally { setBusy(false); }
  }

  const toSignIn = <p><Link href="/signin" className="button">{copy.action.toSignIn}</Link></p>;
  return <section className="signin-panel" aria-live="polite">
    {state.step === 'checking' && <p>{copy.action.working}</p>}
    {state.step === 'invalid' && <><p className="error-text" role="alert">{copy.action.invalidLink}</p>{toSignIn}</>}
    {state.step === 'verified' && <><h2>{copy.action.verifiedTitle}</h2><p>{copy.action.verifiedBody}</p>{toSignIn}</>}
    {state.step === 'reset' && <form onSubmit={savePassword}>
      <h2>{copy.action.resetTitle}</h2>
      <p>{copy.action.resetFor} <bdi dir="ltr">{state.email}</bdi></p>
      <label className={styles.field}>{copy.fields.newPassword}<input type="password" name="new-password" autoComplete="new-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      <PasswordRules password={password} id="reset-rules" />
      <button type="submit" className="button signin-submit" disabled={busy}>{busy ? copy.submit.busy : copy.submit.savePassword}</button>
      {error && <p className={styles.fail} role="alert">{error}</p>}
    </form>}
    {state.step === 'done' && <><h2>{copy.action.resetDoneTitle}</h2><p>{copy.action.resetDoneBody}</p>{flow === 'merge' && <p className={styles.note}>{copy.mergedNote}</p>}{toSignIn}</>}
  </section>;
}

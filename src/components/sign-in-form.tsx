'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { getAdditionalUserInfo, GoogleAuthProvider, setPersistence, signInWithPopup, signOut, type Auth, type AuthCredential } from '@firebase/auth';
import { beginGoogleSignIn, trackGoogleSignIn } from '@/lib/analytics';
import { getClientAuth } from '@/lib/auth/firebase-client';
import { hasPendingHandoff, safeNextPath } from '@/lib/auth/safe-next';
import { passwordCopy } from '@/lib/auth/password-copy';
import { PasswordAuth } from './password-auth';
import { PendingImportNotice } from './xplace-pending-notice';

export function SignInForm() {
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleSignInEnabled, setGoogleSignInEnabled] = useState(false);
  const [passwordSignInEnabled, setPasswordSignInEnabled] = useState(false);
  // A Google sign-in that Firebase refused because the address already has a password: kept so it can be linked after the password sign-in.
  const [pendingGoogle, setPendingGoogle] = useState<{ credential: AuthCredential; email: string } | null>(null);
  const [importPending, setImportPending] = useState(false);

  useEffect(() => { setImportPending(hasPendingHandoff(new URLSearchParams(window.location.search).get('next'))); }, []);
  useEffect(() => { getClientAuth().then(({ googleSignInEnabled: enabled, passwordSignInEnabled: password }) => { setGoogleSignInEnabled(enabled); setPasswordSignInEnabled(password); }).catch(() => {}); }, []);

  async function establishSession(auth: Auth, authUser: Awaited<ReturnType<typeof signInWithPopup>>['user'], isNewUser: boolean) {
    const csrfResponse = await fetch('/api/auth/csrf', { cache: 'no-store' });
    if (!csrfResponse.ok) throw new Error('לא ניתן להתחיל התחברות מאובטחת.');
    const { csrfToken } = await csrfResponse.json();
    const idToken = await authUser.getIdToken(true);
    const response = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken, csrfToken }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'ההתחברות נכשלה.');
    }
    await signOut(auth);
    await trackGoogleSignIn(isNewUser, authUser.uid);
    const next = new URLSearchParams(window.location.search).get('next');
    window.location.assign(safeNextPath(next));
  }

  async function googleSignIn() {
    setBusy(true); setError(''); setNotice('');
    try {
      const { auth, persistence } = await getClientAuth();
      await setPersistence(auth, persistence);
      const credential = await signInWithPopup(auth, new GoogleAuthProvider());
      await establishSession(auth, credential.user, beginGoogleSignIn(credential.user.uid, getAdditionalUserInfo(credential)?.isNewUser === true));
    } catch (cause) {
      const credential = GoogleAuthProvider.credentialFromError(cause as Parameters<typeof GoogleAuthProvider.credentialFromError>[0]);
      const email = (cause as { customData?: { email?: unknown } } | null)?.customData?.email;
      if ((cause as { code?: unknown } | null)?.code === 'auth/account-exists-with-different-credential' && passwordSignInEnabled && credential && typeof email === 'string') {
        setPendingGoogle({ credential, email });
        return;
      }
      setError(cause instanceof Error ? cause.message : 'ההתחברות עם Google נכשלה.');
    } finally { setBusy(false); }
  }

  return <section className="signin-panel">
    {importPending && <PendingImportNotice/>}
    <button className="google-signin" type="button" disabled={busy || !googleSignInEnabled} onClick={googleSignIn}><span aria-hidden="true">G</span> המשך עם Google</button>
    {!googleSignInEnabled && <p className="error-text" role="status">התחברות Google עדיין לא זמינה. יש לבדוק את הגדרות Google Identity Platform.</p>}
    {passwordSignInEnabled && <><div className="signin-divider"><span>{passwordCopy.orWithEmail}</span></div><PasswordAuth key={pendingGoogle?.email ?? 'plain'} pendingGoogle={pendingGoogle?.credential} initialEmail={pendingGoogle?.email} onSignedIn={() => window.location.assign(safeNextPath(new URLSearchParams(window.location.search).get('next')))} /></>}
    {notice && <p className="signin-notice" role="status">{notice}</p>}
    {error && <p className="error-text" role="alert">{error}</p>}
    <p className="legal-inline-notice">השירות מיועד לבני ובנות 18 ומעלה. בפתיחת חשבון אתם מסכימים ל<Link href="/terms">תנאי השימוש</Link>. מידע על עיבוד נתונים וזכויותיכם מופיע ב<Link href="/privacy">מדיניות הפרטיות</Link>. {passwordSignInEnabled ? 'הכניסה לחשבון מתבצעת באמצעות חשבון Google או באמצעות אימייל וסיסמה.' : 'הכניסה והשימוש בחשבון מתבצעים באמצעות חשבון Google בלבד.'}</p>
  </section>;
}

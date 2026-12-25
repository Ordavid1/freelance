'use client';

import { useEffect, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { getAdditionalUserInfo, GoogleAuthProvider, setPersistence, signInWithPopup, signOut, type Auth, type AuthCredential } from '@firebase/auth';
import { beginGoogleSignIn, trackGoogleSignIn } from '@/lib/analytics';
import { getClientAuth } from '@/lib/auth/firebase-client';
import { passwordCopy } from '@/lib/auth/password-copy';

// The email form loads as its own chunk; the placeholder keeps its height so nothing jumps when it arrives.
const PasswordAuth = dynamic(() => import('./password-auth').then((module) => module.PasswordAuth), { loading: () => <div className="signin-email-pending" aria-hidden="true" /> });

/**
 * The one source of truth for the sign-in choices: "Continue with Google", "or with email", the email form (sign in, create account, forgot
 * password) and the legal note. Shared by the /signin page and the in-page sign-in dialog.
 * `onSignedIn` runs once the site session exists: the page follows `next=`, the dialog reloads the current page.
 * `top` renders above the Google button (the page uses it for the pending-import notice).
 */
export function SignInOptions({ onSignedIn, top }: { onSignedIn: () => void; top?: ReactNode }) {
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleSignInEnabled, setGoogleSignInEnabled] = useState(false);
  const [passwordSignInEnabled, setPasswordSignInEnabled] = useState(false);
  // A Google sign-in that Firebase refused because the address already has a password: kept so it can be linked after the password sign-in.
  const [pendingGoogle, setPendingGoogle] = useState<{ credential: AuthCredential; email: string } | null>(null);

  // The ready Auth instance. Browsers open a popup only inside the click's user activation, so signInWithPopup must be the click handler's first
  // call: the config fetch and setPersistence run here, before any click, never between the click and the popup.
  const [authClient, setAuthClient] = useState<Auth | null>(null);
  const [authLoadFailed, setAuthLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;
    getClientAuth()
      .then(async ({ auth, persistence, googleSignInEnabled: enabled, passwordSignInEnabled: password }) => {
        await setPersistence(auth, persistence);
        if (!active) return;
        setGoogleSignInEnabled(enabled); setPasswordSignInEnabled(password); setAuthClient(auth);
      })
      .catch(() => { if (active) setAuthLoadFailed(true); });
    return () => { active = false; };
  }, []);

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
    onSignedIn();
  }

  async function googleSignIn() {
    const auth = authClient;
    if (!auth) { setError(authLoadFailed ? 'לא ניתן לטעון את אפשרויות ההתחברות.' : 'אפשרות ההתחברות עדיין נטענת. נסו שוב בעוד רגע.'); return; }
    // Started synchronously, first thing in the click, so the popup keeps the click's user activation.
    const popup = signInWithPopup(auth, new GoogleAuthProvider());
    setBusy(true); setError(''); setNotice('');
    try {
      const credential = await popup;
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

  return <>
    {top}
    <button className="google-signin" type="button" disabled={busy || !googleSignInEnabled || !authClient} onClick={googleSignIn}><span aria-hidden="true">G</span> המשך עם Google</button>
    {authLoadFailed && <p className="error-text" role="status">התחברות Google עדיין לא זמינה. יש לבדוק את הגדרות Google Identity Platform.</p>}
    {passwordSignInEnabled && <><div className="signin-divider"><span>{passwordCopy.orWithEmail}</span></div><PasswordAuth key={pendingGoogle?.email ?? 'plain'} pendingGoogle={pendingGoogle?.credential} initialEmail={pendingGoogle?.email} onSignedIn={onSignedIn} /></>}
    {notice && <p className="signin-notice" role="status">{notice}</p>}
    {error && <p className="error-text" role="alert">{error}</p>}
    <p className="legal-inline-notice">השירות מיועד לבני ובנות 18 ומעלה. בפתיחת חשבון אתם מסכימים ל<Link href="/terms">תנאי השימוש</Link>. מידע על עיבוד נתונים וזכויותיכם מופיע ב<Link href="/privacy">מדיניות הפרטיות</Link>. {passwordSignInEnabled ? 'הכניסה לחשבון מתבצעת באמצעות חשבון Google או באמצעות אימייל וסיסמה.' : 'הכניסה והשימוש בחשבון מתבצעים באמצעות חשבון Google בלבד.'}</p>
  </>;
}

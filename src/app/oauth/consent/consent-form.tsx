'use client';
import Link from 'next/link';
import { useState } from 'react';
import styles from './consent.module.css';

type Props = { requestId: string; appName: string; where: string; canConnect: boolean };

export function ConsentForm({ requestId, appName, where, canConnect }: Props) {
  const [busy, setBusy] = useState<'' | 'approve' | 'deny'>('');
  const [error, setError] = useState('');

  async function decide(decision: 'approve' | 'deny') {
    setBusy(decision); setError('');
    try {
      const response = await fetch('/api/oauth/consent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request: requestId, decision }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.redirectTo !== 'string') throw new Error(typeof data.error === 'string' ? data.error : 'לא ניתן להשלים את החיבור כרגע. נסו שוב.');
      // The browser leaves for the app (a code, or "declined"); the page is not used again.
      window.location.assign(data.redirectTo);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'לא ניתן להשלים את החיבור כרגע. נסו שוב.');
      setBusy('');
    }
  }

  return <>
    {!canConnect && <p className={styles.blocked} role="alert">תקופת הניסיון או החברות שלך הסתיימו, ולכן אי אפשר לחבר אפליקציה. אפשר לחדש בעמוד החברות ולהתחיל את החיבור מחדש.</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.actions}>
      {canConnect && <button type="button" className={styles.primary} disabled={busy !== ''} onClick={() => void decide('approve')}>{busy === 'approve' ? 'מחברים…' : `אישור החיבור של ${appName}`}</button>}
      {!canConnect && <Link href="/membership" className={styles.link}>לעמוד החברות</Link>}
      <button type="button" className={styles.secondary} disabled={busy !== ''} onClick={() => void decide('deny')}>{busy === 'deny' ? 'מבטלים…' : 'ביטול'}</button>
    </div>
    <p className={styles.fine}>האפליקציה תקבל אישור לחזור אל {where}. אפשר לנתק אותה בכל רגע בעמוד החברות.</p>
  </>;
}

'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { FEEDBACK_CONSENT_TEXT, FEEDBACK_CONSENT_VERSION, FEEDBACK_MAX_TEXT, FEEDBACK_MIN_TEXT } from '@/lib/feedback/shared';
import { humanCheckHeaders } from '@/lib/security/human-token-client';
import styles from './feedback-form.module.css';

type Props = { initialEmail: string; contactEmail: string; onBack: () => void; backLabel?: string };

/** The feature suggestion view of the support chat panel. Rendered only while the `feedback` runtime switch is on. */
export default function FeedbackForm({ initialEmail, contactEmail, onBack, backLabel = 'חזרה לשיחה' }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  // One id per suggestion: a retry after a dropped connection reuses it, so the server never stores it twice.
  const requestId = useRef<string | null>(null);
  const sending = useRef(false);
  const [text, setText] = useState('');
  const [notify, setNotify] = useState(false);
  const [email, setEmail] = useState(initialEmail);
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => { heading.current?.focus(); }, [done]);
  useEffect(() => { setEmail((current) => current || initialEmail); }, [initialEmail]);

  const length = text.trim().length;
  const ready = length >= FEEDBACK_MIN_TEXT && (!notify || email.includes('@'));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    requestId.current ??= crypto.randomUUID();
    try {
      const response = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await humanCheckHeaders('feedback_submit')) },
        body: JSON.stringify({ id: requestId.current, text: text.trim(), notify, email: notify ? email.trim() : '', page: window.location.pathname, consentVersion: FEEDBACK_CONSENT_VERSION, website }),
        signal: AbortSignal.timeout(25_000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'לא הצלחנו לשלוח את ההצעה. נסו שוב.');
      requestId.current = null;
      setText('');
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error && cause.name !== 'TimeoutError' && cause.name !== 'TypeError' ? cause.message : 'החיבור נקטע. אפשר לנסות שוב; ההצעה לא תישלח פעמיים.');
    } finally { sending.current = false; setBusy(false); }
  }

  if (done) return <div className={styles.view}>
    <div className={styles.body}>
      <button type="button" className={`${styles.link} ${styles.back}`} onClick={onBack}><span aria-hidden="true">→</span> {backLabel}</button>
      <div className={styles.thanks} role="status">
        <span className={styles.thanksMark} aria-hidden="true">✦</span>
        <h3 ref={heading} tabIndex={-1}>קיבלנו, תודה.</h3>
        <p>אנחנו קוראים כל הצעה.</p>
      </div>
    </div>
    <div className={styles.footer}>
      <button type="button" className={`${styles.button} ${styles.secondary}`} onClick={() => { setDone(false); }}>הצעה נוספת</button>
    </div>
  </div>;

  return <form className={styles.view} onSubmit={submit} noValidate>
    <div className={styles.body}>
      <button type="button" className={`${styles.link} ${styles.back}`} onClick={onBack}><span aria-hidden="true">→</span> {backLabel}</button>
      <h3 ref={heading} tabIndex={-1} className={styles.title}>הצעת פיצ׳ר</h3>
      <p className={styles.lead}>מה היה עוזר לכם באתר? ספרו במילים שלכם, בלי צורך בניסוח מיוחד.</p>
      <label className={styles.field}>
        <span className={styles.label}>ההצעה שלכם</span>
        <textarea value={text} onChange={(event) => { setText(event.target.value); requestId.current = null; }} dir="auto" rows={4} minLength={FEEDBACK_MIN_TEXT} maxLength={FEEDBACK_MAX_TEXT} required disabled={busy} aria-describedby="feedback-count feedback-consent" placeholder="לדוגמה: הייתי רוצה לסנן פרויקטים לפי תקציב…" />
      </label>
      <span id="feedback-count" className={styles.count} dir="ltr">{length.toLocaleString('he-IL')} / {FEEDBACK_MAX_TEXT.toLocaleString('he-IL')}</span>
      <label className={styles.check}>
        <input type="checkbox" checked={notify} onChange={(event) => setNotify(event.target.checked)} disabled={busy} />
        <span>עדכנו אותי במייל כשזה עולה לאוויר</span>
      </label>
      {notify && <label className={styles.field}>
        <span className={styles.label}>מייל לעדכון</span>
        <input type="email" dir="ltr" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="you@example.com" maxLength={254} required disabled={busy} />
      </label>}
      <div className={styles.honeypot} aria-hidden="true"><label>Website<input name="website" value={website} onChange={(event) => setWebsite(event.target.value)} autoComplete="off" tabIndex={-1} /></label></div>
      <p id="feedback-consent" className={styles.consent}>{FEEDBACK_CONSENT_TEXT} <Link href="/privacy">מדיניות הפרטיות</Link></p>
      {error && <p className={styles.error} role="alert">{error} <a href={`mailto:${contactEmail}`}>פנייה במייל ↗</a></p>}
    </div>
    <div className={styles.footer}>
      <button type="submit" className={`${styles.button} ${styles.primary}`} disabled={!ready || busy}>{busy ? 'שולחים…' : 'שליחת ההצעה'}</button>
    </div>
  </form>;
}

'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ExternalProject } from '@/lib/external/types';
import { REPORT_LIMITS, sendReport, trapTabTarget, validateReport, type ReportKind, type ReportValues } from '@/lib/external/report-form';
import { ANALYTICS_IDS, DIALOG_COPY } from './external-opportunities-copy';
import styles from './external-report-dialog.module.css';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const KINDS: ReportKind[] = ['removal', 'claim', 'correction'];

export function ExternalReportDialog({ item, onClose }: { item: ExternalProject; onClose: () => void }) {
  const ids = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [values, setValues] = useState<ReportValues>({ kind: 'removal', message: '', contact: '', website: '' });
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'done'>('idle');

  useEffect(() => { headingRef.current?.focus(); }, []);
  // The form (and its focused submit button) is replaced by the confirmation: without this focus falls to the page behind the modal.
  useEffect(() => { if (status === 'done') headingRef.current?.focus(); }, [status]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); return; }
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const nodes = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    const target = trapTabTarget(nodes.indexOf(document.activeElement as HTMLElement), nodes.length, event.shiftKey);
    if (target !== null) { event.preventDefault(); nodes[target]?.focus(); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (status === 'sending') return;
    const checked = validateReport(values);
    if (!checked.ok) { setError(checked.message); return; }
    setError('');
    setStatus('sending');
    const result = await sendReport(item.slug, values);
    if (result.ok) { setStatus('done'); return; }
    setError(result.message);
    setStatus('idle');
  }

  const set = <K extends keyof ReportValues>(key: K, value: ReportValues[K]) => setValues((current) => ({ ...current, [key]: value }));
  const used = [...values.message].length;

  return (
    <div className={styles.backdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialogRef} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={`${ids}-title`} onKeyDown={onKeyDown}>
        <div className={styles.head}>
          <h2 ref={headingRef} id={`${ids}-title`} tabIndex={-1} className={styles.title}>{DIALOG_COPY.title}</h2>
          <button type="button" className={styles.close} onClick={onClose}>{DIALOG_COPY.closeLabel}</button>
        </div>
        {/* One live region for the whole life of the dialog: a region inserted together with its text is often not announced. */}
        <p role="status" aria-live="polite" className={`${styles.status} ${status === 'done' ? styles.confirmation : error ? styles.error : ''}`}>{status === 'done' ? DIALOG_COPY.confirmation : error}</p>
        {status === 'done' ? (
          <>
            <button type="button" className={styles.send} onClick={onClose}>{DIALOG_COPY.closeLabel}</button>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <fieldset className={styles.fieldset}>
              <legend className={styles.legend}>{DIALOG_COPY.kindLabel}</legend>
              {KINDS.map((kind) => (
                <label key={kind} className={styles.radio}>
                  <input type="radio" name="kind" value={kind} checked={values.kind === kind} onChange={() => set('kind', kind)} />
                  {DIALOG_COPY.kinds[kind]}
                </label>
              ))}
            </fieldset>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${ids}-message`}>{DIALOG_COPY.messageLabel}</label>
              <span className={styles.help} id={`${ids}-message-help`}>{DIALOG_COPY.messageHelp}</span>
              <textarea id={`${ids}-message`} name="message" value={values.message} onChange={(event) => set('message', event.target.value)} aria-describedby={`${ids}-message-help ${ids}-count`} />
              <span className={styles.count} id={`${ids}-count`}>{DIALOG_COPY.counter(used, REPORT_LIMITS.messageMax)}</span>
            </div>
            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${ids}-contact`}>{DIALOG_COPY.contactLabel}</label>
              <span className={styles.help} id={`${ids}-contact-help`}>{DIALOG_COPY.contactHelp}</span>
              <input id={`${ids}-contact`} name="contact" type="text" autoComplete="off" dir="auto" value={values.contact} onChange={(event) => set('contact', event.target.value)} aria-describedby={`${ids}-contact-help`} />
            </div>
            <div className={styles.honeypot} aria-hidden="true">
              <input type="text" name="website" value={values.website} tabIndex={-1} autoComplete="off" onChange={(event) => set('website', event.target.value)} />
            </div>
            <p className={styles.retention}>{DIALOG_COPY.retention}</p>
            <button type="submit" className={styles.send} disabled={status === 'sending'} data-analytics-id={ANALYTICS_IDS.reportSend}>
              {status === 'sending' ? DIALOG_COPY.sending : DIALOG_COPY.send}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

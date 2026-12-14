'use client';

import { useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { CHANGELOG_ENTRIES, CHANGELOG_KIND_LABELS, type ChangelogEntry, formatEntryDate, groupEntriesByMonth } from '@/lib/changelog/entries';
import styles from './changelog.module.css';

type Props = { open: boolean; onClose: (restoreFocus?: boolean) => void; unservedLinks?: readonly string[]; entries?: readonly ChangelogEntry[] };

export default function ChangelogPanel({ open, onClose, unservedLinks = [], entries = CHANGELOG_ENTRIES }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const months = useMemo(() => groupEntriesByMonth(entries), [entries]);

  // Phones get a modal bottom sheet with the page scroll locked; desktop gets a non-modal drawer beside the page.
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const mobile = window.matchMedia('(max-width: 760px)');
    let previousOverflow: string | null = null;
    function restoreScroll() {
      if (previousOverflow === null) return;
      document.body.style.overflow = previousOverflow;
      previousOverflow = null;
    }
    function update() {
      if (element!.open) element!.close();
      restoreScroll();
      if (!open) return;
      if (mobile.matches) {
        previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        element!.showModal();
      } else element!.show();
    }
    update();
    mobile.addEventListener('change', update);
    return () => {
      mobile.removeEventListener('change', update);
      if (element.open) element.close();
      restoreScroll();
    };
  }, [open]);

  // A non-modal dialog does not close itself on Escape, so listen on the document while it is open.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) { if (event.key === 'Escape' && !event.defaultPrevented) onClose(); }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return <dialog ref={dialog} id="changelog-panel" className={styles.panel} dir="rtl" aria-labelledby="changelog-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <div className={styles.panelInner}>
      <header className={styles.header}>
        <h2 id="changelog-title">מה חדש ב־<span lang="en" dir="ltr">Freelance Place</span></h2>
        <button type="button" className={styles.close} onClick={() => onClose()} aria-label="סגירת חלון מה חדש">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </header>
      <div className={styles.scroll}>
        {months.length === 0 ? <p className={styles.empty}>עדיין אין עדכונים. כשנוסיף משהו חדש, תמצאו אותו כאן.</p> : months.map((month) => (
          <section key={month.key} className={styles.month} aria-labelledby={`changelog-month-${month.key}`}>
            <h3 id={`changelog-month-${month.key}`}>{month.label}</h3>
            <ol className={styles.list}>
              {month.entries.map((entry) => (
                <li key={entry.id} id={`changelog-${entry.id}`} className={styles.entry}>
                  <div className={styles.meta}>
                    <span className={`${styles.badge} ${styles[`kind_${entry.kind}`]}`}>{CHANGELOG_KIND_LABELS[entry.kind]}</span>
                    <time dateTime={entry.date}>{formatEntryDate(entry.date)}</time>
                    {entry.fromSuggestions && <span className={styles.asked}><span aria-hidden="true">✦ </span>ביקשתם, בנינו</span>}
                  </div>
                  <h4 dir="auto">{entry.title.he}</h4>
                  <p dir="auto">{entry.body.he}</p>
                  {entry.link && !unservedLinks.includes(entry.link) && <Link className={styles.more} href={entry.link} onClick={() => onClose(false)}>לצפייה</Link>}
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </div>
  </dialog>;
}

'use client';

import type { ReactNode } from 'react';
import styles from './toast-stack.module.css';

/** Shared look for a toast's primary action (lime pill) and secondary action (link-style button). */
export const toastCtaClass = styles.cta;
export const toastLinkClass = styles.more;

/**
 * The single fixed corner region (bottom-left; the support chat launcher owns the right) that holds every site
 * announcement. Collapses when no child renders a card. New announcements: build them with <Toast> and add them in layout.tsx.
 */
export function ToastStack({ children }: { children: ReactNode }) {
  return <section aria-label="הודעות" className={styles.stack}>{children}</section>;
}

/** One announcement card with its own close button. Escape inside the card closes this card only. */
export function Toast({ id, tag, title, children, actions, onClose, closeLabel = 'סגירת ההודעה' }: {
  id: string;
  tag?: string;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  closeLabel?: string;
}) {
  const titleId = `toast-title-${id}`;
  return <aside
    role="status"
    aria-live="polite"
    aria-labelledby={titleId}
    className={styles.toast}
    onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}
  >
    <button type="button" className={styles.close} aria-label={closeLabel} onClick={onClose}>×</button>
    {tag && <span className={styles.kind}>{tag}</span>}
    <strong id={titleId} className={styles.title}>{title}</strong>
    <p className={styles.body}>{children}</p>
    {actions && <div className={styles.actions}>{actions}</div>}
  </aside>;
}

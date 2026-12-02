'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { trackEvent } from '@/lib/analytics';
import {
  CHANGELOG_ENTRIES,
  CHANGELOG_KIND_LABELS,
  CHANGELOG_TOAST_DISMISSED_KEY,
  activeToastEntry,
  parseDismissedToastIds,
  withDismissedToastId,
  type ChangelogEntry,
} from '@/lib/changelog/entries';
import styles from './feature-toast.module.css';

const SHOW_DELAY_MS = 1200;

function readDismissed(): string[] {
  try { return parseDismissedToastIds(localStorage.getItem(CHANGELOG_TOAST_DISMISSED_KEY)); } catch { return []; }
}

function storeDismissed(id: string) {
  try { localStorage.setItem(CHANGELOG_TOAST_DISMISSED_KEY, JSON.stringify(withDismissedToastId(readDismissed(), id))); } catch { /* Without storage it closes for this session only. */ }
}

/** Today in the viewer's local time as YYYY-MM-DD. */
function localToday(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Small non-modal popup announcing a newly shipped feature. Entirely data-driven: any changelog entry with a `toast`
 * field qualifies (see activeToastEntry). Renders nothing on the server and on the first client render.
 */
export function FeatureToast({ panelOpen, unservedLinks, onMore }: { panelOpen: boolean; unservedLinks: readonly string[]; onMore: () => void }) {
  const [entry, setEntry] = useState<ChangelogEntry | null>(null);
  const unservedKey = unservedLinks.join('\n');

  useEffect(() => {
    const candidate = activeToastEntry(CHANGELOG_ENTRIES, localToday(), readDismissed(), unservedKey ? unservedKey.split('\n') : []);
    if (!candidate) { setEntry(null); return; }
    const timer = window.setTimeout(() => setEntry(candidate), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [unservedKey]);

  const visible = entry !== null && !panelOpen;
  const entryId = entry?.id;
  useEffect(() => { if (visible && entryId) trackEvent('feature_toast_shown', { entry_id: entryId }); }, [visible, entryId]);

  const dismiss = useCallback((event: 'feature_toast_clicked' | 'feature_toast_more' | 'feature_toast_dismissed') => {
    if (!entry) return;
    storeDismissed(entry.id);
    trackEvent(event, { entry_id: entry.id });
    setEntry(null);
  }, [entry]);

  if (!entry || !entry.toast || !entry.link || panelOpen) return null;
  const { toast } = entry;
  const titleId = `feature-toast-title-${entry.id}`;

  return <aside
    role="status"
    aria-live="polite"
    aria-labelledby={titleId}
    className={styles.toast}
    onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); dismiss('feature_toast_dismissed'); } }}
  >
    <button type="button" className={styles.close} aria-label="סגירת ההודעה" onClick={() => dismiss('feature_toast_dismissed')}>×</button>
    <span className={styles.kind}>{CHANGELOG_KIND_LABELS[entry.kind]}</span>
    <strong id={titleId} className={styles.title}>{toast.title.he}</strong>
    <p className={styles.body}>{toast.body.he}</p>
    <div className={styles.actions}>
      <Link href={entry.link} className={styles.cta} onClick={() => dismiss('feature_toast_clicked')}>{toast.cta.he}</Link>
      <button type="button" className={styles.more} onClick={() => { dismiss('feature_toast_more'); onMore(); }}>עוד ב׳מה חדש׳</button>
    </div>
  </aside>;
}

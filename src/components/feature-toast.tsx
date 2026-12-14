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
import { useChangelog } from './changelog';
import { Toast, toastCtaClass, toastLinkClass } from './toast-stack';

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
export function FeatureToast() {
  const changelog = useChangelog();
  const panelOpen = changelog?.open ?? false;
  const unservedLinks = changelog?.unservedLinks ?? [];
  const entries = changelog?.entries ?? CHANGELOG_ENTRIES;
  const openChangelog = changelog?.openPanel;
  const [entry, setEntry] = useState<ChangelogEntry | null>(null);
  const unservedKey = unservedLinks.join('\n');
  const enabled = changelog !== null;

  useEffect(() => {
    if (!enabled) return;
    const candidate = activeToastEntry(entries, localToday(), readDismissed(), unservedKey ? unservedKey.split('\n') : []);
    if (!candidate) { setEntry(null); return; }
    const timer = window.setTimeout(() => setEntry(candidate), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, unservedKey, entries]);

  const visible = entry !== null && !panelOpen;
  const entryId = entry?.id;
  useEffect(() => { if (visible && entryId) trackEvent('feature_toast_shown', { entry_id: entryId }); }, [visible, entryId]);

  const dismiss = useCallback((event: 'feature_toast_clicked' | 'feature_toast_more' | 'feature_toast_dismissed') => {
    if (!entry) return;
    storeDismissed(entry.id);
    trackEvent(event, { entry_id: entry.id });
    setEntry(null);
  }, [entry]);

  if (!changelog || !entry || !entry.toast || !entry.link || panelOpen) return null;
  const { toast } = entry;
  const link = entry.link;

  return <Toast
    id={`feature-${entry.id}`}
    tag={CHANGELOG_KIND_LABELS[entry.kind]}
    title={toast.title.he}
    onClose={() => dismiss('feature_toast_dismissed')}
    actions={<>
      <Link href={link} className={toastCtaClass} onClick={() => dismiss('feature_toast_clicked')}>{toast.cta.he}</Link>
      <button type="button" className={toastLinkClass} onClick={() => { dismiss('feature_toast_more'); openChangelog?.(); }}>עוד ב׳מה חדש׳</button>
    </>}
  >{toast.body.he}</Toast>;
}

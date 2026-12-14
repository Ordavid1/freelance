'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { CHANGELOG_SEEN_KEY, hasUnseenEntries, latestEntryId, visibleEntries, type ChangelogEntry } from '@/lib/changelog/entries';
import styles from './changelog.module.css';

// The panel (entries, Intl formatting, dialog logic) loads on the first open, like the support chat.
const ChangelogPanel = dynamic(() => import('./changelog-panel'));
const TRIGGER_ATTRIBUTE = 'data-changelog-trigger';

type ChangelogState = { open: boolean; unseen: boolean; unservedLinks: readonly string[]; entries: readonly ChangelogEntry[]; toggle: (trigger: HTMLElement | null) => void; openPanel: () => void };
const ChangelogContext = createContext<ChangelogState | null>(null);

const isVisible = (element: HTMLElement) => element.isConnected && element.getClientRects().length > 0;

/** Puts focus back on the button that opened the panel, or on any visible changelog button if that one is hidden now. */
function restoreFocus(preferred: HTMLElement | null) {
  const target = preferred && isVisible(preferred) ? preferred : Array.from(document.querySelectorAll<HTMLElement>(`[${TRIGGER_ATTRIBUTE}]`)).find(isVisible);
  target?.focus();
}

/** One provider per page keeps a single dialog, however many buttons the layout shows. */
/** `unservedLinks`: entry links whose page is not served right now (decided on the server); the panel leaves those out. */
/** `hiddenEntryIds`: entries behind a runtime switch that is off (decided on the server); they are not listed, counted as unseen or toasted. */
export function ChangelogProvider({ children, unservedLinks = [], hiddenEntryIds = [] }: { children: ReactNode; unservedLinks?: readonly string[]; hiddenEntryIds?: readonly string[] }) {
  const hiddenKey = hiddenEntryIds.join('\n');
  const entries = useMemo(() => visibleEntries(hiddenKey ? hiddenKey.split('\n') : []), [hiddenKey]);
  const [open, setOpen] = useState(false);
  const [activated, setActivated] = useState(false);
  // undefined until the effect has read storage, so server and first client render agree (no dot).
  const [seen, setSeen] = useState<string | null | undefined>(undefined);
  const trigger = useRef<HTMLElement | null>(null);

  useEffect(() => {
    try { setSeen(localStorage.getItem(CHANGELOG_SEEN_KEY)); } catch { setSeen(null); /* The page works without storage. */ }
  }, []);

  const markSeen = useCallback(() => {
    const latest = latestEntryId(entries);
    setSeen(latest);
    if (!latest) return;
    try { localStorage.setItem(CHANGELOG_SEEN_KEY, latest); } catch { /* Private browsing works without storage. */ }
  }, [entries]);

  const close = useCallback((restore = true) => {
    setOpen(false);
    if (restore) requestAnimationFrame(() => restoreFocus(trigger.current));
  }, []);

  const toggle = useCallback((element: HTMLElement | null) => {
    trigger.current = element;
    if (open) { close(); return; }
    setActivated(true);
    setOpen(true);
    markSeen();
  }, [open, close, markSeen]);

  const openPanel = useCallback(() => { if (!open) toggle(null); }, [open, toggle]);

  const unseen = seen !== undefined && hasUnseenEntries(seen, entries);
  return <ChangelogContext.Provider value={{ open, unseen, unservedLinks, entries, toggle, openPanel }}>
    {children}
    {activated && <ChangelogPanel open={open} onClose={close} unservedLinks={unservedLinks} entries={entries} />}
  </ChangelogContext.Provider>;
}

/** The changelog state for components inside the provider (null outside it). */
export function useChangelog(): ChangelogState | null {
  return useContext(ChangelogContext);
}

/** "מה חדש" pill. Chartreuse text sits on an ink pill because plain chartreuse fails contrast on the light panel. */
export function ChangelogButton() {
  const changelog = useContext(ChangelogContext);
  if (!changelog) return null;
  return <button type="button" {...{ [TRIGGER_ATTRIBUTE]: '' }} className={`${styles.trigger} ${styles.pill}`} aria-haspopup="dialog" aria-expanded={changelog.open} aria-controls="changelog-panel" aria-label={changelog.unseen ? 'מה חדש, יש עדכונים שלא ראיתם' : undefined} onClick={(event) => changelog.toggle(event.currentTarget)}>
    מה חדש
    {changelog.unseen && <span className={styles.dot} aria-hidden="true" />}
  </button>;
}

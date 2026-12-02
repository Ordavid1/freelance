'use client';
import { useEffect, useState } from 'react';
import { trackEvent } from '@/lib/analytics';
import { useExtensionInstalled, useXPlaceFlags } from './xplace-handoff';
import { canInstallExtension } from '@/lib/imports/xplace/handoff-client';
import { Toast, toastCtaClass } from './toast-stack';

const DISMISSED_KEY = 'fp-extension-announcement-v1';

function readDismissed(): boolean {
  try { return localStorage.getItem(DISMISSED_KEY) === '1'; } catch { return false; }
}

/**
 * Toast announcing the Chrome extension, shown to every desktop visitor until they close it or already have
 * the extension. Phones and tablets never see it: they cannot install extensions, and the card would crowd a small screen. It renders nothing unless the server reports the importer enabled with a Web Store
 * URL, so a dark deployment never advertises a link that does not exist. The dismissal lives in this browser only.
 */
export function ExtensionAnnouncement() {
  const flags = useXPlaceFlags();
  const installed = useExtensionInstalled();
  const [dismissed, setDismissed] = useState<boolean | null>(null);
  const [installable, setInstallable] = useState(false);
  useEffect(() => { setDismissed(readDismissed()); setInstallable(canInstallExtension()); }, []);

  const visible = installable && dismissed === false && installed === false && flags.enabled && Boolean(flags.extensionUrl);
  useEffect(() => { if (visible) trackEvent('extension_announcement_shown'); }, [visible]);
  if (!visible) return null;

  function close() {
    try { localStorage.setItem(DISMISSED_KEY, '1'); } catch { /* the card just returns next visit */ }
    setDismissed(true);
    trackEvent('extension_announcement_dismissed');
  }

  return <Toast
    id="extension"
    tag="חדש"
    title="התוסף של Freelance Place ל־Chrome"
    onClose={close}
    actions={<a className={toastCtaClass} href={flags.extensionUrl} target="_blank" rel="noopener noreferrer" onClick={() => trackEvent('extension_announcement_install_clicked')}>הורדת התוסף</a>}
  >עוברים מ־XPlace בלחיצה אחת: הפרופיל והפרויקטים שלכם מגיעים אלינו, בלי להקליד מחדש.</Toast>;
}

'use client';
import { useEffect, useRef, useState } from 'react';
import { trackEvent } from '@/lib/analytics';
import { projectShareUrl, SHARE_COPY } from '@/lib/projects/share-link';

// Copies the card's share link (home page, card opened). The feed lives outside `.personal`, so the button reset there does not apply.
export function ShareProjectButton({ slug, title }: { slug: string; title: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const url = projectShareUrl(slug);
  async function copy() {
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch { ok = false; }
    setState(ok ? 'copied' : 'failed');
    if (ok) trackEvent('project_share_copied');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), ok ? 2200 : 8000);
  }
  return <div className="studio-share">
    <button type="button" className="studio-share-project" aria-label={`${SHARE_COPY.label}: ${title}`} title={SHARE_COPY.label} onClick={() => void copy()}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></svg>
    </button>
    {state === 'copied' && <span className="studio-share-note" role="status">{SHARE_COPY.copied}</span>}
    {state === 'failed' && <span className="studio-share-note" role="status">{SHARE_COPY.failed} <input readOnly value={url} dir="ltr" onFocus={(event) => event.currentTarget.select()} aria-label={SHARE_COPY.label}/></span>}
  </div>;
}

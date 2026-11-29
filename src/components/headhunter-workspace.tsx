'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { HeadhunterEntry } from './headhunter-entry';
import { HeadhunterHero } from './headhunter-minisite';
import { EDITOR_PATH, EDITOR_TEXT as T, STATUS_PILL, WORKSPACE_TAB } from '@/lib/headhunters/editor-copy';
import { formFromView, previewView, type OwnerView } from '@/lib/headhunters/editor';
import './headhunter-entry.css';
import './headhunter-editor.css';

/** Home panel of the headhunter sub tab: the entry card, introduced by two sentences. */
export function HeadhunterHome() {
  return <div className="hh-workspace">{WORKSPACE_TAB.intro.map(sentence => <p key={sentence}>{sentence}</p>)}<HeadhunterEntry/></div>;
}

/**
 * Profile panel of the headhunter sub tab: the page the headhunter built (header as the public page shows it, with its
 * status and links) or, until one exists, the same entry card as on the home panel.
 */
export function HeadhunterProfile() {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'failed' } | { status: 'ready'; view: OwnerView | null }>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    fetch('/api/headhunter', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : Promise.reject(new Error('unavailable')))
      .then((data: { headhunter: OwnerView | null }) => { if (active) setState({ status: 'ready', view: data.headhunter }); })
      .catch(() => { if (active) setState({ status: 'failed' }); });
    return () => { active = false; };
  }, []);
  if (state.status === 'loading') return <p role="status">{WORKSPACE_TAB.profileLoading}</p>;
  if (state.status === 'failed') return <p role="alert">{T.unavailable}</p>;
  const { view } = state;
  if (!view) return <div className="hh-workspace"><HeadhunterEntry/></div>;
  return <section className="hh-workspace hh-workspace-page" aria-labelledby="hh-workspace-title">
    <div className="hh-workspace-head"><h2 id="hh-workspace-title">{WORKSPACE_TAB.profileHeading}</h2><span className="hh-workspace-pill" data-status={view.status}>{STATUS_PILL[view.status]}</span></div>
    <div className="hh-site hh-workspace-preview"><div className="hh-ed-preview-box" inert><HeadhunterHero view={previewView(formFromView(view), view.displayName)} openCount={0} publishedCount={view.progress.published} preview/></div></div>
    <div className="hh-workspace-actions">
      <Link className="hh-entry-link" href={EDITOR_PATH}>{WORKSPACE_TAB.profileEdit} <span aria-hidden="true">←</span></Link>
      {view.publicUrl && <a className="hh-workspace-open" href={view.publicUrl}>{WORKSPACE_TAB.profileOpen}</a>}
    </div>
  </section>;
}

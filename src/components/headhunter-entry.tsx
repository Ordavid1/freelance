'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { EDITOR_PATH, EDITOR_TEXT, ENTRY_CARD, HOME_TAB_INTRO, PROFILE_TAB, STATUS_PILL } from '@/lib/headhunters/editor-copy';
import { formFromView, previewView, type OwnerView } from '@/lib/headhunters/editor';
import { HeadhunterHero } from './headhunter-minisite';
import './headhunter-editor.css';
import './headhunter-entry.css';

// The headhunter sub tab of the workspace panels. The entry card is shown only while the feature switch is on (the page decides).
export function HeadhunterEntry() {
  return <section className="hh-entry" aria-labelledby="hh-entry-title">
    <h2 id="hh-entry-title">{ENTRY_CARD.title}</h2>
    <p>{ENTRY_CARD.text}</p>
    <Link className="hh-entry-link" href={EDITOR_PATH}>{ENTRY_CARD.cta} <span aria-hidden="true">←</span></Link>
  </section>;
}

/** "הבית שלי" › "אני הדהאנטר": two explaining sentences, then the entry card. */
export function HeadhunterHomeTab() {
  return <div className="hh-tab">
    {HOME_TAB_INTRO.map((text) => <p className="hh-tab-intro" key={text}>{text}</p>)}
    <HeadhunterEntry />
  </div>;
}

type Loaded = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; view: OwnerView | null };

/** "פרופיל" › "אני הדהאנטר": the page the owner built (as the public header shows it), or the entry card while there is none. */
export function HeadhunterProfileTab() {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  useEffect(() => {
    let active = true;
    void fetch('/api/headhunter', { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('unavailable')))
      .then((data: { headhunter: OwnerView | null }) => { if (active) setLoaded({ state: 'ready', view: data.headhunter ?? null }); })
      .catch(() => { if (active) setLoaded({ state: 'failed' }); });
    return () => { active = false; };
  }, []);

  if (loaded.state === 'loading') return <p className="hh-tab-note" role="status">{PROFILE_TAB.loading}</p>;
  if (loaded.state === 'failed') return <p className="hh-tab-note" role="alert">{PROFILE_TAB.unavailable}</p>;
  const { view } = loaded;
  if (!view) return <HeadhunterHomeTab />;

  return <div className="hh-tab">
    <div className="hh-tab-head">
      <h2>{PROFILE_TAB.pageHeading}</h2>
      <span className={`hh-tab-pill hh-tab-pill-${view.status}`}>{STATUS_PILL[view.status]}</span>
    </div>
    <div className="hh-site"><div className="hh-ed-preview-box" inert><HeadhunterHero view={previewView(formFromView(view), view.displayName)} openCount={0} publishedCount={0} preview /></div></div>
    <p className="hh-tab-progress">{PROFILE_TAB.progress(view.progress.published, view.progress.required)}</p>
    <div className="hh-tab-actions">
      <Link className="hh-entry-link" href={EDITOR_PATH}>{PROFILE_TAB.edit} <span aria-hidden="true">←</span></Link>
      {view.publicUrl && <Link className="hh-tab-secondary" href={`/${view.handle}`}>{EDITOR_TEXT.liveOpen}</Link>}
    </div>
  </div>;
}

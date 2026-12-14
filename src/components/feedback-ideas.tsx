'use client';

import { useEffect, useRef, useState } from 'react';
import { SignInLink } from './sign-in-link';
import type { FeedbackIdea, FeedbackIdeasResponse, FeedbackVoteResponse } from '@/lib/feedback/shared';
import styles from './feedback-ideas.module.css';

type Props = {
  /** Opens the writing form. */
  onSuggest: () => void;
  /** Back to the conversation. */
  onBack: () => void;
  /** The list is empty, the feature is off or the request failed: the panel goes straight to the form. */
  onUnavailable: () => void;
  /** Polite announcement through the panel's role=status region. */
  announce?: (text: string) => void;
};

const STAGE_LABEL: Record<'approved' | 'building', string> = { approved: 'אושר', building: 'בפיתוח' };
const GUEST_NOTE = 'כדי לתמוך ברעיון צריך להתחבר.';

/** The ideas step of the suggestion view: backlog ideas the visitor can support with a 👍 before writing a new one. */
export default function FeedbackIdeas({ onSuggest, onBack, onUnavailable, announce }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const callbacks = useRef({ onUnavailable, announce });
  callbacks.current = { onUnavailable, announce };
  const [ideas, setIdeas] = useState<FeedbackIdea[] | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [guestNote, setGuestNote] = useState<string | null>(null);
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch('/api/feedback/ideas', { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
        if (!response.ok) throw new Error('UNAVAILABLE');
        const data = (await response.json()) as FeedbackIdeasResponse;
        if (!Array.isArray(data.ideas) || data.ideas.length === 0) throw new Error('EMPTY');
        setSignedIn(data.signedIn === true);
        setIdeas(data.ideas);
      } catch {
        if (!controller.signal.aborted) callbacks.current.onUnavailable();
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => { if (ideas) heading.current?.focus(); }, [ideas === null]);

  function patch(id: string, change: Partial<FeedbackIdea>) {
    setIdeas((current) => current && current.map((idea) => (idea.id === id ? { ...idea, ...change } : idea)));
  }
  function setBusy(id: string, busy: boolean) {
    setPending((current) => { const next = new Set(current); if (busy) next.add(id); else next.delete(id); return next; });
  }

  async function toggle(idea: FeedbackIdea) {
    if (!signedIn) { setGuestNote(idea.id); callbacks.current.announce?.(GUEST_NOTE); return; }
    if (inFlight.current.has(idea.id)) return;
    inFlight.current.add(idea.id);
    setBusy(idea.id, true);
    const previous = { supported: idea.supported, votes: idea.votes };
    const wanted = !idea.supported;
    patch(idea.id, { supported: wanted, votes: Math.max(0, idea.votes + (wanted ? 1 : -1)) });
    try {
      const response = await fetch(`/api/feedback/ideas/${encodeURIComponent(idea.id)}/vote`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supported: wanted }),
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 401) { patch(idea.id, previous); setSignedIn(false); setGuestNote(idea.id); callbacks.current.announce?.(GUEST_NOTE); return; }
      // The card (and the focused button with it) disappears, so focus returns to the heading.
      if (response.status === 404) { setIdeas((current) => current && current.filter((item) => item.id !== idea.id)); heading.current?.focus(); callbacks.current.announce?.('הרעיון כבר לא ברשימה.'); return; }
      if (!response.ok) throw new Error('VOTE_FAILED');
      const data = (await response.json()) as FeedbackVoteResponse;
      patch(idea.id, { supported: data.supported === true, votes: typeof data.votes === 'number' ? data.votes : previous.votes + (wanted ? 1 : -1) });
      callbacks.current.announce?.(data.supported ? 'התמיכה נשמרה.' : 'התמיכה בוטלה.');
    } catch {
      patch(idea.id, previous);
      callbacks.current.announce?.('לא הצלחנו לשמור. נסו שוב.');
    } finally {
      inFlight.current.delete(idea.id);
      setBusy(idea.id, false);
    }
  }

  // An emptied list (every idea gone) behaves like an empty response.
  useEffect(() => { if (ideas && ideas.length === 0) callbacks.current.onUnavailable(); }, [ideas]);

  if (!ideas) return <div className={styles.view} aria-busy="true">
    <div className={styles.body}>
      <button type="button" className={`${styles.link} ${styles.back}`} onClick={onBack}><span aria-hidden="true">→</span> חזרה לשיחה</button>
      <h3 ref={heading} tabIndex={-1} className={styles.title}>רעיונות שכבר הוצעו</h3>
      <p className={styles.lead} role="status">טוענים רעיונות…</p>
      <div className={styles.skeleton} aria-hidden="true" /><div className={styles.skeleton} aria-hidden="true" />
    </div>
  </div>;

  return <div className={styles.view}>
    <div className={styles.body}>
      <button type="button" className={`${styles.link} ${styles.back}`} onClick={onBack}><span aria-hidden="true">→</span> חזרה לשיחה</button>
      <h3 ref={heading} tabIndex={-1} className={styles.title}>רעיונות שכבר הוצעו</h3>
      <p className={styles.lead}>תמכו ברעיון שמתאים לכם, או הציעו רעיון חדש.</p>
      <ul className={styles.list}>
        {ideas.map((idea) => <li key={idea.id} className={styles.card}>
          <div className={styles.cardMain}>
            <div className={styles.cardText}>
              <strong className={styles.cardTitle}>{idea.title}</strong>
              <p className={styles.summary}>{idea.summary}</p>
              {idea.stage !== 'open' && <span className={`${styles.chip} ${idea.stage === 'building' ? styles.chipBuilding : ''}`}>{STAGE_LABEL[idea.stage]}</span>}
            </div>
            <button type="button" className={`${styles.vote} ${idea.supported ? styles.voteOn : ''}`} aria-pressed={idea.supported} aria-label={`תמיכה ברעיון: ${idea.title}. תומכים: ${idea.votes.toLocaleString('he-IL')}`} aria-disabled={pending.has(idea.id) || undefined} onClick={() => toggle(idea)}>
              <span aria-hidden="true">👍</span>
              <span dir="ltr" className={styles.count}>{idea.votes.toLocaleString('he-IL')}</span>
            </button>
          </div>
          {!signedIn && guestNote === idea.id && <p className={styles.note}>{GUEST_NOTE} <SignInLink>התחברות</SignInLink></p>}
        </li>)}
      </ul>
    </div>
    <div className={styles.footer}>
      <button type="button" className={`${styles.button} ${styles.primary}`} onClick={onSuggest}>להציע רעיון חדש</button>
    </div>
  </div>;
}

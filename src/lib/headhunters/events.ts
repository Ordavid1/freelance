// Headhunter lifecycle hook, called by the moderation route after a decision is committed.
// It never throws, so it cannot change the outcome of the request that triggered it.
//
// Work that reacts to a decision plugs in here: the IndexNow ping of the minisite URL (work package 5). The owner's decision
// email is NOT sent from here: decideHeadhunter queues it in `headhunterMailOutbox` in the decision's own transaction, and
// src/lib/notifications/headhunter-outbox.ts sends it (the route kicks it after the response, the notifications dispatcher
// sweeps what is left), so the review script and the API behave the same. Cache invalidation is not done here; the data layer does it.
import { announceMinisites } from './indexnow.ts';
import type { ModerationAction } from './moderation.ts';

export type HeadhunterDecisionEvent = { handle: string; action: ModerationAction; /** The page is a fast-track trial page (not yet eligible): noindex, so it is never announced. */ trial?: boolean };

export function onHeadhunterDecision(event: HeadhunterDecisionEvent): void {
  try {
    // approve, reject, suspend, reinstate and request-changes all change what the minisite URL serves.
    // A trial page is noindex: nothing to tell search engines until the threshold is reached.
    if (!event.trial) announceMinisites([event.handle]);
  } catch (error) {
    console.warn('Headhunter event failed', { error: error instanceof Error ? error.name : 'Error' });
  }
}

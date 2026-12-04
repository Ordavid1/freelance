import 'server-only';
import { createHash } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';
import { accessFromStored } from '@/lib/membership/state';
import { SupportError } from '@/lib/support/http';
import { FEEDBACK_IDEAS_MAX, IDEA_STATUSES, type FeedbackIdea, type FeedbackIdeasResponse, type FeedbackVoteResponse } from '@/lib/feedback/shared';

// The ideas screen of the support chat (plan 04-12-26-Feature-Suggestions-Community-Votes.md, docs/feedback-intake.md).
// Votes are one document per account per item, keyed by a one-way hash; nothing in them identifies the account.

const VOTE_SALT = 'backlog-vote';
const LIST_CACHE_MS = 30_000;
// Auto-ids of Firestore and the ids triage derives (20 alphanumerics); anything else cannot be an item.
const ITEM_ID = /^[A-Za-z0-9]{1,64}$/;

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
/** The same pseudonymous author id the intake stores on a suggestion (`authorHash` in service.ts). */
const authorHashOf = (uid: string) => sha(`uid:${uid}`);
/** Id of `productBacklogVotes/{id}`: one per account per item, derived from the hashed account id so the document carries no identity. */
export const voteId = (itemId: string, uid: string) => sha(`${VOTE_SALT}:${itemId}:${authorHashOf(uid)}`);

const notFound = () => new SupportError('NOT_FOUND', 404, 'הרעיון לא נמצא.');
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0);
const millis = (value: unknown) => (value instanceof Timestamp ? value.toMillis() : typeof value === 'number' && Number.isFinite(value) ? value : 0);
const trimmed = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Whether an item may be shown and voted on: open status, sized by Claude, not hidden, with Hebrew text. */
function listable(data: FirebaseFirestore.DocumentData | undefined): boolean {
  if (!data) return false;
  return (IDEA_STATUSES as readonly unknown[]).includes(data.status) && trimmed(data.effort?.size) !== '' && data.hidden !== true;
}

type Shared = Omit<FeedbackIdea, 'supported'>;
let cached: { items: Shared[]; until: number } | null = null;
// Bumped on every reset, so a list read that started before a vote cannot cache its pre-vote counts afterwards.
let generation = 0;
/** Test seam: forget the cached shared list. */
export function resetIdeasCache() { cached = null; generation += 1; }

async function sharedIdeas(): Promise<Shared[]> {
  const now = Date.now();
  if (cached && cached.until > now) return cached.items;
  const started = generation;
  const db = firestore();
  // One equality query per status: the codebase uses neither `in` nor orderBy (same shape as triage.ts), and the plan expects far fewer than 500 open items.
  const snapshots = await Promise.all(IDEA_STATUSES.map((status) => db.collection('productBacklog').where('status', '==', status).get()));
  const rows = snapshots.flatMap((snapshot) => snapshot.docs).flatMap((doc) => {
    const data = doc.data();
    const title = trimmed(data.title?.he);
    const summary = trimmed(data.summary?.he);
    if (!listable(data) || !title || !summary) return [];
    return [{ idea: { id: doc.id, title, summary, votes: count(data.votes?.total), stage: data.status === 'approved' || data.status === 'building' ? data.status as 'approved' | 'building' : 'open' } as Shared, demand: count(data.demand?.total), createdAt: millis(data.createdAt) }];
  });
  rows.sort((a, b) => b.idea.votes - a.idea.votes || b.demand - a.demand || b.createdAt - a.createdAt);
  const items = rows.slice(0, FEEDBACK_IDEAS_MAX).map((row) => row.idea);
  if (started === generation) cached = { items, until: now + LIST_CACHE_MS };
  return items;
}

/** The ideas screen's list. Only public fields leave this function; `supported` is per viewer and read fresh. */
export async function listIdeas(viewerUid: string | null): Promise<FeedbackIdeasResponse> {
  const items = await sharedIdeas();
  let supported = new Set<string>();
  if (viewerUid && items.length) {
    const db = firestore();
    const snapshots = await db.getAll(...items.map((item) => db.collection('productBacklogVotes').doc(voteId(item.id, viewerUid))));
    supported = new Set(items.filter((_, index) => snapshots[index].exists).map((item) => item.id));
  }
  return { ideas: items.map((item) => ({ ...item, supported: supported.has(item.id) })), signedIn: viewerUid !== null };
}

/**
 * Sets or clears the account's support for one item, in one transaction with the item's counters. Idempotent.
 * `demand` and `updatedAt` are never touched: triage replaces the whole `demand` map and `updatedAt` drives recency.
 */
export async function setVote(uid: string, itemId: string, supported: boolean): Promise<FeedbackVoteResponse> {
  if (!ITEM_ID.test(itemId)) throw notFound();
  const db = firestore();
  const itemRef = db.collection('productBacklog').doc(itemId);
  const voteRef = db.collection('productBacklogVotes').doc(voteId(itemId, uid));
  const result = await db.runTransaction(async (tx) => {
    const item = await tx.get(itemRef);
    if (!item.exists || !listable(item.data())) throw notFound();
    const vote = await tx.get(voteRef);
    const total = count(item.get('votes.total'));
    const members = count(item.get('votes.members'));
    if (supported === vote.exists) return { votes: total, changed: false };
    const now = Timestamp.now();
    if (supported) {
      // Same classification as getMembershipAccess, without its write for a missing record (a transaction must not create one). No record means a plain account.
      const membership = await tx.get(db.collection('memberships').doc(uid));
      const kind = membership.exists && accessFromStored(membership.data()).canUseMarketplace ? 'member' : 'account';
      tx.create(voteRef, { itemId, kind, at: now });
      tx.update(itemRef, { votes: { total: total + 1, members: members + (kind === 'member' ? 1 : 0), lastAt: now } });
      return { votes: total + 1, changed: true };
    }
    // Unvote by the kind stored at vote time, so a membership that changed since cannot skew the member count.
    tx.delete(voteRef);
    tx.update(itemRef, { votes: { total: Math.max(0, total - 1), members: Math.max(0, members - (vote.get('kind') === 'member' ? 1 : 0)), lastAt: now } });
    return { votes: Math.max(0, total - 1), changed: true };
  });
  if (result.changed) resetIdeasCache();
  return { id: itemId, supported, votes: result.votes };
}

/** Deletes the account's vote documents (recomputed for every backlog item). Counters stay, like `demand`. Used by eraseAccountFeedback. */
export async function eraseAccountVotes(uid: string): Promise<void> {
  const db = firestore();
  const items = await db.collection('productBacklog').get();
  await Promise.all(items.docs.map((item) => db.collection('productBacklogVotes').doc(voteId(item.id, uid)).delete()));
  resetIdeasCache();
}

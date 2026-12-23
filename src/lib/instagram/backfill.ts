// One-time backfill of past projects, run by an operator (scripts/instagram/backfill.ts). It only creates queue entries;
// the sweep publishes them oldest `nextAt` first, one project at a time. No server-only imports: node runs it directly.
import type { Firestore } from 'firebase-admin/firestore';
import { INSTAGRAM_COLLECTION, isBackfillEligible, isProjectSlug } from './content.ts';
import { isSyntheticProject } from '../seo/publication.ts';

export type BackfillResult =
  | { slug: string; ok: true; status: 'open' | 'closed'; title: string; importedFrom?: string; nextAt: number; applied: boolean }
  | { slug: string; ok: false; reason: string };

const exists = (error: unknown) => (error as { code?: unknown }).code === 6 || /ALREADY_EXISTS/.test(String((error as Error).message));

/** Why a record may not be backfilled. The rule itself is `isBackfillEligible`; this only words the refusal. */
function refusal(record: Record<string, unknown>): string {
  if (isSyntheticProject(record)) return 'synthetic project (sample, unreal or AI agent)';
  if (record.origin === 'external' || record.sourceId) return 'external listing';
  if (record.status !== 'open' && record.status !== 'closed') return `status is ${String(record.status)}`;
  return 'not listable (private, or without a title or description)';
}

/** Queues the eligible slugs in the given order, `spacingMs` apart, starting now. Writes only with `commit`. */
export async function backfillInstagramPosts(db: Firestore, slugs: readonly string[], options: { spacingMs: number; now: number; commit: boolean }): Promise<BackfillResult[]> {
  const { spacingMs, now, commit } = options;
  if (!(spacingMs > 0)) throw new Error('spacing must be positive: it is what keeps the publishing order');
  const results: BackfillResult[] = [];
  const seen = new Set<string>();
  let position = 0;
  for (const slug of slugs) {
    const refuse = (reason: string) => results.push({ slug, ok: false, reason });
    if (!isProjectSlug(slug)) { refuse('not a project slug (external listings are never posted)'); continue; }
    if (seen.has(slug)) { refuse('listed twice'); continue; }
    seen.add(slug);
    const record = (await db.collection('projects').doc(slug).get()).data();
    if (!record) { refuse('no such project (deleted?)'); continue; }
    if (!isBackfillEligible(record)) { refuse(refusal(record)); continue; }
    const ref = db.collection(INSTAGRAM_COLLECTION).doc(slug);
    const existing = (await ref.get()).data();
    const already = (state: unknown) => `already has a queue entry (state ${String(state)})`;
    if (existing) { refuse(already(existing.state)); continue; }
    const nextAt = now + position * spacingMs;
    if (commit) {
      try {
        await ref.create({ state: 'pending', attempts: 0, createdAt: now, scheduledAt: nextAt, nextAt, backfill: true, steps: {} });
      } catch (error) {
        if (!exists(error)) throw error;
        refuse(already('created just now'));
        continue;
      }
    }
    position++;
    const importedFrom = (record.importSource as { provider?: unknown } | undefined)?.provider;
    results.push({ slug, ok: true, status: record.status, title: String(record.title), ...(typeof importedFrom === 'string' ? { importedFrom } : {}), nextAt, applied: commit });
  }
  return results;
}

// Takedown and correction reports about external listings (brief 2.4). Pure library: no Next.js, no `@/` alias and no
// `server-only`, so the route and the tests run the same function. It sends no email and no Slack message, and it
// works whether or not the section is switched on: a takedown must always be possible.
import { z } from 'zod';
import type { Firestore } from 'firebase-admin/firestore';
import {
  EXTERNAL_REPORTS_COLLECTION, addReport, getListing, getSource, listingDocId, patchSource, removedShell, setSuppression, writeListing,
  type ReportDoc, type ReportKind,
} from './store.ts';
import type { ExternalSourceId } from './types.ts';
import { isExternalSlug } from './types.ts';

export const REPORT_MESSAGE_MIN = 10;
export const REPORT_MESSAGE_MAX = 1000;
export const REPORT_CONTACT_MAX = 200;
export const REPORT_SLUG_MAX = 300;
export const REPORT_BREAKER_COUNT = 3;
export const REPORT_BREAKER_WINDOW_MS = 24 * 3_600_000;

// Control characters (tabs and line breaks stay in the message; the one-line contact loses them too).
const stripControl = (value: string) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '');
const stripControlLine = (value: string) => value.replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ').trim();

export const reportBodySchema = z.object({
  slug: z.string().max(REPORT_SLUG_MAX).refine((value) => isExternalSlug(value) && parseExternalSlug(value) !== null, 'not an external slug'),
  kind: z.enum(['removal', 'claim', 'correction']),
  message: z.string().max(REPORT_MESSAGE_MAX * 2).transform((value) => stripControl(value).trim())
    .pipe(z.string().min(REPORT_MESSAGE_MIN).max(REPORT_MESSAGE_MAX)),
  // Kept as typed (a person may give an address, a phone number or a name): only control characters go.
  contact: z.string().max(REPORT_CONTACT_MAX * 2).transform(stripControlLine).pipe(z.string().max(REPORT_CONTACT_MAX)).optional(),
  // Honeypot: a person never sees this field, a form-filling bot does.
  website: z.literal('').optional(),
});
export type ReportBody = z.infer<typeof reportBodySchema>;

/** `ext:<sourceId>:<externalId>`; the external id may itself contain colons. */
export function parseExternalSlug(slug: string): { sourceId: string; externalId: string } | null {
  if (!isExternalSlug(slug)) return null;
  const rest = slug.slice('ext:'.length);
  const cut = rest.indexOf(':');
  if (cut <= 0 || cut === rest.length - 1) return null;
  return { sourceId: rest.slice(0, cut), externalId: rest.slice(cut + 1) };
}

export type ReportDeps = {
  now: number | (() => number);
  log: (event: string, fields?: Record<string, string | number | boolean | null | undefined>, severity?: 'ERROR' | 'WARNING' | 'INFO') => void;
  /** Drops the cached public reads (revalidateTag in the route). */
  revalidate: () => void;
};

/**
 * Always resolves to `{ ok: true }` for a well-formed request, an unknown slug included, so the answer cannot be used
 * to probe which listings exist. A report is stored only when the source or the listing is known.
 */
export async function handleReport(db: Firestore, input: ReportBody, deps: ReportDeps): Promise<{ ok: true }> {
  const now = typeof deps.now === 'function' ? deps.now() : deps.now;
  const parsed = parseExternalSlug(input.slug);
  if (!parsed) return { ok: true };
  const { sourceId, externalId } = parsed;
  const id = listingDocId(sourceId, externalId);
  const [listing, source] = await Promise.all([getListing(db, id), getSource(db, sourceId)]);
  if (!listing && !source) return { ok: true };

  const report: ReportDoc = {
    slug: input.slug, sourceId: sourceId as ExternalSourceId, kind: input.kind as ReportKind, message: input.message,
    ...(input.contact ? { contact: input.contact } : {}), status: 'open', createdAt: now, matched: Boolean(listing),
  };
  const reportId = await addReport(db, report);

  // A listing already removed keeps its original endedAt and suppression; only the report is new.
  if (input.kind === 'removal' && listing && listing.status !== 'removed') {
    // Text and link go at once; ids, hashes and the fingerprint stay so the same listing is never published again.
    await writeListing(db, id, removedShell(listing, now));
    await setSuppression(db, id, { sourceId: listing.sourceId, reason: 'takedown', at: now, by: 'report' });
    // Ids only: no listing text, contact or message ever reaches the log.
    deps.log('external_listing_removed', { slug: input.slug, sourceId, reportId }, 'INFO');
    try { deps.revalidate(); } catch { deps.log('external_revalidate_failed', { sourceId }, 'WARNING'); }
  }

  await checkCircuit(db, sourceId, source, now, deps);
  return { ok: true };
}

async function checkCircuit(db: Firestore, sourceId: string, source: Awaited<ReturnType<typeof getSource>>, now: number, deps: ReportDeps): Promise<void> {
  if (!source || source.pausedReason) return;
  const snapshot = await db.collection(EXTERNAL_REPORTS_COLLECTION).where('sourceId', '==', sourceId).get();
  // Only removal reports about listings that existed count, by distinct listing: junk slugs, claims, corrections and
  // repeats of one listing are stored for the reviewer but cannot pause the source. Filtered in memory (no composite index).
  const slugs = new Set<string>();
  for (const doc of snapshot.docs) {
    const report = doc.data() as ReportDoc;
    if (report.kind === 'removal' && report.matched === true && Number(report.createdAt) >= now - REPORT_BREAKER_WINDOW_MS) slugs.add(report.slug);
  }
  const recent = slugs.size;
  if (recent < REPORT_BREAKER_COUNT) return;
  await patchSource(db, sourceId, { pausedReason: 'reports' });
  deps.log('external_reports_circuit_open', { sourceId, removedListings24h: recent }, 'ERROR');
}

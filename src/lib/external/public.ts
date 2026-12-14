// Public view of a stored listing. Pure: no Firestore, no server-only. The public shape is built field by field,
// never by spreading the stored document, so classification detail, hold reasons, hashes, the fingerprint and
// audit marks cannot reach a card even if the stored shape grows.
import { staleAfterMs } from './cadence.ts';
import type { SourceAdapter, SourceLicence } from './licence.ts';
import { isHostAllowedForSource } from './policy.ts';
import { validateAdapter } from './registry.ts';
import type { StoredListing, StoredSource } from './store.ts';
import { externalSlug } from './types.ts';
import type { ExternalPay, ExternalProject } from './types.ts';

/** Whether the listing may be shown now: published and not past its end date. */
export function isVisible(listing: Pick<StoredListing, 'status' | 'expiresAt'>, now: number): boolean {
  return listing.status === 'active' && typeof listing.expiresAt === 'number' && listing.expiresAt > now;
}

/**
 * Whether a source's listings may be shown at all. If the pulls stop, the section empties: a job that left the
 * source's site must not be shown, so the last complete pull must be younger than the source's cadence plus two
 * licence floors (`staleAfterMs`: 180 minutes at an hourly source, 26 hours at a daily one).
 */
export function sourceIsLive(source: StoredSource | null | undefined, licence: Pick<SourceLicence, 'minIntervalMinutes'>, now: number): boolean {
  if (!source || source.enabled !== true) return false;
  if (source.pausedReason) return false;
  if (source.surfaces?.feed !== true) return false;
  const last = source.lastCompletePullAt;
  if (typeof last !== 'number' || !Number.isFinite(last)) return false;
  return now - last <= staleAfterMs(licence, source);
}

/** Read-time licence check: any problem with the adapter now (stale evidence, a blocked host) hides the whole source. */
export function adapterIsServable(adapter: Pick<SourceAdapter, 'id' | 'licence' | 'hosts'> & Partial<SourceAdapter>, now: number): boolean {
  return validateAdapter(adapter as SourceAdapter, { now }).length === 0;
}

/** Read-time original-source rule: the stored link must still be an https page on one of the adapter's allowed, unblocked hosts. */
export function linkIsAllowed(listing: Pick<StoredListing, 'sourceUrl'>, adapter: Pick<SourceAdapter, 'hosts'>): boolean {
  return typeof listing.sourceUrl === 'string' && isHostAllowedForSource(listing.sourceUrl, adapter.hosts);
}

function publicPay(pay: ExternalPay | undefined): ExternalPay | undefined {
  if (!pay) return undefined;
  const out: ExternalPay = { currency: pay.currency, period: pay.period };
  if (typeof pay.min === 'number') out.min = pay.min;
  if (typeof pay.max === 'number') out.max = pay.max;
  return out;
}

/**
 * The public card data, or null when the stored listing cannot be shown honestly (an unclear market, or an
 * application route other than the source's own page or form).
 */
export function toExternalProject(stored: StoredListing, source: { name: string; url: string }): ExternalProject | null {
  if (stored.market !== 'israel' && stored.market !== 'abroad') return null;
  if (stored.applyMode !== 'external-link' && stored.applyMode !== 'source-form') return null;
  const project: ExternalProject = {
    origin: 'external',
    slug: externalSlug(stored.sourceId, stored.externalId),
    sourceId: stored.sourceId,
    sourceName: source.name,
    sourceUrl: stored.sourceUrl,
    title: stored.title,
    organisation: stored.organisation,
    location: stored.location,
    market: stored.market,
    workMode: stored.workMode,
    applyMode: stored.applyMode,
    employmentKind: stored.employmentKind,
    category: stored.category,
    skills: [],
    postedAt: stored.postedAt,
    fetchedAt: stored.fetchedAt,
    expiresAt: stored.expiresAt,
  };
  const pay = publicPay(stored.pay);
  if (pay) project.pay = pay;
  if (typeof stored.excerpt === 'string' && stored.excerpt !== '') project.excerpt = stored.excerpt;
  return project;
}

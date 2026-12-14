import { createSeenSet, fingerprint } from './dedupe.ts';
import { unnamedEmployerAllowed } from './decide.ts';
import type { UnnamedEmployerSetting } from './decide.ts';
import type { SeenSet } from './dedupe.ts';
import type { NormalisedListing } from './normalise.ts';
import { totalRemoved } from './scrub.ts';
import type {
  ExternalCandidate,
  ExternalEmploymentKind,
  ExternalMarket,
  ExternalPay,
  ExternalSourceId,
  ExternalWorkMode,
} from './types.ts';

export { createSeenSet };
export type { SeenSet };

/** Evaluation order; the first that applies is the only one reported. */
export const PREFILTER_REASONS = ['expired', 'not-freelance-type', 'anonymous-recipient', 'unsafe-text', 'duplicate'] as const;
export type PrefilterReason = (typeof PREFILTER_REASONS)[number];

export type PrefilterPolicy = {
  kindByEmploymentType: Readonly<Record<string, ExternalEmploymentKind>>;
  maxAgeDays: number;
  maxLifetimeDays: number;
  maxScrubRemovals: number;
  marketHint: ExternalMarket;
  /** True when the source's remote flag is a real work-mode signal (a missing flag still never means on-site). */
  remoteIsWorkMode: boolean;
  /**
   * Lowest figure that can honestly be shown as a monthly pay. Some feeds mix hourly and per-job rates into the same
   * salary field, so a pay is built only when every figure present is at or above this floor; otherwise it is dropped
   * (and counted), never shown as "per month".
   */
  monthlyPayFloor: number;
};

export const DEFAULT_PREFILTER_LIMITS = { maxAgeDays: 90, maxLifetimeDays: 30, maxScrubRemovals: 5 } as const;

export type PrefilterContext = {
  sourceId: ExternalSourceId;
  now: number;
  seen: SeenSet;
  /** The source's operator-set setting (absent means `hold`) and its own hosts; read by step 3 through `unnamedEmployerAllowed`. */
  unnamedEmployer?: UnnamedEmployerSetting;
  hosts?: readonly string[];
};

export type PrefilterResult =
  | { outcome: 'candidate'; candidate: ExternalCandidate; payDropped?: boolean }
  | { outcome: 'drop'; reason: PrefilterReason };

const DAY_MS = 86_400_000;

function drop(reason: PrefilterReason): PrefilterResult {
  return { outcome: 'drop', reason };
}

export function prefilter(listing: NormalisedListing, policy: PrefilterPolicy, ctx: PrefilterContext): PrefilterResult {
  // 1 expired
  if (listing.expiresAt !== null && listing.expiresAt <= ctx.now) return drop('expired');
  if (listing.publishedAt < ctx.now - policy.maxAgeDays * DAY_MS) return drop('expired');

  // 2 type
  const type = listing.employmentType.trim();
  if (!Object.hasOwn(policy.kindByEmploymentType, type)) return drop('not-freelance-type');
  const employmentKind = policy.kindByEmploymentType[type];

  // 3 held: no named recipient, unless the source's setting is `review` and the application is on the source's own site
  // (every candidate the prefilter builds applies through an external link to the listing page on an allowed host).
  if (
    listing.organisation === '' &&
    !unnamedEmployerAllowed({ setting: ctx.unnamedEmployer, applyMode: 'external-link', sourceUrl: listing.sourceUrl, hosts: ctx.hosts })
  ) return drop('anonymous-recipient');

  // 4 unsafe text
  if (
    listing.title === '' ||
    totalRemoved(listing.scrub.title) > policy.maxScrubRemovals ||
    totalRemoved(listing.scrub.organisation) > policy.maxScrubRemovals ||
    totalRemoved(listing.scrub.excerpt) > policy.maxScrubRemovals
  ) {
    return drop('unsafe-text');
  }

  // 5 duplicate
  const fp = fingerprint(listing.title, listing.organisation, listing.excerpt);
  if (ctx.seen.has(ctx.sourceId, listing.externalId, fp)) return drop('duplicate');
  ctx.seen.add(ctx.sourceId, listing.externalId, fp);

  // 6 candidate
  const workMode: ExternalWorkMode = policy.remoteIsWorkMode && listing.remote === true ? 'remote' : 'unknown';
  let pay: ExternalPay | undefined;
  let payDropped = false;
  if (listing.salaryMin !== null || listing.salaryMax !== null) {
    const figures = [listing.salaryMin, listing.salaryMax].filter((value): value is number => value !== null);
    if (figures.every((value) => value >= policy.monthlyPayFloor)) {
      pay = { currency: 'ILS', period: 'month' };
      if (listing.salaryMin !== null) pay.min = listing.salaryMin;
      if (listing.salaryMax !== null) pay.max = listing.salaryMax;
    } else payDropped = true;
  }
  const expiresAt = Math.min(listing.expiresAt ?? Infinity, ctx.now + policy.maxLifetimeDays * DAY_MS);

  const candidate: ExternalCandidate = {
    sourceId: ctx.sourceId,
    externalId: listing.externalId,
    sourceUrl: listing.sourceUrl,
    title: listing.title,
    organisation: listing.organisation,
    location: listing.location,
    employmentKind,
    workMode,
    applyMode: 'external-link',
    ...(pay ? { pay } : {}),
    postedAt: listing.publishedAt,
    expiresAt,
    marketHint: policy.marketHint,
    categoryHint: listing.category,
    excerpt: listing.excerpt,
    contentHash: listing.contentHash,
    fingerprint: fp,
  };
  return { outcome: 'candidate', candidate, ...(payDropped ? { payDropped } : {}) };
}

export type PrefilterReport = { candidates: number; payDropped: number; dropped: Record<PrefilterReason, number> };

export function createPrefilterReport(): PrefilterReport {
  return { candidates: 0, payDropped: 0, dropped: { expired: 0, 'not-freelance-type': 0, 'anonymous-recipient': 0, 'unsafe-text': 0, duplicate: 0 } };
}

export function tallyPrefilter(report: PrefilterReport, result: PrefilterResult): void {
  if (result.outcome === 'candidate') { report.candidates++; if (result.payDropped) report.payDropped++; }
  else report.dropped[result.reason]++;
}

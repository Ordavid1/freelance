// Public and pipeline types for external listings (plan 6.4). Source-agnostic: only the id union grows per adapter.

export type ExternalSourceId = 'drushimavodot';
export type ExternalMarket = 'israel' | 'abroad' | 'unclear';
export type ExternalWorkMode = 'remote' | 'hybrid' | 'onsite' | 'unknown';
export type ExternalApplyMode = 'external-link' | 'source-form' | 'anonymous-recipient' | 'unclear';
export type ExternalEmploymentKind = 'freelance' | 'contract' | 'project' | 'part_time';
export type ExternalStatus = 'held' | 'active' | 'expired' | 'removed' | 'claimed';

/** Pay exactly as published, never converted. */
export type ExternalPay = { min?: number; max?: number; currency: 'ILS'; period: 'month' };

/** Prefilter output, before any classification. Epoch milliseconds for dates. */
export type ExternalCandidate = {
  sourceId: ExternalSourceId;
  externalId: string;
  sourceUrl: string;
  title: string;
  organisation: string;
  location: string;
  employmentKind: ExternalEmploymentKind;
  workMode: ExternalWorkMode;
  applyMode: 'external-link';
  pay?: ExternalPay;
  postedAt: number;
  expiresAt: number;
  marketHint: ExternalMarket;
  categoryHint: string;
  /** Verbatim, scrubbed; this source has no Hebrew summary of ours. */
  excerpt: string;
  summaryHe?: string;
  contentHash: string;
  fingerprint: string;
};

/** Generic adapter output, one record as the source published it (before normalise). */
export type RawListing = {
  externalId: string;
  title: string;
  organisation: string;
  location: string;
  employmentType: string;
  category: string;
  remote: boolean | null;
  salaryMin: number | null;
  salaryMax: number | null;
  description: string;
  url: string;
  publishedAt: string;
  updatedAt: string | null;
  expiresAt: string | null;
};

export type ExternalSlug = `ext:${string}`;

/**
 * Public shape of an external listing. Deliberately NOT assignable to the app's `Project`:
 * the `origin` discriminant is absent from Project, and Project's required fields (description,
 * budget, client, proposals, ...) are absent here, so a card can never be taken for a platform project
 * (no proposal counter, no client history). tests/external-types.typecheck.ts pins this.
 */
export type ExternalProject = {
  origin: 'external';
  slug: ExternalSlug;
  sourceId: ExternalSourceId;
  sourceName: string;
  /** Listing page at the source: the only place the application happens. */
  sourceUrl: string;
  title: string;
  organisation: string;
  location: string;
  market: Exclude<ExternalMarket, 'unclear'>;
  workMode: ExternalWorkMode;
  applyMode: 'external-link' | 'source-form';
  employmentKind: ExternalEmploymentKind;
  category: string;
  skills: string[];
  pay?: ExternalPay;
  excerpt?: string;
  summaryHe?: string;
  postedAt: number;
  fetchedAt: number;
  expiresAt: number;
};

/** Slug for an external listing; the prefix keeps it out of the native `/projects/<slug>` namespace. */
export function externalSlug(sourceId: string, externalId: string): ExternalSlug {
  return `ext:${sourceId}:${externalId}`;
}

export function isExternalSlug(value: string): value is ExternalSlug {
  return value.startsWith('ext:');
}

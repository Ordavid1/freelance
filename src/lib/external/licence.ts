// Licence profile and adapter shape (plan 6.2): policy as data, so adding a source cannot skip the review.
import type { RawListing } from './types.ts';

export type LicenceBasis =
  | 'official-api'
  | 'syndication-feed'
  | 'open-data-licence'
  | 'partner-agreement'
  | 'publisher-submission'
  | 'vendor-licence' // needs an originalSource mapping
  | 'owner-approved-minimal'; // needs an approval record; never for a hard-blocked source

export type SourceApproval = { by: string; on: string; ref: string; expiresOn: string };

export type SourceLicence = {
  basis: LicenceBasis;
  evidenceUrl: string;
  /** ISO date; the registry test fails when older than 90 days. */
  checkedOn: string;
  approval?: SourceApproval;
  attribution: { text: string; linkTo: 'source-listing' | 'apply-link'; logo: false };
  storage: { maxAgeHours: number | null; mayCacheText: boolean };
  display: { scope: 'signed-in' | 'public' };
  surfaces: { feed: boolean; mcp: boolean };
  forbids: ReadonlyArray<'search-engine-feed' | 'signup-gating' | 'bulk-redistribution'>;
  minIntervalMinutes: number;
  fetch: {
    discovery: 'documented-endpoint' | 'sitemap' | 'filtered-listing';
    maxPagesPerDay: number;
    minSecondsBetweenRequests: number;
  };
  /** vendor-licence only: how each record's own host is found. */
  originalSource?: { sourceField: string; hostFrom: 'source-field' | 'posting-url' | 'both' };
};

export type FetchBatchResult = {
  items: RawListing[];
  nextCursor: string | null;
  meta?: Record<string, unknown>;
};

export type SourceAdapter = {
  id: string;
  name: string;
  licence: SourceLicence;
  /** https allow-list handed to safe fetch. */
  hosts: readonly string[];
  /** `deps` is typed `unknown` here; each adapter narrows it (fetch function, clock) itself. */
  fetchBatch(args: { cursor: string | null; deps: unknown }): Promise<FetchBatchResult>;
};

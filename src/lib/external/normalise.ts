import { createHash } from 'node:crypto';
import { z } from 'zod';
import { isHostAllowedForSource } from './policy.ts';
import { scrubText } from './scrub.ts';
import type { ScrubCounts } from './scrub.ts';
import type { ExternalSourceId, RawListing } from './types.ts';

export type NormalisedListing = {
  sourceId: ExternalSourceId;
  externalId: string;
  title: string;
  organisation: string;
  location: string;
  category: string;
  employmentType: string;
  remote: boolean | null;
  salaryMin: number | null;
  salaryMax: number | null;
  sourceUrl: string;
  /** Epoch milliseconds. */
  publishedAt: number;
  updatedAt: number | null;
  expiresAt: number | null;
  excerpt: string;
  scrub: { excerpt: ScrubCounts; title: ScrubCounts; organisation: ScrubCounts };
  contentHash: string;
};

export type NormaliseContext = {
  sourceId: ExternalSourceId;
  allowedHosts: readonly string[];
  fetchedAt: number;
  excerptMax?: number;
  organisationMax?: number;
  titleMax?: number;
};

export type NormaliseResult = { ok: true; listing: NormalisedListing } | { ok: false; reason: 'invalid-record' };

const salary = z.number().finite().min(0).nullable();
const isoDate = z.string().max(64).refine((s) => !Number.isNaN(Date.parse(s)), 'unparseable date');

const rawSchema = z.object({
  externalId: z.string().min(1).max(200),
  title: z.string(),
  organisation: z.string(),
  location: z.string(),
  employmentType: z.string(),
  category: z.string(),
  remote: z.boolean().nullable(),
  salaryMin: salary,
  salaryMax: salary,
  description: z.string(),
  url: z.string().max(2000),
  publishedAt: isoDate,
  updatedAt: isoDate.nullable(),
  expiresAt: isoDate.nullable(),
}); // z.object strips unknown keys

/**
 * https URL on an exactly allow-listed, policy-allowed host, no credentials or port. Path and query are kept
 * as given (tracking parameters included: the source's terms ask for the link unchanged); only the fragment is dropped.
 */
export function canonicalListingUrl(url: string, allowedHosts: readonly string[]): string | null {
  if (typeof url !== 'string') return null;
  const raw = url.trim();
  if (!isHostAllowedForSource(raw, allowedHosts)) return null;
  const hashAt = raw.indexOf('#');
  const noFragment = hashAt === -1 ? raw : raw.slice(0, hashAt);
  try {
    const u = new URL(noFragment);
    return `https://${u.hostname}${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function normaliseListing(raw: RawListing, ctx: NormaliseContext): NormaliseResult {
  const parsed = rawSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'invalid-record' };
  const r = parsed.data;

  const sourceUrl = canonicalListingUrl(r.url, ctx.allowedHosts);
  if (sourceUrl === null) return { ok: false, reason: 'invalid-record' };

  const title = scrubText(r.title, { maxLength: ctx.titleMax ?? 120, keepLineBreaks: false });
  const organisation = scrubText(r.organisation, { maxLength: ctx.organisationMax ?? 80, keepLineBreaks: false });
  const location = scrubText(r.location, { maxLength: 120, keepLineBreaks: false });
  const category = scrubText(r.category, { maxLength: 80, keepLineBreaks: false });
  const excerpt = scrubText(r.description, { maxLength: ctx.excerptMax ?? 400, keepLineBreaks: true });

  const publishedAt = Date.parse(r.publishedAt);
  const updatedAt = r.updatedAt === null ? null : Date.parse(r.updatedAt);
  const expiresAt = r.expiresAt === null ? null : Date.parse(r.expiresAt);
  const employmentType = r.employmentType.trim();

  const contentHash = sha256Hex(
    JSON.stringify({
      title: title.text,
      organisation: organisation.text,
      location: location.text,
      category: category.text,
      employmentType,
      excerpt: excerpt.text,
      pay: [r.salaryMin, r.salaryMax],
      sourceUrl,
      expiresAt,
    }),
  );

  return {
    ok: true,
    listing: {
      sourceId: ctx.sourceId,
      externalId: r.externalId,
      title: title.text,
      organisation: organisation.text,
      location: location.text,
      category: category.text,
      employmentType,
      remote: r.remote,
      salaryMin: r.salaryMin,
      salaryMax: r.salaryMax,
      sourceUrl,
      publishedAt,
      updatedAt,
      expiresAt,
      excerpt: excerpt.text,
      scrub: { excerpt: excerpt.removed, title: title.removed, organisation: organisation.removed },
      contentHash,
    },
  };
}

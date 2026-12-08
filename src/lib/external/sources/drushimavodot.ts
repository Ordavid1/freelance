// DrushimAvodot partner feed (brief section 3): the only source-specific file. Uses the documented JSON feed
// and nothing else on that site; no page is ever fetched.
import { z } from 'zod';
import { createSeenSet, prefilter, createPrefilterReport, tallyPrefilter, PREFILTER_REASONS } from '../prefilter.ts';
import type { PrefilterPolicy, PrefilterReason } from '../prefilter.ts';
import { externalFetchJson } from '../fetch.ts';
import type { ExternalFetchOptions } from '../fetch.ts';
import type { FetchBatchResult, SourceAdapter, SourceLicence } from '../licence.ts';
import { normaliseListing } from '../normalise.ts';
import { addScrubCounts, EMPTY_SCRUB_COUNTS } from '../scrub.ts';
import type { ScrubCounts } from '../scrub.ts';
import type { ExternalCandidate, RawListing } from '../types.ts';

export const SOURCE_ID = 'drushimavodot' as const;
export const FEED_HOST = 'www.drushimavodot.co.il';
export const FEED_PATH = '/api/jobs';
export const FIRST_PAGE_URL = `https://${FEED_HOST}${FEED_PATH}?limit=500`;
export const MAX_PAGES = 40;
const ATTRIBUTION_HOSTS: readonly string[] = ['drushimavodot.co.il', FEED_HOST];

export const LICENCE: SourceLicence = {
  basis: 'syndication-feed',
  evidenceUrl: 'https://www.drushimavodot.co.il/api/jobs/openapi.json',
  checkedOn: '2026-12-08',
  // The live attribution is stored from each response; this is the feed's own name for the source.
  attribution: { text: 'דרושים - עבודות', linkTo: 'source-listing', logo: false },
  storage: { maxAgeHours: null, mayCacheText: true },
  display: { scope: 'signed-in' },
  surfaces: { feed: true, mcp: false },
  forbids: [],
  minIntervalMinutes: 60,
  fetch: { discovery: 'documented-endpoint', maxPagesPerDay: 17 * 24, minSecondsBetweenRequests: 2 },
};

export const HOSTS: readonly string[] = [FEED_HOST];

export const DRUSHIMAVODOT_PREFILTER_POLICY: PrefilterPolicy = {
  kindByEmploymentType: { 'פרילנס': 'freelance', 'פרויקט': 'project', 'פרויקט זמני': 'project' },
  maxAgeDays: 90,
  maxLifetimeDays: 30,
  maxScrubRemovals: 5,
  marketHint: 'israel',
  remoteIsWorkMode: true,
  // The feed's OpenAPI calls the figures monthly, but its data mixes hourly and per-job rates into them (1,151 of 1,957 figures
  // are under 100 in a full pull); 3,000 a month is a floor no real monthly freelance pay in this feed falls under.
  monthlyPayFloor: 3000,
};

// ---------------------------------------------------------------- page reading

export type FeedAttribution = { name: string; url: string };

const dateField = z
  .string()
  .max(64)
  .refine((s) => !Number.isNaN(Date.parse(s)), 'unparseable date')
  .nullish();

// Requirements, responsibilities and benefits are deliberately absent: zod strips them at this boundary.
// The OpenAPI file says `id` is a string; the live feed sends an integer (checked 08-12-26). Accept both, store a string.
const idField = z.union([z.string().min(1).max(200), z.number().int().nonnegative().safe()]).transform(String);

const jobSchema = z.object({
  id: idField,
  title: z.string(),
  url: z.string().max(2000),
  company: z.string().nullish(),
  location: z.string().nullish(),
  category: z.string().nullish(),
  employment_type: z.string().nullish(),
  remote_work: z.boolean().nullish(),
  salary_min: z.number().finite().nullish(),
  salary_max: z.number().finite().nullish(),
  description: z.string().nullish(),
  published_at: dateField,
  updated_at: dateField,
  expires_at: dateField,
});

const pageSchema = z.object({
  total: z.number().int().min(0),
  next: z.string().max(2000).nullable(),
  attribution: z.object({ name: z.string().min(1).max(200), url: z.string().max(2000) }),
  jobs: z.array(z.unknown()),
});

function attributionHostOk(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && ATTRIBUTION_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

/** The feed URL, query kept as given, or null when it is not exactly the feed path on the allow-listed host over https. */
export function checkFeedUrl(raw: string, base?: string): string | null {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (u.hostname !== FEED_HOST || u.pathname !== FEED_PATH) return null;
  u.hash = '';
  return u.href;
}

function mapJob(input: unknown): RawListing | null {
  const parsed = jobSchema.safeParse(input);
  if (!parsed.success) return null;
  const j = parsed.data;
  // published_at can be null in the schema: fall back to updated_at; with neither the record is invalid.
  const publishedAt = j.published_at ?? j.updated_at ?? null;
  if (publishedAt === null) return null;
  return {
    externalId: j.id,
    title: j.title,
    organisation: j.company ?? '',
    location: j.location ?? '',
    employmentType: j.employment_type ?? '',
    category: j.category ?? '',
    remote: j.remote_work ?? null,
    salaryMin: j.salary_min ?? null,
    salaryMax: j.salary_max ?? null,
    description: j.description ?? '',
    url: j.url,
    publishedAt,
    updatedAt: j.updated_at ?? null,
    expiresAt: j.expires_at ?? null,
  };
}

function rawId(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const parsed = idField.safeParse((input as { id?: unknown }).id);
  return parsed.success ? parsed.data : null;
}

type PageRead =
  | { ok: true; next: string | null; total: number; attribution: FeedAttribution; items: RawListing[]; ids: string[]; skipped: number }
  | { ok: false; reason: string };

export function readPage(json: unknown): PageRead {
  const parsed = pageSchema.safeParse(json);
  if (!parsed.success) {
    const missingAttribution = parsed.error.issues.some((i) => i.path[0] === 'attribution');
    return { ok: false, reason: missingAttribution ? 'page-attribution-missing' : 'page-invalid' };
  }
  const page = parsed.data;
  if (!attributionHostOk(page.attribution.url)) return { ok: false, reason: 'page-attribution-host-rejected' };
  const items: RawListing[] = [];
  const ids: string[] = [];
  let skipped = 0;
  for (const job of page.jobs) {
    const id = rawId(job);
    // A malformed record that is still on the feed must not look "gone" to the expiry plan.
    if (id !== null) ids.push(id);
    const mapped = mapJob(job);
    if (mapped === null) skipped++;
    else items.push(mapped);
  }
  return { ok: true, next: page.next, total: page.total, attribution: { name: page.attribution.name, url: page.attribution.url }, items, ids, skipped };
}

// ---------------------------------------------------------------- full pull

export type FullPull = {
  complete: boolean;
  incompleteReason?: string;
  pages: number;
  requests: number;
  total: number;
  items: RawListing[];
  uniqueIds: number;
  /** Every id the feed returned, malformed records included. */
  ids: ReadonlySet<string>;
  skippedMalformed: number;
  attribution: FeedAttribution | null;
  durationMs: number;
};

export type PullDeps = { fetchJson: (url: string) => Promise<unknown>; now: () => number };

function errorText(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 200);
}

export async function fetchFullPull(deps: PullDeps): Promise<FullPull> {
  const started = deps.now();
  const items: RawListing[] = [];
  const ids = new Set<string>();
  const visited = new Set<string>();
  let url = FIRST_PAGE_URL;
  let pages = 0;
  let requests = 0;
  let total = 0;
  let skipped = 0;
  let attribution: FeedAttribution | null = null;
  let incompleteReason: string | undefined;
  let chained = false;

  for (;;) {
    if (visited.has(url)) { incompleteReason = 'next-loop'; break; }
    if (pages >= MAX_PAGES) { incompleteReason = 'page-cap'; break; }
    visited.add(url);
    requests++;
    let json: unknown;
    try {
      json = await deps.fetchJson(url);
    } catch (e) {
      incompleteReason = `fetch-failed: ${errorText(e)}`;
      break;
    }
    const page = readPage(json);
    if (!page.ok) { incompleteReason = page.reason; break; }
    pages++;
    total = page.total;
    attribution = page.attribution;
    skipped += page.skipped;
    for (const item of page.items) items.push(item);
    for (const id of page.ids) ids.add(id);
    if (page.next === null) { chained = true; break; }
    const nextUrl = checkFeedUrl(page.next, url);
    if (nextUrl === null) { incompleteReason = 'next-url-rejected'; break; }
    url = nextUrl;
  }

  if (incompleteReason === undefined && chained) {
    const tolerance = Math.max(1, Math.floor(total * 0.01));
    if (Math.abs(ids.size - total) > tolerance) incompleteReason = `ids-mismatch: ${ids.size} unique ids against total ${total}`;
  }

  return {
    complete: incompleteReason === undefined && chained,
    ...(incompleteReason !== undefined ? { incompleteReason } : {}),
    pages,
    requests,
    total,
    items,
    uniqueIds: ids.size,
    ids,
    skippedMalformed: skipped,
    attribution,
    durationMs: Math.max(0, deps.now() - started),
  };
}

// ---------------------------------------------------------------- expiry

export type ExpiryPlan = {
  expireIds: string[];
  reason: 'ok' | 'incomplete-pull' | 'no-previous-pull' | 'suspicious-shrink';
  error?: string;
};

/** Expires what the previous complete pull had and this complete pull lacks; never on a partial or implausibly small pull. */
export function planExpiry(args: { previousCompleteIds: ReadonlySet<string> | null; pull: Pick<FullPull, 'complete' | 'ids'> }): ExpiryPlan {
  const { previousCompleteIds: previous, pull } = args;
  if (!pull.complete) return { expireIds: [], reason: 'incomplete-pull' };
  if (previous === null) return { expireIds: [], reason: 'no-previous-pull' };
  if (pull.ids.size < previous.size / 2) {
    return {
      expireIds: [],
      reason: 'suspicious-shrink',
      error: `ERROR drushimavodot: complete pull returned ${pull.ids.size} ids against ${previous.size} in the previous complete pull; nothing expired`,
    };
  }
  const expireIds: string[] = [];
  for (const id of previous) if (!pull.ids.has(id)) expireIds.push(id);
  return { expireIds, reason: 'ok' };
}

// ---------------------------------------------------------------- adapter (one page per call)

export type DrushimavodotFetchDeps = Pick<ExternalFetchOptions, 'userAgent' | 'acquireSlot' | 'fetch'>;

export const adapter: SourceAdapter = {
  id: SOURCE_ID,
  name: 'דרושים - עבודות',
  licence: LICENCE,
  hosts: HOSTS,
  async fetchBatch({ cursor, deps }): Promise<FetchBatchResult> {
    const d = deps as DrushimavodotFetchDeps;
    const url = cursor === null ? FIRST_PAGE_URL : checkFeedUrl(cursor);
    if (url === null) throw new Error('drushimavodot: cursor is not a feed URL');
    const json = await externalFetchJson(url, { adapterHosts: HOSTS, userAgent: d.userAgent, acquireSlot: d.acquireSlot, fetch: d.fetch });
    const page = readPage(json);
    if (!page.ok) throw new Error(`drushimavodot: ${page.reason}`);
    const nextCursor = page.next === null ? null : checkFeedUrl(page.next, url);
    if (page.next !== null && nextCursor === null) throw new Error('drushimavodot: next-url-rejected');
    return { items: page.items, nextCursor, meta: { total: page.total, attribution: page.attribution, ids: page.ids, skippedMalformed: page.skipped } };
  },
};

// ---------------------------------------------------------------- dry run

export type PullFacts = Omit<FullPull, 'items' | 'ids'> & { listings: number };

export type DrushimavodotRunResult = {
  sourceId: typeof SOURCE_ID;
  now: number;
  pull: PullFacts;
  invalidRecords: number;
  outcomes: Record<PrefilterReason | 'candidate', number>;
  /** Candidates whose published salary figure was below the monthly floor and was therefore not shown. */
  payDropped: number;
  candidates: ExternalCandidate[];
  scrub: ScrubCounts;
  countsByEmploymentType: Record<string, number>;
  /** The full pull, for planExpiry; carries ids only, no listing text. */
  idSet: ReadonlySet<string>;
};

export async function runDrushimavodotPull(deps: PullDeps): Promise<DrushimavodotRunResult> {
  const pull = await fetchFullPull(deps);
  const now = deps.now();
  const seen = createSeenSet();
  const report = createPrefilterReport();
  const candidates: ExternalCandidate[] = [];
  const countsByEmploymentType: Record<string, number> = Object.create(null) as Record<string, number>;
  let scrub = EMPTY_SCRUB_COUNTS;
  let invalidRecords = 0;

  for (const item of pull.items) {
    const key = item.employmentType.trim();
    countsByEmploymentType[key] = (countsByEmploymentType[key] ?? 0) + 1;
    const normalised = normaliseListing(item, { sourceId: SOURCE_ID, allowedHosts: HOSTS, fetchedAt: now });
    if (!normalised.ok) {
      invalidRecords++;
      continue;
    }
    const l = normalised.listing;
    scrub = addScrubCounts(addScrubCounts(addScrubCounts(scrub, l.scrub.excerpt), l.scrub.title), l.scrub.organisation);
    const result = prefilter(l, DRUSHIMAVODOT_PREFILTER_POLICY, { sourceId: SOURCE_ID, now, seen });
    tallyPrefilter(report, result);
    if (result.outcome === 'candidate') candidates.push(result.candidate);
  }

  const outcomes = { candidate: report.candidates, ...report.dropped } as Record<PrefilterReason | 'candidate', number>;
  for (const reason of PREFILTER_REASONS) outcomes[reason] ??= 0;
  const { items, ids, ...facts } = pull;
  return {
    sourceId: SOURCE_ID,
    now,
    pull: { ...facts, listings: items.length },
    invalidRecords,
    outcomes,
    payDropped: report.payDropped,
    candidates,
    scrub,
    countsByEmploymentType,
    idSet: ids,
  };
}

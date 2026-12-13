// Pure model of the "opportunities from the web" section: response parsing, the loader, chips, filters and paging.
// No React and no reader import, so the component stays thin and every rule here is testable offline.
import type { ExternalProject, ExternalWorkMode } from '@/lib/external/types';
import { categories } from '@/lib/seo/categories';

export const FIRST_PAGE = 12;
export const ENDPOINT = '/api/external/projects';

export type SectionSource = { id: string; name: string; url: string };
export type SectionData = { items: ExternalProject[]; sources: SectionSource[] };
export type SectionFilters = { workMode: string | null; category: string | null; market: string | null };

const WORK_MODES: readonly ExternalWorkMode[] = ['remote', 'hybrid', 'onsite', 'unknown'];
const MARKETS = ['israel', 'abroad'] as const;
const KINDS = ['freelance', 'contract', 'project', 'part_time'];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function isHttps(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

/** Keeps an item only when every field the card relies on has the right type; optional fields are dropped when wrong. */
function parseItem(value: unknown): ExternalProject | null {
  if (!isRecord(value) || value.origin !== 'external') return null;
  const v = value;
  if (!isText(v.slug) || !v.slug.startsWith('ext:') || !isText(v.sourceId) || !isText(v.sourceName) || !isHttps(v.sourceUrl) || !isText(v.title)) return null;
  if (typeof v.market !== 'string' || !(MARKETS as readonly string[]).includes(v.market)) return null;
  if (typeof v.workMode !== 'string' || !WORK_MODES.includes(v.workMode as ExternalWorkMode)) return null;
  if (typeof v.category !== 'string' || typeof v.organisation !== 'string' || typeof v.location !== 'string') return null;
  if (typeof v.employmentKind !== 'string' || !KINDS.includes(v.employmentKind)) return null;
  if (!isTime(v.postedAt) || !isTime(v.fetchedAt) || !isTime(v.expiresAt)) return null;
  let pay: ExternalProject['pay'];
  if (isRecord(v.pay) && v.pay.currency === 'ILS' && v.pay.period === 'month') {
    const min = isTime(v.pay.min) ? v.pay.min : undefined;
    const max = isTime(v.pay.max) ? v.pay.max : undefined;
    if (min !== undefined || max !== undefined) pay = { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), currency: 'ILS', period: 'month' };
  }
  return {
    origin: 'external',
    slug: v.slug as ExternalProject['slug'],
    sourceId: v.sourceId as ExternalProject['sourceId'],
    sourceName: v.sourceName,
    sourceUrl: v.sourceUrl,
    title: v.title,
    organisation: v.organisation,
    location: v.location,
    market: v.market as ExternalProject['market'],
    workMode: v.workMode as ExternalWorkMode,
    applyMode: v.applyMode === 'source-form' ? 'source-form' : 'external-link',
    employmentKind: v.employmentKind as ExternalProject['employmentKind'],
    category: v.category,
    skills: Array.isArray(v.skills) ? v.skills.filter((skill): skill is string => typeof skill === 'string') : [],
    ...(pay ? { pay } : {}),
    ...(typeof v.excerpt === 'string' && v.excerpt ? { excerpt: v.excerpt } : {}),
    ...(typeof v.summaryHe === 'string' && v.summaryHe ? { summaryHe: v.summaryHe } : {}),
    postedAt: v.postedAt,
    fetchedAt: v.fetchedAt,
    expiresAt: v.expiresAt,
  };
}

/** `{ items, sources }` or null on anything malformed or empty. Malformed items are dropped, malformed sources too. */
export function parseSectionResponse(json: unknown): SectionData | null {
  if (!isRecord(json) || !Array.isArray(json.items)) return null;
  const items = json.items.map(parseItem).filter((item): item is ExternalProject => item !== null);
  if (items.length === 0) return null;
  const sources: SectionSource[] = [];
  if (Array.isArray(json.sources)) {
    for (const source of json.sources) {
      if (isRecord(source) && isText(source.id) && isText(source.name) && isHttps(source.url) && !sources.some((s) => s.id === source.id)) sources.push({ id: source.id, name: source.name, url: source.url });
    }
  }
  return { items, sources };
}

/** One fetch of the section. Any failure, non-OK status, bad JSON or empty list is null: the section then renders nothing. */
export async function loadSection(fetchImpl: typeof fetch, signal?: AbortSignal): Promise<SectionData | null> {
  try {
    const response = await fetchImpl(ENDPOINT, { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
    if (!response.ok) return null;
    return parseSectionResponse(await response.json());
  } catch {
    return null;
  }
}

export function categoryLabel(slug: string): string {
  return categories.find((category) => category.slug === slug)?.name ?? slug;
}

/** Chips come from the loaded items only. The market row is for 2+ markets or any abroad item. */
export function buildChips(items: ExternalProject[]): { workModes: string[]; categories: string[]; markets: string[]; showMarket: boolean } {
  const present = new Set(items.map((item) => item.workMode));
  const workModes = WORK_MODES.filter((mode) => mode !== 'unknown' && present.has(mode));
  const cats: string[] = [];
  for (const item of items) if (item.category && !cats.includes(item.category)) cats.push(item.category);
  const marketSet = new Set(items.map((item) => item.market));
  const markets = MARKETS.filter((market) => marketSet.has(market));
  return { workModes, categories: cats, markets, showMarket: markets.length >= 2 || marketSet.has('abroad') };
}

export function applyFilters(items: ExternalProject[], filters: SectionFilters): ExternalProject[] {
  return items.filter((item) =>
    (!filters.workMode || item.workMode === filters.workMode)
    && (!filters.category || item.category === filters.category)
    && (!filters.market || item.market === filters.market));
}

/** How many cards show after one more press of "show more". */
export function nextShown(shown: number, total: number, page: number = FIRST_PAGE): number {
  return Math.min(total, Math.max(shown, 0) + page);
}

export function hasMore(shown: number, total: number): boolean {
  return shown < total;
}

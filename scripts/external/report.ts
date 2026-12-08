// Dry-run report (brief section 5). Pure: takes the run result and returns plain text. Listing text appears
// only in the sample cards; everything else is counts.
import type { Decision } from '../../src/lib/external/decide.ts';
import type { ScrubCounts } from '../../src/lib/external/scrub.ts';
import type { ExternalCandidate } from '../../src/lib/external/types.ts';

export const SAMPLE_LIMIT = 30;
export const EXCERPT_PREVIEW = 160;
const DAY_MS = 86_400_000;
const MAX_ROWS = 40;

export type ReportInput = {
  sourceId: string;
  now: number;
  pull: {
    complete: boolean;
    incompleteReason?: string;
    pages: number;
    requests: number;
    total: number;
    listings: number;
    uniqueIds: number;
    skippedMalformed: number;
    durationMs: number;
    attribution: { name: string; url: string } | null;
  };
  invalidRecords: number;
  outcomes: Record<string, number>;
  /** Candidates whose published salary figure was under the source's monthly floor and was not kept. */
  payDropped?: number;
  candidates: readonly ExternalCandidate[];
  scrub: ScrubCounts;
  countsByEmploymentType: Record<string, number>;
  /** What the expiry plan decided; the slice-1 script has no previous pull. */
  expiry?: { reason: string; expireCount: number; error?: string };
};

const OUTCOME_ORDER = ['expired', 'not-freelance-type', 'anonymous-recipient', 'unsafe-text', 'duplicate', 'candidate'];

/** One line of feed-controlled text, made safe for a terminal: whitespace collapsed, controls dropped, length capped. */
function oneLine(value: string, max: number): string {
  const text = String(value)
    .replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁦-⁩]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function table(counts: Record<string, number>, labelMax: number): string[] {
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const lines = rows.slice(0, MAX_ROWS).map(([k, v]) => `  ${String(v).padStart(7)}  ${oneLine(k, labelMax) || '(empty)'}`);
  if (rows.length > MAX_ROWS) lines.push(`  ... ${rows.length - MAX_ROWS} more`);
  if (rows.length === 0) lines.push('  (none)');
  return lines;
}

function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatReport(result: ReportInput): string {
  const { pull } = result;
  const out: string[] = [];
  out.push(`External listings dry run: ${oneLine(result.sourceId, 40)} (no write, no commit)`);
  out.push(`Run at ${new Date(result.now).toISOString()}`);
  out.push('');
  out.push('Pull');
  out.push(`  pages            ${pull.pages}`);
  out.push(`  requests         ${pull.requests}`);
  out.push(`  listings         ${pull.listings}`);
  out.push(`  unique ids       ${pull.uniqueIds}`);
  out.push(`  total (feed)     ${pull.total}`);
  out.push(`  malformed        ${pull.skippedMalformed} skipped at the feed, ${result.invalidRecords} invalid at normalise`);
  out.push(`  complete         ${pull.complete ? 'yes' : `NO (${oneLine(pull.incompleteReason ?? 'unknown', 120)})`}`);
  out.push(`  duration         ${(pull.durationMs / 1000).toFixed(1)} s`);
  if (pull.attribution) out.push(`  attribution      ${oneLine(pull.attribution.name, 80)} ${oneLine(pull.attribution.url, 120)}`);
  out.push('');
  out.push('Expiry plan');
  if (result.expiry) {
    out.push(
      result.expiry.reason === 'no-previous-pull'
        ? '  no previous pull: nothing to expire'
        : `  ${result.expiry.reason}: ${result.expiry.expireCount} to expire`,
    );
    if (result.expiry.error) out.push(`  ${oneLine(result.expiry.error, 300)}`);
  } else {
    out.push('  not planned');
  }
  out.push('');
  out.push('Listings by employment_type (all pulled, before filtering)');
  out.push(...table(result.countsByEmploymentType, 40));
  out.push('');
  out.push('Outcomes by reason');
  const reasons = [...OUTCOME_ORDER, ...Object.keys(result.outcomes).filter((k) => !OUTCOME_ORDER.includes(k))];
  for (const reason of reasons) out.push(`  ${String(result.outcomes[reason] ?? 0).padStart(7)}  ${reason}`);
  if (result.payDropped !== undefined) out.push(`  ${String(result.payDropped).padStart(7)}  pay figure below the monthly floor, not shown (candidate kept)`);

  const c = result.candidates;
  out.push('');
  out.push(`Candidates (${c.length})`);
  const byCategory: Record<string, number> = Object.create(null) as Record<string, number>;
  let remote = 0;
  const age = { d7: 0, d30: 0, d90: 0 };
  for (const x of c) {
    byCategory[x.categoryHint] = (byCategory[x.categoryHint] ?? 0) + 1;
    if (x.workMode === 'remote') remote++;
    const days = (result.now - x.postedAt) / DAY_MS;
    if (days <= 7) age.d7++;
    if (days <= 30) age.d30++;
    if (days <= 90) age.d90++;
  }
  out.push('  by categoryHint');
  out.push(...table(byCategory, 40).map((l) => `  ${l}`));
  out.push(`  remote           ${remote}`);
  out.push(`  age <= 7 days    ${age.d7}`);
  out.push(`  age <= 30 days   ${age.d30}`);
  out.push(`  age <= 90 days   ${age.d90}`);
  out.push('');
  out.push('Scrubber removals (titles, organisations, excerpts)');
  const s = result.scrub;
  out.push(`  email ${s.email}, phone ${s.phone}, url ${s.url}, handle ${s.handle}, chat link ${s.chatLink}, control ${s.control}, bidi ${s.bidi}`);

  const samples = c.slice(0, SAMPLE_LIMIT);
  out.push('');
  out.push(`Sample candidates (${samples.length} of ${c.length}, as a card shows them)`);
  samples.forEach((x, i) => {
    out.push(`${i + 1}. ${oneLine(x.title, 120)}`);
    out.push(`   ${oneLine(x.organisation, 80)} | ${oneLine(x.location, 80)} | ${x.workMode} | ${x.employmentKind} | posted ${day(x.postedAt)}`);
    out.push(`   ${oneLine(x.excerpt.slice(0, EXCERPT_PREVIEW), EXCERPT_PREVIEW + 3)}`);
    out.push(`   ${oneLine(x.sourceUrl, 300)}`);
  });
  return `${out.join('\n')}\n`;
}

/** Counts by outcome and hold reason for `ingest.ts --classify`. No listing text, only numbers and codes. */
export function formatDecisionSummary(input: { candidates: number; classified: number; decisions: ReadonlyArray<Decision>; failures: number }): string {
  const outcomes: Record<string, number> = {};
  const reasons: Record<string, number> = {};
  for (const decision of input.decisions) {
    outcomes[decision.outcome] = (outcomes[decision.outcome] ?? 0) + 1;
    if (decision.outcome === 'held') for (const reason of decision.reasons) reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  const rows = (counts: Record<string, number>) => Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key, n]) => `  ${key}: ${n}`);
  return [
    '',
    `Decisions (dry run, auto-publish assumed on; ${input.classified} of ${input.candidates} candidates sent to the model, ${input.failures} model failures)`,
    ...(rows(outcomes).length ? rows(outcomes) : ['  (none)']),
    'Hold reasons',
    ...(rows(reasons).length ? rows(reasons) : ['  (none)']),
    '',
  ].join('\n');
}

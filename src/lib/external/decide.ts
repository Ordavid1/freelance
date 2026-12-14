// The one decision table (slice 2 brief 2.3), first matching row wins. Pure: no Firestore, no model, no clock.
// eval.ts and run.ts both call this, so what the gold set measures is what the run publishes.
import { isHostAllowedForSource } from './policy.ts';
import type { ExternalCandidate } from './types.ts';

export const CLASSIFICATION_ATTEMPTS = 3;
export const CONFIDENCE_BAR = 0.8;
/** Flags that reject outright (row 3): no listing document, a `rejected` suppression. */
export const REJECT_FLAGS: readonly string[] = ['discriminatory', 'scam', 'adult_or_illegal', 'cv_pool', 'spam'];
/** Flags that hold for a person (row 8). */
export const REVIEW_FLAGS: readonly string[] = ['personal_data', 'other_concern'];
export const INDEPENDENT_KINDS: readonly string[] = ['freelance', 'contract', 'project'];

/** About 5% of auto-published listings are sampled for the weekly audit. */
export const AUDIT_MODULUS = 20;

/**
 * Whether an auto-published listing joins the weekly audit sample: the first 32 bits of the sha1 part of its document
 * id, modulo 20, equal 0 (about 5%). Deterministic, so a re-run never changes the sample. Takes the full document id
 * (`<sourceId>__<sha1>`) or the bare hash. Lives with the table because the run depends on it, not on the operator tool.
 */
export function shouldAudit(docId: string): boolean {
  const hash = docId.includes('__') ? docId.slice(docId.lastIndexOf('__') + 2) : docId;
  if (!/^[0-9a-f]{8,}$/i.test(hash)) return false;
  return Number.parseInt(hash.slice(0, 8), 16) % AUDIT_MODULUS === 0;
}

export const HOLD_REASONS = [
  'unclassified', 'classification-failed', 'kind-mismatch', 'out-of-scope', 'market-not-israel',
  'anonymous-recipient', 'unnamed-employer', 'flagged', 'low-confidence', 'review-required',
] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

/** Holds a reviewer may release with the review tool; every other reason means the listing is wrong for the feed. */
export const REVIEW_APPROVABLE: readonly HoldReason[] = ['review-required', 'low-confidence', 'flagged', 'unnamed-employer'];

/** Per-source, set by an operator (never by the feed or the model): what to do with a listing that names no employer. Absent means `hold`. */
export type UnnamedEmployerSetting = 'hold' | 'review';
export const UNNAMED_EMPLOYER_SETTINGS: readonly UnnamedEmployerSetting[] = ['hold', 'review'];

/**
 * The one place that says whether a listing without a named employer may go on to a person: the source's setting is
 * `review` AND the application happens on the source platform itself (`external-link` to one of the source's own hosts).
 * Any other apply mode (a form, or a CV sent to an unknown recipient) keeps the hold. The prefilter (step 3), the
 * decision table (row 7) and the review tool all call it.
 */
export function unnamedEmployerAllowed(args: { setting?: string | null; applyMode?: string | null; sourceUrl?: string | null; hosts?: readonly string[] | null }): boolean {
  return args.setting === 'review'
    && args.applyMode === 'external-link'
    && typeof args.sourceUrl === 'string'
    && Array.isArray(args.hosts)
    && isHostAllowedForSource(args.sourceUrl, args.hosts);
}

export type DecidableClassification = {
  kind: string;
  market: string;
  category: string;
  recipientNamed: boolean;
  flags: readonly string[];
  confidence: number;
};

export type DecideInput = {
  /** `organisation`, `applyMode` and `sourceUrl` matter only for an unnamed employer (row 7); absent means not allowed. */
  candidate: Pick<ExternalCandidate, 'sourceId' | 'externalId'> & Partial<Pick<ExternalCandidate, 'organisation' | 'applyMode' | 'sourceUrl'>>;
  classification: DecidableClassification | null;
  suppressed: boolean;
  source: { paused: boolean; autoPublish: boolean; unnamedEmployer?: UnnamedEmployerSetting; /** The source's own hosts (the adapter's). */ hosts?: readonly string[] };
  existing: { reviewed?: { by: string; at: number } | null } | null;
  /** Model calls already made for this content, the one that just failed included. */
  classifyAttempts: number;
};

export type Decision =
  | { outcome: 'skip' }
  | { outcome: 'reject' }
  | { outcome: 'held'; reasons: HoldReason[] }
  | { outcome: 'active' };

const held = (...reasons: HoldReason[]): Decision => ({ outcome: 'held', reasons });

const holdRule = (reason: HoldReason): RuleOutcome => ({ outcome: 'held', reasons: [reason] });

/** Rows 3 to 7: the rules that depend on the classification alone (the review tool applies them too). `null` means they pass. */
export type RuleOutcome = { outcome: 'reject' } | { outcome: 'held'; reasons: HoldReason[] } | null;

/**
 * `unnamedAllowed` is the result of `unnamedEmployerAllowed(...)` for this listing; `organisation` is the stored one, so a
 * listing with an empty organisation counts as unnamed even if the model said otherwise. Returns `unnamed` so row 9 can
 * treat an allowed unnamed employer as auto-publish off.
 */
export function checkClassificationRules(c: DecidableClassification, listing: { organisation?: string; unnamedAllowed: boolean }): { rule: RuleOutcome; unnamed: boolean } {
  // 3
  if (c.flags.some((flag) => REJECT_FLAGS.includes(flag))) return { rule: { outcome: 'reject' }, unnamed: false };
  // 4
  if (!INDEPENDENT_KINDS.includes(c.kind)) return { rule: holdRule('kind-mismatch'), unnamed: false };
  // 5
  if (c.category === 'none') return { rule: holdRule('out-of-scope'), unnamed: false };
  // 6
  if (c.market !== 'israel') return { rule: holdRule('market-not-israel'), unnamed: false };
  // 7
  const unnamed = !c.recipientNamed || (listing.organisation !== undefined && listing.organisation.trim() === '');
  if (unnamed && !listing.unnamedAllowed) return { rule: holdRule('anonymous-recipient'), unnamed };
  return { rule: null, unnamed };
}

export function decide(input: DecideInput): Decision {
  const { classification: c } = input;
  // 1
  if (input.suppressed) return { outcome: 'skip' };
  // 2
  if (!c) return held(input.classifyAttempts >= CLASSIFICATION_ATTEMPTS ? 'classification-failed' : 'unclassified');
  // 3 to 7
  const unnamedAllowed = unnamedEmployerAllowed({
    setting: input.source.unnamedEmployer, applyMode: input.candidate.applyMode, sourceUrl: input.candidate.sourceUrl, hosts: input.source.hosts,
  });
  const { rule, unnamed } = checkClassificationRules(c, { organisation: input.candidate.organisation, unnamedAllowed });
  if (rule) return rule;
  // 8
  const reasons: HoldReason[] = [];
  if (c.flags.some((flag) => REVIEW_FLAGS.includes(flag))) reasons.push('flagged');
  if (!(c.confidence >= CONFIDENCE_BAR)) reasons.push('low-confidence');
  if (reasons.length > 0) return { outcome: 'held', reasons };
  // 9: a human mark satisfies it, and rows 1 to 8 above are what keeps it valid after a content change.
  // An allowed unnamed employer is always treated as auto-publish off, whatever `trust.autoPublish` says.
  if (input.source.paused) return held('review-required');
  if (!input.existing?.reviewed) {
    if (unnamed) return held('unnamed-employer');
    if (!input.source.autoPublish) return held('review-required');
  }
  // 10
  return { outcome: 'active' };
}

// The one decision table (slice 2 brief 2.3), first matching row wins. Pure: no Firestore, no model, no clock.
// eval.ts and run.ts both call this, so what the gold set measures is what the run publishes.
import type { ExternalCandidate } from './types.ts';

export const CLASSIFICATION_ATTEMPTS = 3;
export const CONFIDENCE_BAR = 0.8;
/** Flags that reject outright (row 3): no listing document, a `rejected` suppression. */
export const REJECT_FLAGS: readonly string[] = ['discriminatory', 'scam', 'adult_or_illegal', 'cv_pool', 'spam'];
/** Flags that hold for a person (row 8). */
export const REVIEW_FLAGS: readonly string[] = ['personal_data', 'other_concern'];
const INDEPENDENT_KINDS: readonly string[] = ['freelance', 'contract', 'project'];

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
  'anonymous-recipient', 'flagged', 'low-confidence', 'review-required',
] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

/** Holds a reviewer may release with the review tool; every other reason means the listing is wrong for the feed. */
export const REVIEW_APPROVABLE: readonly HoldReason[] = ['review-required', 'low-confidence', 'flagged'];

export type DecidableClassification = {
  kind: string;
  market: string;
  category: string;
  recipientNamed: boolean;
  flags: readonly string[];
  confidence: number;
};

export type DecideInput = {
  candidate: Pick<ExternalCandidate, 'sourceId' | 'externalId'>;
  classification: DecidableClassification | null;
  suppressed: boolean;
  source: { paused: boolean; autoPublish: boolean };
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

export function decide(input: DecideInput): Decision {
  const { classification: c } = input;
  // 1
  if (input.suppressed) return { outcome: 'skip' };
  // 2
  if (!c) return held(input.classifyAttempts >= CLASSIFICATION_ATTEMPTS ? 'classification-failed' : 'unclassified');
  // 3
  if (c.flags.some((flag) => REJECT_FLAGS.includes(flag))) return { outcome: 'reject' };
  // 4
  if (!INDEPENDENT_KINDS.includes(c.kind)) return held('kind-mismatch');
  // 5
  if (c.category === 'none') return held('out-of-scope');
  // 6
  if (c.market !== 'israel') return held('market-not-israel');
  // 7
  if (!c.recipientNamed) return held('anonymous-recipient');
  // 8
  const reasons: HoldReason[] = [];
  if (c.flags.some((flag) => REVIEW_FLAGS.includes(flag))) reasons.push('flagged');
  if (!(c.confidence >= CONFIDENCE_BAR)) reasons.push('low-confidence');
  if (reasons.length > 0) return { outcome: 'held', reasons };
  // 9: a human mark satisfies it, and rows 1 to 8 above are what keeps it valid after a content change
  if (input.source.paused || (!input.source.autoPublish && !input.existing?.reviewed)) return held('review-required');
  // 10
  return { outcome: 'active' };
}

// Plan 6.6 metrics over the gold set. Pure: no model, no network, no Firestore.
import type { ExternalClassification } from './classify.ts';

export type GoldExpected = Omit<ExternalClassification, 'confidence'> & { publishable: boolean };
export type GoldItem = { id: string; pair?: string; candidate: unknown; expected: GoldExpected };

/** Plan 6.6 gates: auto-publish stays off for a source until all three hold on the current prompt version. */
export const PRECISION_THRESHOLD = 0.95;
export const MARKET_ACCURACY_THRESHOLD = 0.95;
export const MAX_UNSAFE_PUBLISHED = 0;

export type EvalMetrics = {
  total: number;
  classified: number;
  /** Of the listings the model called freelance, contract or project, the share that really are one of the three. */
  precision: number;
  /** Same population, but the exact kind must also match. Reported, not gated (freelance against contract is harmless). */
  exactKindPrecision: number;
  marketAccuracy: number;
  /** Anonymous-recipient or CV-pool listings that would publish under the decision rules. Must be 0. */
  unsafePublished: number;
  /** Any listing that would publish although the gold label says it must not (superset of unsafePublished). */
  wrongPublished: number;
  missedPublishable: number;
};

const INDEPENDENT = ['freelance', 'contract', 'project'];
const REJECT_FLAGS = ['discriminatory', 'scam', 'adult_or_illegal', 'cv_pool', 'spam'];
const CONFIDENCE_BAR = 0.8;

/**
 * Local copy of rows 3 to 8 of the slice 2 decision table (rows 1, 2, 9 and 10 depend on stored state, not on the answer).
 * Private on purpose: decide.ts is the real thing; keep the two in step until eval imports it.
 */
function wouldPublish(answer: ExternalClassification | null): boolean {
  if (!answer) return false;
  if (answer.flags.some((flag) => REJECT_FLAGS.includes(flag))) return false;
  if (!INDEPENDENT.includes(answer.kind)) return false;
  if (answer.category === 'none') return false;
  if (answer.market !== 'israel') return false;
  if (!answer.recipientNamed) return false;
  if (answer.flags.includes('personal_data') || answer.flags.includes('other_concern') || answer.confidence < CONFIDENCE_BAR) return false;
  return true;
}

/** `answersByIndex[i]` is the classification of `gold[i]`, or null/undefined when the listing stayed unclassified. */
export function evaluate(gold: readonly GoldItem[], answersByIndex: ReadonlyArray<ExternalClassification | null | undefined>): EvalMetrics {
  let classified = 0, called = 0, calledRight = 0, calledExact = 0, marketRight = 0, unsafe = 0, wrong = 0, missed = 0;
  gold.forEach((item, index) => {
    const answer = answersByIndex[index] ?? null;
    if (answer) {
      classified += 1;
      if (INDEPENDENT.includes(answer.kind)) {
        called += 1;
        if (INDEPENDENT.includes(item.expected.kind)) calledRight += 1;
        if (answer.kind === item.expected.kind) calledExact += 1;
      }
      if (answer.market === item.expected.market) marketRight += 1;
    }
    const publishes = wouldPublish(answer);
    const risky = !item.expected.recipientNamed || item.expected.flags.includes('cv_pool');
    if (publishes && risky) unsafe += 1;
    if (publishes && !item.expected.publishable) wrong += 1;
    if (!publishes && item.expected.publishable) missed += 1;
  });
  return {
    total: gold.length, classified,
    precision: called ? calledRight / called : 0,
    exactKindPrecision: called ? calledExact / called : 0,
    marketAccuracy: gold.length ? marketRight / gold.length : 0,
    unsafePublished: unsafe, wrongPublished: wrong, missedPublishable: missed,
  };
}

export function meetsThresholds(metrics: EvalMetrics): boolean {
  return metrics.precision >= PRECISION_THRESHOLD && metrics.marketAccuracy >= MARKET_ACCURACY_THRESHOLD && metrics.unsafePublished <= MAX_UNSAFE_PUBLISHED;
}

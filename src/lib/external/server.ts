import 'server-only';
import { generateWithVertex, isVertexConfigured } from '@/lib/ai';
import { consumeGlobalBudget } from '@/lib/security/rate-limit';
import { featureEnabled } from '@/lib/security/runtime-switch';
import { classifyListing, EXTERNAL_CLASSIFY_PROMPT_VERSION, type ClassifyOutcome } from './classify.ts';
import type { ExternalCandidate } from './types.ts';

/**
 * Classifier for the run: the guards of src/lib/feedback/triage.ts run before EVERY call, in the same order, and the
 * budget is spent only when everything else allows the call. AI off, Vertex missing, budget exhausted or unreadable all
 * mean no model call and `unavailable`, so the listing waits as unclassified for the next run.
 */
export function makeClassifier(): (candidate: ExternalCandidate) => Promise<ClassifyOutcome> {
  return async (candidate) => {
    try {
      if (!(await featureEnabled('ai'))) return { ok: false, reason: 'unavailable' };
      if (!isVertexConfigured()) return { ok: false, reason: 'unavailable' };
      if ((await consumeGlobalBudget('external.classify')).status !== 'ok') return { ok: false, reason: 'unavailable' };
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
    return classifyListing(candidate, {
      generate: generateWithVertex,
      promptVersion: EXTERNAL_CLASSIFY_PROMPT_VERSION,
      model: process.env.VERTEX_MODEL_ID || 'unknown',
    });
  };
}

/**
 * The model stopped before a complete answer (`finishReason` is not STOP, e.g. MAX_TOKENS). Carries the diagnostics already
 * collected. A plain module (no server-only import) so the server path (src/lib/ai.ts) and the scripts
 * (scripts/external/vertex.ts) throw the same shape, and classify.ts names it `truncated` either way.
 */
export class VertexIncompleteError extends Error {
  readonly finishReason: string | undefined;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly thoughtTokens?: number;
  readonly totalTokens?: number;
  constructor(info: { finishReason?: string; inputTokens?: number; outputTokens?: number; thoughtTokens?: number; totalTokens?: number }) {
    super('Vertex AI did not complete the response');
    this.name = 'VertexIncompleteError';
    this.finishReason = info.finishReason;
    this.inputTokens = info.inputTokens;
    this.outputTokens = info.outputTokens;
    this.thoughtTokens = info.thoughtTokens;
    this.totalTokens = info.totalTokens;
  }
}

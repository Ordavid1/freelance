import test from 'node:test';
import assert from 'node:assert/strict';
import { isIP } from 'node:net';
import { loadModule } from './helpers/load-ts.mjs';
function fixture(enabled) {
  const calls = [];
  const ai = loadModule('src/lib/ai.ts', { env: { GOOGLE_CLOUD_PROJECT: 'test-project', AI_GENERATION_ENABLED: enabled }, stubs: {
    'node:net': { isIP },
    // The real runtime switch, over an empty Firestore: only the environment decides here.
    'firebase-admin/firestore': { FieldValue: {} },
    '@/lib/db/firestore': { firestore: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ get: () => undefined }) }) }) }) },
    '@google/genai': { GoogleGenAI: class { models = { generateContent: async request => {
      calls.push(request);
      return { text: '{}', candidates: [{ finishReason: 'STOP' }] };
    } }; } },
  } });
  return { ai, calls };
}
test('AI emergency switch stops calls before constructing a provider request', async () => {
  const { ai, calls } = fixture('false');
  await assert.rejects(ai.generateWithVertex('private input'), /temporarily disabled/);
  assert.equal(calls.length, 0);
});
test('AI requests have a default output budget and preserve explicit profile budgets', async () => {
  const { ai, calls } = fixture('true');
  await ai.generateWithVertex('brief');
  await ai.generateWithVertex('profile', { maxOutputTokens: 16384 });
  assert.equal(calls[0].config.maxOutputTokens, 4096);
  assert.equal(calls[1].config.maxOutputTokens, 16384);
});
test('an incomplete answer throws a typed VertexIncompleteError with the finish reason and token counts', async () => {
  const ai = loadModule('src/lib/ai.ts', { env: { GOOGLE_CLOUD_PROJECT: 'test-project', AI_GENERATION_ENABLED: 'true' }, stubs: {
    'node:net': { isIP }, 'firebase-admin/firestore': { FieldValue: {} },
    '@/lib/db/firestore': { firestore: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ get: () => undefined }) }) }) }) },
    '@google/genai': { GoogleGenAI: class { models = { generateContent: async () => ({ text: '', candidates: [{ finishReason: 'MAX_TOKENS' }],
      usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 30, thoughtsTokenCount: 979, totalTokenCount: 1509 } }) }; } },
  } });
  let seen;
  const error = await ai.generateWithVertex('x', { onDiagnostics: (d) => { seen = d; } }).catch((e) => e);
  assert.ok(error instanceof ai.VertexIncompleteError, 'a typed error');
  assert.equal(Object.getPrototypeOf(ai.VertexIncompleteError.prototype).constructor.name, 'Error', 'an Error subclass');
  assert.equal(error.name, 'VertexIncompleteError');
  assert.equal(error.message, 'Vertex AI did not complete the response');
  assert.deepEqual([error.finishReason, error.inputTokens, error.outputTokens, error.thoughtTokens, error.totalTokens], ['MAX_TOKENS', 500, 30, 979, 1509]);
  assert.equal(seen.finishReason, 'MAX_TOKENS');
});

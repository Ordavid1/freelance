import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier === './ai-quota') return next('./ai-quota.ts', context);
  if (specifier === './state') return next('./state.ts', context);
  return next(specifier, context);
} });
const { aiProfileQuota, aiProfileQuotaLabel, aiProfileLimitMessage, quotaMonth, AI_PROFILE_FREE_TOTAL, AI_PROFILE_PAID_PER_MONTH } = await import('../src/lib/membership/ai-quota.ts');

const NOV = Date.parse('2026-11-29T10:00:00Z');
test('the limits are one for a free account and three a month for a paying one', () => {
  assert.equal(AI_PROFILE_FREE_TOTAL, 1);
  assert.equal(AI_PROFILE_PAID_PER_MONTH, 3);
});

test('a free account gets one generation for good, whatever the state', () => {
  for (const state of ['preview', 'trial', 'legacy', 'expired']) {
    const fresh = aiProfileQuota({ state }, null, NOV);
    assert.deepEqual([fresh.plan, fresh.period, fresh.limit, fresh.remaining], ['free', 'lifetime', 1, 1], state);
    const spent = aiProfileQuota({ state }, { total: 1, months: { '2026-11': 1 } }, NOV);
    assert.equal(spent.remaining, 0, state);
    // A new month does not give a free account another one.
    assert.equal(aiProfileQuota({ state }, { total: 1, months: { '2026-11': 1 } }, Date.parse('2026-12-15T10:00:00Z')).remaining, 0, state);
  }
});

test('a paying account gets three a month, counted per calendar month', () => {
  const paid = { state: 'paid' };
  assert.equal(aiProfileQuota(paid, null, NOV).remaining, 3);
  assert.equal(aiProfileQuota(paid, { total: 2, months: { '2026-11': 2 } }, NOV).remaining, 1);
  assert.equal(aiProfileQuota(paid, { total: 3, months: { '2026-11': 3 } }, NOV).remaining, 0);
  assert.equal(aiProfileQuota(paid, { total: 3, months: { '2026-11': 3 } }, Date.parse('2026-12-01T09:00:00Z')).remaining, 3);
});

test('the month follows Israel time, not UTC', () => {
  assert.equal(quotaMonth(Date.parse('2026-11-30T22:30:00Z')), '2026-12');
  assert.equal(quotaMonth(Date.parse('2026-11-30T21:30:00Z')), '2026-11');
});

test('corrupt usage counts as zero and the remainder never goes negative', () => {
  assert.equal(aiProfileQuota({ state: 'paid' }, { total: 'x', months: { '2026-11': -4 } }, NOV).remaining, 3);
  assert.equal(aiProfileQuota({ state: 'preview' }, { total: 9, months: {} }, NOV).remaining, 0);
});

test('the copy names the plan and its remainder', () => {
  assert.match(aiProfileQuotaLabel(aiProfileQuota({ state: 'trial' }, null, NOV)), /יצירה אחת בחינם/);
  assert.match(aiProfileQuotaLabel(aiProfileQuota({ state: 'paid' }, { total: 1, months: { '2026-11': 1 } }, NOV)), /נותרו 2 מתוך 3/);
  assert.match(aiProfileLimitMessage(aiProfileQuota({ state: 'preview' }, { total: 1, months: {} }, NOV)), /חשבון חינמי/);
  assert.match(aiProfileLimitMessage(aiProfileQuota({ state: 'paid' }, { total: 3, months: { '2026-11': 3 } }, NOV)), /3 יצירות/);
});

// The reservation spends the allowance inside a transaction and gives it back when the model call fails.
test('reserve and release move the counters and refuse past the limit', async () => {
  const store = new Map();
  const increment = (n) => ({ __inc: n });
  const apply = (current = {}, patch) => {
    const out = { profile: { total: current.profile?.total || 0, months: { ...(current.profile?.months || {}) } } };
    if (patch.profile) {
      const t = patch.profile.total; out.profile.total = t?.__inc ? out.profile.total + t.__inc : t ?? out.profile.total;
      for (const [k, v] of Object.entries(patch.profile.months || {})) out.profile.months[k] = v?.__inc ? (out.profile.months[k] || 0) + v.__inc : v;
    }
    return out;
  };
  await mock.module('firebase-admin/firestore', { namedExports: { FieldValue: { increment, serverTimestamp: () => 'ts' } } });
  await mock.module('../src/lib/db/firestore.ts', { namedExports: { firestore: () => ({
    collection: () => ({ doc: (id) => ({ id, get: async () => ({ data: () => store.get(id) }) }) }),
    runTransaction: async (fn) => fn({ get: async (doc) => ({ data: () => store.get(doc.id) }), set: (doc, patch) => store.set(doc.id, apply(store.get(doc.id), patch)) }),
  }) } });
  const { reserveAiProfileUse, releaseAiProfileUse, readAiProfileQuota } = await import('../src/lib/membership/ai-usage.ts');
  const first = await reserveAiProfileUse('u1', { state: 'trial' }, NOV);
  assert.equal(first.ok, true);
  assert.equal((await reserveAiProfileUse('u1', { state: 'trial' }, NOV)).ok, false);
  await releaseAiProfileUse('u1', first.reservation);
  assert.equal((await readAiProfileQuota('u1', { state: 'trial' }, NOV)).remaining, 1);
  await releaseAiProfileUse('u1', first.reservation);
  assert.equal((await readAiProfileQuota('u1', { state: 'trial' }, NOV)).used, 0, 'never below zero');
  for (let i = 0; i < 3; i++) assert.equal((await reserveAiProfileUse('u2', { state: 'paid' }, NOV)).ok, true);
  const blocked = await reserveAiProfileUse('u2', { state: 'paid' }, NOV);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.quota.limit, 3);
  assert.equal((await reserveAiProfileUse('u2', { state: 'paid' }, Date.parse('2026-12-02T10:00:00Z'))).ok, true);
});

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier === './ai-quota-policy') return next('./ai-quota-policy.ts', context);
  return next(specifier, context);
} });

// A tiny in-memory Firestore: documents, get/set(merge) and serialised transactions.
const store = new Map();
const ref = (collection, id) => ({ key: `${collection}/${id}` });
const snapshot = key => ({ exists: store.has(key), get: field => store.get(key)?.[field] });
mock.module('../src/lib/db/firestore.ts', { namedExports: { firestore: () => ({
  collection: name => ({ doc: id => ({ ...ref(name, id), get: async () => snapshot(`${name}/${id}`) }) }),
  runTransaction: async work => work({ get: async r => snapshot(r.key), set: (r, data) => store.set(r.key, { ...store.get(r.key), ...data }) }),
}) } });
const policy = await import('../src/lib/membership/ai-quota-policy.ts');
const quota = await import('../src/lib/membership/ai-quota.ts');
const JAN = Date.parse('2026-01-15T10:00:00Z');
const FEB = Date.parse('2026-02-15T10:00:00Z');
const reset = () => store.clear();

test('only an active paid membership is a paying plan; trial, legacy, preview and expired are free', () => {
  assert.equal(policy.enhancerPlanFor('paid'), 'paid');
  for (const state of ['trial', 'legacy', 'preview', 'expired']) assert.equal(policy.enhancerPlanFor(state), 'free');
});

test('a free account gets exactly one use, for the life of the account, even across months', async () => {
  reset();
  const first = await quota.reserveProfileEnhancerUse('u1', 'free', JAN);
  assert.equal(first.ok, true);
  assert.deepEqual(first.quota, { plan: 'free', period: 'lifetime', limit: 1, used: 1, remaining: 0 });
  assert.equal((await quota.reserveProfileEnhancerUse('u1', 'free', JAN)).ok, false);
  assert.equal((await quota.reserveProfileEnhancerUse('u1', 'free', FEB)).ok, false);
});

test('a paying account gets three uses a month and the count resets with the calendar month', async () => {
  reset();
  for (let i = 0; i < 3; i++) assert.equal((await quota.reserveProfileEnhancerUse('u2', 'paid', JAN)).ok, true);
  const blocked = await quota.reserveProfileEnhancerUse('u2', 'paid', JAN);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.quota.remaining, 0);
  const next = await quota.reserveProfileEnhancerUse('u2', 'paid', FEB);
  assert.equal(next.ok, true);
  assert.equal(next.quota.used, 1);
});

test('uses spent while free still count against the free allowance after a membership lapses', async () => {
  reset();
  await quota.reserveProfileEnhancerUse('u3', 'free', JAN);
  await quota.reserveProfileEnhancerUse('u3', 'paid', JAN);
  await quota.reserveProfileEnhancerUse('u3', 'paid', JAN);
  assert.equal((await quota.reserveProfileEnhancerUse('u3', 'paid', JAN)).ok, false);
  assert.equal((await quota.reserveProfileEnhancerUse('u3', 'free', FEB)).ok, false);
});

test('a use handed back after a failed generation is available again', async () => {
  reset();
  const taken = await quota.reserveProfileEnhancerUse('u4', 'free', JAN);
  await quota.releaseProfileEnhancerUse('u4', taken.month, JAN);
  assert.equal((await quota.readProfileEnhancerQuota('u4', 'free', JAN)).remaining, 1);
  assert.equal((await quota.reserveProfileEnhancerUse('u4', 'free', JAN)).ok, true);
  await quota.releaseProfileEnhancerUse('u4', taken.month, JAN);
  await quota.releaseProfileEnhancerUse('u4', taken.month, JAN);
  assert.equal((await quota.readProfileEnhancerQuota('u4', 'free', JAN)).used, 0, 'never below zero');
});

test('limit messages tell free accounts about membership and paying accounts when the quota resets', () => {
  const free = policy.enhancerLimitMessage({ plan: 'free', period: 'lifetime', limit: 1, used: 1, remaining: 0 });
  const paid = policy.enhancerLimitMessage({ plan: 'paid', period: 'month', limit: 3, used: 3, remaining: 0 });
  assert.match(free, /3 שימושים בחודש/);
  assert.match(paid, /תחילת החודש הבא/);
});

test('months follow Israel time, not UTC', () => {
  assert.equal(policy.currentQuotaMonth(Date.parse('2026-01-31T22:30:00Z')), '2026-02');
  assert.equal(policy.currentQuotaMonth(Date.parse('2026-01-31T12:00:00Z')), '2026-01');
});

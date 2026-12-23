import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/load-ts.mjs';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';

function setup({ env = {}, seed = {}, readFails = false, globals } = {}) {
  const db = createFakeFirestore(seed);
  let reads = 0;
  const original = db.collection;
  db.collection = name => {
    const collection = original(name);
    return { ...collection, doc: id => {
      const ref = collection.doc(id);
      return { ...ref, get: async () => { if (name === 'runtimeSwitches') { reads++; if (readFails) throw new Error('firestore down'); } return ref.get(); } };
    } };
  };
  const mod = loadModule('src/lib/security/runtime-switch.ts', { env, ...(globals ? { globals } : {}), stubs: {
    'firebase-admin/firestore': { FieldValue: { serverTimestamp: () => 'now' } },
    '@/lib/db/firestore': { firestore: () => db },
  } });
  return { mod, db, reads: () => reads };
}

test('the environment switch alone stops a feature, without reading Firestore', async () => {
  const { mod, reads } = setup({ env: { AI_GENERATION_ENABLED: 'false' } });
  assert.equal(await mod.featureEnabled('ai'), false);
  assert.equal(reads(), 0);
});

test('enabled by default: no variable and no document', async () => {
  const { mod } = setup();
  assert.equal(await mod.featureEnabled('ai'), true);
});

test("'mcp' is off unless MCP_ENABLED is exactly 'true', and then does not read Firestore while off", async () => {
  for (const env of [{}, { MCP_ENABLED: 'false' }, { MCP_ENABLED: 'TRUE' }, { MCP_ENABLED: '1' }, { MCP_ENABLED: '' }]) {
    const { mod, reads } = setup({ env });
    assert.equal(await mod.featureEnabled('mcp'), false, JSON.stringify(env));
    assert.equal(reads(), 0);
  }
  assert.equal(await setup({ env: { MCP_ENABLED: 'true' } }).mod.featureEnabled('mcp'), true);
});

test("the Firestore document runtimeSwitches/mcp is the kill switch of an enabled 'mcp', and does not touch 'ai'", async () => {
  const seed = { runtimeSwitches: { mcp: { enabled: false, reason: 'manual' } } };
  assert.equal(await setup({ env: { MCP_ENABLED: 'true' }, seed }).mod.featureEnabled('mcp'), false);
  assert.equal(await setup({ env: { MCP_ENABLED: 'true' }, seed }).mod.featureEnabled('ai'), true);
  assert.equal(await setup({ env: { MCP_ENABLED: 'true' }, seed: { runtimeSwitches: { mcp: { enabled: true } } } }).mod.featureEnabled('mcp'), true);
  assert.equal(await setup({ seed: { runtimeSwitches: { mcp: { enabled: true } } } }).mod.featureEnabled('mcp'), false, 'the document cannot turn it on');
  const down = setup({ env: { MCP_ENABLED: 'true' }, readFails: true });
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await down.mod.featureEnabled('mcp'), true, 'an outage keeps the environment value'); } finally { console.warn = warn; }
});

test('the Firestore switch stops a feature the environment allows, and only an explicit false does', async () => {
  assert.equal(await setup({ seed: { runtimeSwitches: { ai: { enabled: false, reason: 'manual' } } } }).mod.featureEnabled('ai'), false);
  assert.equal(await setup({ seed: { runtimeSwitches: { ai: { enabled: true } } } }).mod.featureEnabled('ai'), true);
  assert.equal(await setup({ seed: { runtimeSwitches: { ai: { reason: 'no flag' } } } }).mod.featureEnabled('ai'), true);
});

test('the Firestore switch cannot re-enable what the environment turned off', async () => {
  const { mod } = setup({ env: { AI_GENERATION_ENABLED: 'false' }, seed: { runtimeSwitches: { ai: { enabled: true } } } });
  assert.equal(await mod.featureEnabled('ai'), false);
});

test('the switch is read once per 30 seconds per instance', async () => {
  let offset = 0;
  const clock = { now: () => Date.now() + offset };
  const { mod, reads } = setup({ globals: { Date: clock } });
  for (let i = 0; i < 5; i++) await mod.featureEnabled('ai');
  assert.equal(reads(), 1);
  offset = 29_000;
  await mod.featureEnabled('ai');
  assert.equal(reads(), 1);
  offset = 31_000;
  await mod.featureEnabled('ai');
  assert.equal(reads(), 2);
});

test('a read error falls back to the environment value, briefly cached', async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { mod, reads } = setup({ readFails: true });
    assert.equal(await mod.featureEnabled('ai'), true);
    assert.equal(await mod.featureEnabled('ai'), true);
    assert.equal(reads(), 1, 'an outage is not turned into a read per request');
    const off = setup({ readFails: true, env: { AI_GENERATION_ENABLED: 'false' } });
    assert.equal(await off.mod.featureEnabled('ai'), false);
  } finally { console.warn = warn; }
});

test('disableFeature writes the switch and one audit event, takes effect locally at once, and is idempotent', async () => {
  const { mod, db } = setup();
  assert.equal(await mod.featureEnabled('ai'), true);
  const first = await mod.disableFeature('ai', 'budget', { threshold: 1, budget: 'Monthly' });
  assert.equal(first.changed, true);
  assert.equal(await mod.featureEnabled('ai'), false, 'the local cache does not wait out its 30 seconds');
  const stored = db.docs('runtimeSwitches').ai;
  assert.equal(stored.enabled, false);
  assert.equal(stored.reason, 'budget');
  assert.equal(stored.threshold, 1);
  assert.ok(stored.at);
  const audit = Object.values(db.docs('securityAuditEvents'));
  assert.equal(audit.length, 1);
  assert.deepEqual({ ...audit[0], createdAt: undefined }, { actorUid: 'system:budget', action: 'runtime.switch.disable', feature: 'ai', reason: 'budget', threshold: 1, budget: 'Monthly', createdAt: undefined });
  const again = await mod.disableFeature('ai', 'budget', { threshold: 1 });
  assert.equal(again.changed, false);
  assert.equal(Object.keys(db.docs('securityAuditEvents')).length, 1, 'repeated notifications do not repeat the audit event');
});

test('nothing in the module can turn a switch back on', () => {
  const mod = setup().mod;
  assert.deepEqual(Object.keys(mod).sort(), ['BUDGET_STOPPED_FEATURES', 'disableFeature', 'featureEnabled', 'resetRuntimeSwitchCache']);
});

test("'externalListings' is opt-in with no variable: only a document with enabled: true turns it on", async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    for (const seed of [{}, { runtimeSwitches: { externalListings: {} } }, { runtimeSwitches: { externalListings: { enabled: 'true' } } }, { runtimeSwitches: { externalListings: { enabled: false } } }]) {
      assert.equal(await setup({ seed }).mod.featureEnabled('externalListings'), false, JSON.stringify(seed));
    }
    assert.equal(await setup({ readFails: true }).mod.featureEnabled('externalListings'), false, 'an unreadable document means off');
  } finally { console.warn = warn; }
  assert.equal(await setup({ seed: { runtimeSwitches: { externalListings: { enabled: true } } } }).mod.featureEnabled('externalListings'), true);
  assert.equal(await setup({ env: { AI_GENERATION_ENABLED: 'false', MCP_ENABLED: 'false' }, seed: { runtimeSwitches: { externalListings: { enabled: true } } } }).mod.featureEnabled('externalListings'), true, 'no environment variable stops it');
});

test("the budget guard does not stop 'externalListings' (its only cost is the model call, which stops with 'ai')", () => {
  const { BUDGET_STOPPED_FEATURES } = setup().mod;
  assert.deepEqual([...BUDGET_STOPPED_FEATURES], ['ai', 'mcp']);
});

test("'passwordSignIn' is opt-in with no variable: missing, unreadable or anything but enabled: true is off, and the budget guard leaves it alone", async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    for (const seed of [{}, { runtimeSwitches: { passwordSignIn: {} } }, { runtimeSwitches: { passwordSignIn: { enabled: 'true' } } }, { runtimeSwitches: { passwordSignIn: { enabled: false } } }]) {
      assert.equal(await setup({ seed }).mod.featureEnabled('passwordSignIn'), false, JSON.stringify(seed));
    }
    assert.equal(await setup({ readFails: true }).mod.featureEnabled('passwordSignIn'), false);
  } finally { console.warn = warn; }
  assert.equal(await setup({ seed: { runtimeSwitches: { passwordSignIn: { enabled: true } } } }).mod.featureEnabled('passwordSignIn'), true);
  assert.deepEqual([...setup().mod.BUDGET_STOPPED_FEATURES], ['ai', 'mcp']);
});

test("'instagramAutopost' is on only with the switch, both credentials and the scheduler; its document can stop it", async () => {
  const on = { INSTAGRAM_AUTOPOST_ENABLED: 'true', INSTAGRAM_IG_USER_ID: '17840000000000000', INSTAGRAM_ACCESS_TOKEN: 'token', INSTAGRAM_SCHEDULER_EMAIL: 'scheduler@example.com' };
  assert.equal(await setup({ env: on }).mod.featureEnabled('instagramAutopost'), true);
  for (const missing of Object.keys(on)) assert.equal(await setup({ env: { ...on, [missing]: '' } }).mod.featureEnabled('instagramAutopost'), false, missing);
  assert.equal(await setup({ env: on, seed: { runtimeSwitches: { instagramAutopost: { enabled: false } } } }).mod.featureEnabled('instagramAutopost'), false);
});

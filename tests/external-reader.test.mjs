import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as zod from 'zod';
import { loadModule } from './helpers/load-ts.mjs';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { DAY, NOW, storedListing, storedSource } from './helpers/external-fixtures.mjs';

const SRC = 'drushimavodot';
const id = (externalId) => `${SRC}__${createHash('sha1').update(externalId).digest('hex')}`;

function setup({ on = true, source = storedSource(), listings = [], now = NOW } = {}) {
  // The real registry is used (the reader checks the real adapter's licence and hosts at read time), so a fixture listing
  // that keeps the default example link is moved onto the adapter's own host.
  const onOwnHost = (listing) => (listing.sourceUrl === storedListing().sourceUrl ? { ...listing, sourceUrl: `https://www.drushimavodot.co.il/job/${listing.externalId}` } : listing);
  const seed = { externalProjects: Object.fromEntries(listings.map((listing) => [id(listing.externalId), onOwnHost(listing)])) };
  if (source) seed.externalSources = { [SRC]: source };
  const db = createFakeFirestore(seed);
  const cache = [];
  const clock = { now: () => now };
  const mod = loadModule('src/lib/db/external-projects.ts', {
    globals: { Date: new Proxy(Date, { get: (target, key) => (key === 'now' ? clock.now : target[key]) }) },
    stubs: {
      zod: { ...zod, z: zod.z ?? zod },
      'node:crypto': { createHash },
      'next/cache': { unstable_cache: (fn, keys, options) => { cache.push({ keys, options }); return fn; } },
      '@/lib/db/firestore': { firestore: () => db },
      '@/lib/security/runtime-switch': { featureEnabled: async (feature) => { assert.equal(feature, 'externalListings'); return on; } },
    },
  });
  return { mod, db, cache };
}
const MIN = 60 * 60_000; // the real adapter's minIntervalMinutes is asserted below
const list = (n, overrides = (i) => ({})) => Array.from({ length: n }, (_, i) => storedListing({ externalId: `e${i}`, postedAt: NOW - i * 1000, fingerprint: `f${i}`, ...overrides(i) }));

test('the cache is tagged external-projects and revalidates every 120 seconds', () => {
  const { cache } = setup();
  assert.equal(cache.length, 1);
  assert.deepEqual({ ...cache[0].options, tags: [...cache[0].options.tags] }, { revalidate: 120, tags: ['external-projects'] });
});

test('switch off: nothing, and Firestore is not read', async () => {
  const { mod, db } = setup({ on: false, listings: list(2) });
  assert.deepEqual(JSON.parse(JSON.stringify(await mod.listExternalProjects())), { enabled: false, items: [], sources: [] });
  assert.equal(db.queries.length, 0);
});

test('a live source returns its active listings, newest first, with the source attribution', async () => {
  const { mod } = setup({ listings: [storedListing({ externalId: 'old', postedAt: NOW - 5 * DAY, fingerprint: 'a' }), storedListing({ externalId: 'new', postedAt: NOW - 1000, fingerprint: 'b' })] });
  const result = await mod.listExternalProjects();
  assert.equal(result.enabled, true);
  assert.deepEqual(Array.from(result.items, (item) => item.slug), ['ext:drushimavodot:new', 'ext:drushimavodot:old']);
  assert.equal(result.items[0].sourceName, 'Example Board');
  assert.deepEqual(JSON.parse(JSON.stringify(result.sources)), [{ id: SRC, name: 'Example Board', url: 'https://example.test/' }]);
});

test('source missing, disabled, paused, feed false, stale or without attribution: nothing', async () => {
  const listings = list(2);
  const cases = {
    missing: null,
    disabled: storedSource({ enabled: false }),
    paused: storedSource({ pausedReason: 'manual' }),
    feedFalse: storedSource({ surfaces: { feed: false, mcp: false } }),
    stale: storedSource({ lastCompletePullAt: NOW - 3 * 60 * 60_000 - 1 }),
    neverPulled: storedSource({ lastCompletePullAt: undefined }),
    noAttribution: storedSource({ attribution: undefined }),
  };
  for (const [name, source] of Object.entries(cases)) {
    const { mod } = setup({ source, listings });
    const result = await mod.listExternalProjects();
    assert.deepEqual(JSON.parse(JSON.stringify({ items: result.items, sources: result.sources })), { items: [], sources: [] }, name);
    assert.equal(result.enabled, true, `${name}: the switch is on, there is just nothing to show`);
  }
});

test('only active and unexpired listings are shown; unclear market and anonymous routes are dropped', async () => {
  const { mod } = setup({ listings: [
    storedListing({ externalId: 'ok', fingerprint: 'a' }),
    storedListing({ externalId: 'held', status: 'held', fingerprint: 'b' }),
    storedListing({ externalId: 'expired', status: 'expired', fingerprint: 'c' }),
    storedListing({ externalId: 'removed', status: 'removed', fingerprint: 'd' }),
    storedListing({ externalId: 'past', expiresAt: NOW - 1, fingerprint: 'e' }),
    storedListing({ externalId: 'unclear', market: 'unclear', fingerprint: 'f' }),
    storedListing({ externalId: 'anon', applyMode: 'anonymous-recipient', fingerprint: 'g' }),
  ] });
  assert.deepEqual(Array.from((await mod.listExternalProjects()).items, (item) => item.slug), ['ext:drushimavodot:ok']);
});

test('at most 120 items, the newest ones', async () => {
  const { mod } = setup({ listings: list(130) });
  const { items } = await mod.listExternalProjects();
  assert.equal(items.length, 120);
  assert.equal(items[0].slug, 'ext:drushimavodot:e0');
  assert.equal(items.at(-1).slug, 'ext:drushimavodot:e119');
});

test('the reader reads with one equality query per collection and leaks no internal field', async () => {
  const stuffed = storedListing({ hold: { reasons: ['SENTINEL_hold'], at: NOW }, contentHash: 'SENTINEL_hash', fingerprint: 'SENTINEL_fp', audit: 'SENTINEL_audit', reviewed: { by: 'SENTINEL_by', at: NOW },
    classification: { promptVersion: 'SENTINEL_pv', model: 'SENTINEL_model', kind: 'freelance', market: 'israel', workMode: 'remote', recipientNamed: true, category: 'design', language: 'he', flags: ['SENTINEL_flag'], confidence: 0.9, decidedAt: NOW } });
  const { mod, db } = setup({ listings: [stuffed] });
  const result = await mod.listExternalProjects();
  assert.equal(JSON.stringify(result).includes('SENTINEL'), false);
  assert.deepEqual(db.queries, [{ collection: 'externalProjects', filters: [['sourceId', '==']], orderBy: null }]);
});

test('the adapter polling interval the staleness tests rely on is 60 minutes', async () => {
  const { adapter } = await import('../src/lib/external/sources/drushimavodot.ts');
  assert.equal(adapter.licence.minIntervalMinutes, 60);
});

test('foreign host and blocked host item dropped: a stored link on another host, a blocked host, http or credentials never reaches the reader output', async () => {
  const bad = {
    foreign: 'https://other.example.org/job/1',
    blockedBoard: 'https://www.drushim.co.il/job/1',
    blockedSubdomain: 'https://jobs.upwork.com/x',
    http: 'http://www.drushimavodot.co.il/job/1',
    credentials: 'https://user:pass@www.drushimavodot.co.il/job/1',
    withPort: 'https://www.drushimavodot.co.il:8443/job/1',
    lookalike: 'https://www.drushimavodot.co.il.evil.example/job/1',
    notAUrl: 'not a url',
  };
  const listings = [storedListing({ externalId: 'good', fingerprint: 'g', sourceUrl: 'https://www.drushimavodot.co.il/job/good' }),
    ...Object.entries(bad).map(([name, sourceUrl], i) => storedListing({ externalId: name, fingerprint: `b${i}`, sourceUrl }))];
  const { mod } = setup({ listings });
  const result = await mod.listExternalProjects();
  assert.deepEqual(Array.from(result.items, (item) => item.slug), ['ext:drushimavodot:good']);
  const text = JSON.stringify(result);
  for (const url of Object.values(bad)) assert.equal(text.includes(url), false, url);
});

test('stale-licence adapter hides the source: evidence older than 90 days at read time returns nothing, 90 days exactly still shows', async () => {
  const { adapter } = await import('../src/lib/external/sources/drushimavodot.ts');
  const checked = Date.parse(`${adapter.licence.checkedOn}T00:00:00Z`);
  const listings = list(2, () => ({ expiresAt: NOW + 200 * DAY }));
  for (const [now, expected] of [[checked + 90 * DAY, 2], [checked + 91 * DAY, 0]]) {
    const { mod } = setup({ listings, now, source: storedSource({ lastCompletePullAt: now - 1000 }) });
    const result = await mod.listExternalProjects();
    assert.equal(result.items.length, expected, `now = checked + ${(now - checked) / DAY} days`);
    assert.equal(result.sources.length, expected === 0 ? 0 : 1);
  }
});

test('staleness boundary: a pull exactly 3 * minIntervalMinutes old is still shown, one millisecond older hides the source', async () => {
  const limit = 3 * 60 * 60_000;
  const shown = setup({ listings: list(2), source: storedSource({ lastCompletePullAt: NOW - limit }) });
  assert.equal((await shown.mod.listExternalProjects()).items.length, 2);
  const hidden = setup({ listings: list(2), source: storedSource({ lastCompletePullAt: NOW - limit - 1 }) });
  const result = await hidden.mod.listExternalProjects();
  assert.deepEqual(JSON.parse(JSON.stringify({ items: result.items, sources: result.sources })), { items: [], sources: [] });
});

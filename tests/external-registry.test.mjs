import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAdapter, validateRegistry, ADAPTERS, getAdapter } from '../src/lib/external/registry.ts';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const DAY = 86_400_000;
const dayStr = (ms) => new Date(ms).toISOString().slice(0, 10);

function adapter(overrides = {}, licence = {}) {
  return {
    id: 'fixture',
    name: 'Fixture',
    hosts: ['feed.example.org'],
    fetchBatch: async () => ({ items: [], nextCursor: null }),
    licence: {
      basis: 'syndication-feed',
      evidenceUrl: 'https://feed.example.org/terms',
      checkedOn: dayStr(NOW - 10 * DAY),
      attribution: { text: 'Fixture', linkTo: 'source-listing', logo: false },
      storage: { maxAgeHours: null, mayCacheText: true },
      display: { scope: 'signed-in' },
      surfaces: { feed: true, mcp: false },
      forbids: [],
      minIntervalMinutes: 60,
      fetch: { discovery: 'documented-endpoint', maxPagesPerDay: 100, minSecondsBetweenRequests: 2 },
      ...licence,
    },
    ...overrides,
  };
}
const check = (a) => validateAdapter(a, { now: NOW });
const validApproval = () => ({ by: 'owner', on: dayStr(NOW - 5 * DAY), ref: 'rec-1', expiresOn: dayStr(NOW + 30 * DAY) });

test('a sound adapter has no problems', () => assert.deepEqual(check(adapter()), []));

test('evidence url missing, empty, or not https', () => {
  assert.deepEqual(check(adapter({}, { evidenceUrl: undefined })), ['evidence-url-missing']);
  assert.deepEqual(check(adapter({}, { evidenceUrl: '  ' })), ['evidence-url-missing']);
  assert.deepEqual(check(adapter({}, { evidenceUrl: 'http://feed.example.org/terms' })), ['evidence-url-not-https']);
});

test('checkedOn missing, invalid, 91 vs 89 days old, future', () => {
  assert.deepEqual(check(adapter({}, { checkedOn: undefined })), ['checked-on-missing']);
  assert.deepEqual(check(adapter({}, { checkedOn: '2026-02-30' })), ['checked-on-invalid']);
  assert.deepEqual(check(adapter({}, { checkedOn: 'yesterday' })), ['checked-on-invalid']);
  assert.deepEqual(check(adapter({}, { checkedOn: dayStr(NOW - 91 * DAY) })), ['checked-on-stale']);
  assert.deepEqual(check(adapter({}, { checkedOn: dayStr(NOW - 89 * DAY) })), []);
  assert.deepEqual(check(adapter({}, { checkedOn: dayStr(NOW + 3 * DAY) })), ['checked-on-in-future']);
});

test('blocked host is refused', () => {
  assert.deepEqual(check(adapter({ hosts: ['www.xplace.com'] })), ['host-blocked:www.xplace.com']);
  assert.ok(check(adapter({ hosts: ['xplace.com'] })).includes('host-blocked:xplace.com'));
});

test('drushim host without approval is refused, with a valid approval is accepted', () => {
  assert.deepEqual(check(adapter({ hosts: ['www.drushim.co.il'] })), ['host-approval-required:www.drushim.co.il']);
  const ok = adapter({ hosts: ['www.drushim.co.il'] }, { basis: 'owner-approved-minimal', approval: validApproval() });
  assert.deepEqual(check(ok), []);
});

test('an invalid approval does not unlock an approval-required host', () => {
  const expired = { ...validApproval(), expiresOn: dayStr(NOW - DAY) };
  const tooLong = { ...validApproval(), expiresOn: dayStr(NOW + 200 * DAY) };
  const noRef = { ...validApproval(), ref: '' };
  for (const approval of [expired, tooLong, noRef]) {
    const p = check(adapter({ hosts: ['drushim.co.il'] }, { basis: 'owner-approved-minimal', approval }));
    assert.ok(p.includes('approval-invalid'));
    assert.ok(p.includes('host-approval-required:drushim.co.il'));
  }
});

test('a valid approval does not unlock a blocked host', () => {
  const p = check(adapter({ hosts: ['xplace.com'] }, { basis: 'owner-approved-minimal', approval: validApproval() }));
  assert.deepEqual(p, ['host-blocked:xplace.com']);
});

test('owner-approved-minimal without approval', () => {
  assert.deepEqual(check(adapter({}, { basis: 'owner-approved-minimal' })), ['owner-approved-without-approval']);
});

test('vendor-licence without originalSource mapping', () => {
  assert.deepEqual(check(adapter({}, { basis: 'vendor-licence' })), ['vendor-licence-without-original-source']);
  assert.deepEqual(check(adapter({}, { basis: 'vendor-licence', originalSource: { sourceField: 'source', hostFrom: 'both' } })), []);
});

test('hosts must be plain hostnames', () => {
  for (const bad of ['feed.example.org:8443', 'feed.example.org/api', 'user:pw@feed.example.org', '203.0.113.5', 'https://feed.example.org', 'Feed.Example.org']) {
    const p = check(adapter({ hosts: [bad] }));
    assert.deepEqual(p, [`host-not-plain:${bad}`], bad);
  }
  assert.ok(check(adapter({ hosts: [] })).includes('hosts-empty'));
});

test('minIntervalMinutes below 1', () => {
  assert.deepEqual(check(adapter({}, { minIntervalMinutes: 0 })), ['min-interval-too-small']);
});

test('surfaces.mcp true is allowed', () => {
  assert.deepEqual(check(adapter({}, { surfaces: { feed: true, mcp: true } })), []);
});

test('duplicate adapter ids are reported by the registry check', () => {
  const p = validateRegistry([adapter(), adapter()], { now: NOW });
  assert.deepEqual(p, ['fixture: duplicate-adapter-id']);
  assert.deepEqual(validateRegistry([adapter(), adapter({ id: 'other' })], { now: NOW }), []);
});

test('the real ADAPTERS array validates clean', () => {
  assert.deepEqual(validateRegistry(ADAPTERS, { now: Date.now() }), []);
  assert.equal(getAdapter('nope'), undefined);
});

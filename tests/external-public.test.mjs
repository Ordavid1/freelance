import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, NOW, storedListing, storedSource } from './helpers/external-fixtures.mjs';
import { adapterIsServable, isVisible, linkIsAllowed, sourceIsLive, toExternalProject } from '../src/lib/external/public.ts';

const SOURCE = { name: 'Example Board', url: 'https://example.test/' };
const LICENCE = { minIntervalMinutes: 60 };

const PUBLIC_KEYS = ['origin', 'slug', 'sourceId', 'sourceName', 'sourceUrl', 'title', 'organisation', 'location', 'market', 'workMode', 'applyMode', 'employmentKind', 'category', 'skills', 'excerpt', 'postedAt', 'fetchedAt', 'expiresAt'].sort();

test('toExternalProject builds the public shape field by field, with the slug of externalSlug', () => {
  const project = toExternalProject(storedListing({ externalId: 'A 1' }), SOURCE);
  assert.deepEqual(Object.keys(project).sort(), PUBLIC_KEYS);
  assert.equal(project.slug, 'ext:drushimavodot:A 1');
  assert.equal(project.sourceName, 'Example Board');
  assert.deepEqual(project.skills, []);
  assert.equal(project.origin, 'external');
});

test('pay is copied as published and omitted when absent; an empty excerpt is omitted', () => {
  const withPay = toExternalProject(storedListing({ pay: { min: 100, currency: 'ILS', period: 'month', secret: 'x' } }), SOURCE);
  assert.deepEqual(withPay.pay, { currency: 'ILS', period: 'month', min: 100 });
  const bare = toExternalProject(storedListing({ excerpt: '' }), SOURCE);
  assert.equal('pay' in bare, false);
  assert.equal('excerpt' in bare, false);
});

test('nothing internal leaks: a deep scan of the serialised output finds no sentinel', () => {
  const S = (name) => `SENTINEL_${name}_9f3a`;
  const stored = storedListing({
    hold: { reasons: [S('hold-reason')], at: NOW },
    classification: { promptVersion: S('prompt'), model: S('model'), kind: 'freelance', market: 'israel', workMode: 'remote', recipientNamed: true, category: 'design', language: S('language'), flags: [S('flag')], confidence: 0.4242, decidedAt: 987654321 },
    contentHash: S('hash'), fingerprint: S('fingerprint'),
    audit: S('audit'), reviewed: { by: S('reviewer'), at: NOW },
    classifyAttempts: 7, endedReason: S('ended'), lastSeenAt: 123123123,
    extraInternal: S('extra'),
  });
  const json = JSON.stringify(toExternalProject(stored, { name: SOURCE.name, url: S('source-url') }));
  assert.equal(json.includes('SENTINEL'), false, json);
  for (const word of ['0.4242', '987654321', '123123123', 'classification', 'hold', 'hash', 'fingerprint', 'audit', 'reviewed', 'classifyAttempts', 'lastSeenAt', 'endedAt']) assert.equal(json.includes(word), false, word);
});

test('a listing that cannot be shown honestly gives null: unclear market, or an application route that is not the source', () => {
  assert.equal(toExternalProject(storedListing({ market: 'unclear' }), SOURCE), null);
  assert.equal(toExternalProject(storedListing({ applyMode: 'anonymous-recipient' }), SOURCE), null);
  assert.equal(toExternalProject(storedListing({ applyMode: 'unclear' }), SOURCE), null);
  assert.equal(toExternalProject(storedListing({ market: 'abroad', applyMode: 'source-form' }), SOURCE).applyMode, 'source-form');
});

test('isVisible: active and not past the end date, nothing else', () => {
  assert.equal(isVisible(storedListing(), NOW), true);
  assert.equal(isVisible(storedListing({ expiresAt: NOW }), NOW), false, 'the end date itself is expired');
  assert.equal(isVisible(storedListing({ expiresAt: NOW + 1 }), NOW), true);
  for (const status of ['held', 'expired', 'removed']) assert.equal(isVisible(storedListing({ status }), NOW), false, status);
});

test('sourceIsLive: each reason to be false, and the staleness boundary of 3 intervals', () => {
  assert.equal(sourceIsLive(storedSource(), LICENCE, NOW), true);
  assert.equal(sourceIsLive(null, LICENCE, NOW), false);
  assert.equal(sourceIsLive(undefined, LICENCE, NOW), false);
  assert.equal(sourceIsLive(storedSource({ enabled: false }), LICENCE, NOW), false);
  assert.equal(sourceIsLive(storedSource({ enabled: undefined }), LICENCE, NOW), false);
  for (const pausedReason of ['failures', 'reports', 'source-refused', 'licence-invalid', 'manual']) assert.equal(sourceIsLive(storedSource({ pausedReason }), LICENCE, NOW), false, pausedReason);
  assert.equal(sourceIsLive(storedSource({ surfaces: { feed: false, mcp: false } }), LICENCE, NOW), false);
  assert.equal(sourceIsLive(storedSource({ surfaces: undefined }), LICENCE, NOW), false);
  assert.equal(sourceIsLive(storedSource({ lastCompletePullAt: undefined }), LICENCE, NOW), false);
  assert.equal(sourceIsLive(storedSource({ lastCompletePullAt: NOW - 180 * 60_000 }), LICENCE, NOW), true, 'exactly 3 intervals old');
  assert.equal(sourceIsLive(storedSource({ lastCompletePullAt: NOW - 180 * 60_000 - 1 }), LICENCE, NOW), false);
  assert.equal(sourceIsLive(storedSource({ lastCompletePullAt: NOW - DAY }), LICENCE, NOW), false);
  assert.equal(sourceIsLive(storedSource({ lastCompletePullAt: NOW - 100 * 60_000 }), { minIntervalMinutes: 30 }, NOW), false, 'the limit follows the licence');
});

test('linkIsAllowed: only an https link on an allowed, unblocked adapter host', () => {
  const adapter = { hosts: ['www.drushimavodot.co.il'] };
  const url = (sourceUrl) => linkIsAllowed({ sourceUrl }, adapter);
  assert.equal(url('https://www.drushimavodot.co.il/job/1'), true);
  for (const bad of ['https://other.example.org/x', 'https://www.drushim.co.il/x', 'http://www.drushimavodot.co.il/x', 'https://u:p@www.drushimavodot.co.il/x', 'nope', undefined]) assert.equal(url(bad), false, String(bad));
  assert.equal(linkIsAllowed({ sourceUrl: 'https://www.drushim.co.il/x' }, { hosts: ['www.drushim.co.il'] }), false, 'a blocked host is refused even when the adapter lists it');
});

test('adapterIsServable: true for the registered adapter, false once its evidence is stale or a host is blocked', async () => {
  const { adapter } = await import('../src/lib/external/sources/drushimavodot.ts');
  const checked = Date.parse(`${adapter.licence.checkedOn}T00:00:00Z`);
  assert.equal(adapterIsServable(adapter, checked + DAY), true);
  assert.equal(adapterIsServable(adapter, checked + 91 * DAY), false);
  assert.equal(adapterIsServable({ ...adapter, hosts: ['www.drushim.co.il'] }, checked + DAY), false);
});

test('sourceIsLive follows the source cadence: 26 hours at daily, exactly 3 hours at the default', () => {
  const daily = { pollEveryMinutes: 1440 };
  assert.equal(sourceIsLive(storedSource({ ...daily, lastCompletePullAt: NOW - (25 * 60 + 59) * 60_000 }), LICENCE, NOW), true);
  assert.equal(sourceIsLive(storedSource({ ...daily, lastCompletePullAt: NOW - 26 * 3_600_000 }), LICENCE, NOW), true, 'exactly 26 hours');
  assert.equal(sourceIsLive(storedSource({ ...daily, lastCompletePullAt: NOW - (26 * 60 + 1) * 60_000 }), LICENCE, NOW), false);
  assert.equal(sourceIsLive(storedSource({ lastCompletePullAt: NOW - 3 * 3_600_000 }), LICENCE, NOW), true);
  assert.equal(sourceIsLive(storedSource({ lastCompletePullAt: NOW - 3 * 3_600_000 - 1 }), LICENCE, NOW), false);
  assert.equal(sourceIsLive(storedSource({ pollEveryMinutes: 10, lastCompletePullAt: NOW - 3 * 3_600_000 - 1 }), LICENCE, NOW), false, 'an invalid cadence is ignored');
});

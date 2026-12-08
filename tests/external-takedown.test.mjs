import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { NOW, storedListing, storedSource } from './helpers/external-fixtures.mjs';
import { handleReport, parseExternalSlug, reportBodySchema } from '../src/lib/external/report.ts';
import { listingDocId } from '../src/lib/external/store.ts';

const SRC = 'drushimavodot';
const SLUG = `ext:${SRC}:ext-1`;
const ID = listingDocId(SRC, 'ext-1');
const body = (patch = {}) => ({ slug: SLUG, kind: 'removal', message: 'Please remove this listing, it is mine.', ...patch });

function setup({ source = storedSource(), listing = storedListing({ title: 'Secret title', organisation: 'Secret org', location: 'Secret place', excerpt: 'Secret excerpt' }) } = {}) {
  const db = createFakeFirestore({
    ...(source ? { externalSources: { [SRC]: source } } : {}),
    ...(listing ? { externalProjects: { [ID]: listing } } : {}),
  });
  const logs = []; let revalidated = 0;
  const deps = { now: () => NOW, log: (event, fields, severity) => logs.push({ event, fields, severity }), revalidate: () => { revalidated += 1; } };
  return { db, logs, deps, revalidated: () => revalidated };
}

test('validation: slug, kind, message length, contact, honeypot', () => {
  assert.equal(reportBodySchema.safeParse(body()).success, true);
  assert.equal(reportBodySchema.safeParse(body({ slug: 'projects/x' })).success, false);
  assert.equal(reportBodySchema.safeParse(body({ slug: 'ext:nosecond' })).success, false);
  assert.equal(reportBodySchema.safeParse(body({ kind: 'delete' })).success, false);
  assert.equal(reportBodySchema.safeParse(body({ message: 'too short' })).success, false);
  assert.equal(reportBodySchema.safeParse(body({ message: 'x'.repeat(1001) })).success, false);
  assert.equal(reportBodySchema.safeParse(body({ message: 'x'.repeat(1000) })).success, true);
  assert.equal(reportBodySchema.safeParse(body({ contact: 'c'.repeat(201) })).success, false);
  assert.equal(reportBodySchema.safeParse(body({ website: 'http://spam.test' })).success, false);
  assert.equal(reportBodySchema.safeParse(body({ website: '' })).success, true);
  const parsed = reportBodySchema.parse(body({ contact: ' Dana +972-50 \u0000 1234 ' }));
  assert.equal(parsed.contact, 'Dana +972-50   1234');
  assert.ok(!/[\u0000-\u001F]/.test(parsed.contact));
  assert.equal(parseExternalSlug('ext:a:b:c').externalId, 'b:c');
});

test('an unknown slug still answers ok and stores nothing', async () => {
  const { db, deps, revalidated } = setup({ source: null, listing: null });
  assert.deepEqual(await handleReport(db, reportBodySchema.parse(body()), deps), { ok: true });
  assert.deepEqual(db.docs('externalReports'), {});
  assert.equal(revalidated(), 0);
  // Known source, unknown listing: stored for the reviewer, nothing removed, no suppression.
  const known = setup({ listing: null });
  assert.deepEqual(await handleReport(known.db, reportBodySchema.parse(body()), known.deps), { ok: true });
  assert.equal(Object.keys(known.db.docs('externalReports')).length, 1);
  assert.deepEqual(known.db.docs('externalSuppressions'), {});
});

test('removal: removed at once, text and link blanked, ids kept, suppression written, cache revalidated, report stored', async () => {
  const { db, deps, revalidated } = setup();
  await handleReport(db, reportBodySchema.parse(body({ contact: 'me@example.test' })), deps);
  const listing = db.docs('externalProjects')[ID];
  assert.equal(listing.status, 'removed');
  assert.equal(listing.endedAt, NOW);
  assert.equal(listing.endedReason, 'takedown');
  for (const field of ['title', 'organisation', 'location', 'excerpt', 'sourceUrl']) assert.equal(listing[field], '', field);
  assert.equal(listing.externalId, 'ext-1');
  assert.equal(listing.contentHash, 'hash-1');
  assert.equal(listing.fingerprint, 'fp-1');
  assert.deepEqual(db.docs('externalSuppressions')[ID], { sourceId: SRC, reason: 'takedown', at: NOW, by: 'report' });
  assert.equal(revalidated(), 1);
  const [report] = Object.values(db.docs('externalReports'));
  assert.equal(report.kind, 'removal'); assert.equal(report.status, 'open'); assert.equal(report.createdAt, NOW); assert.equal(report.contact, 'me@example.test');
});

test('removal writes one INFO line with ids only', async () => {
  const { db, deps, logs } = setup();
  await handleReport(db, reportBodySchema.parse(body({ contact: 'me@example.test', message: 'Private message about it.' })), deps);
  const lines = logs.filter((l) => l.event === 'external_listing_removed');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].severity, 'INFO');
  assert.deepEqual(Object.keys(lines[0].fields).sort(), ['reportId', 'slug', 'sourceId']);
  assert.equal(lines[0].fields.slug, SLUG);
  const text = JSON.stringify(lines[0]);
  for (const secret of ['Secret title', 'Secret org', 'Secret place', 'Secret excerpt', 'me@example.test', 'Private message']) assert.ok(!text.includes(secret), secret);
});

test('claim and correction only store the report', async () => {
  for (const kind of ['claim', 'correction']) {
    const { db, deps, revalidated, logs } = setup();
    await handleReport(db, reportBodySchema.parse(body({ kind })), deps);
    assert.equal(db.docs('externalProjects')[ID].status, 'active');
    assert.equal(db.docs('externalProjects')[ID].title, 'Secret title');
    assert.deepEqual(db.docs('externalSuppressions'), {});
    assert.equal(revalidated(), 0);
    assert.equal(Object.values(db.docs('externalReports'))[0].kind, kind);
    assert.equal(logs.length, 0);
  }
});

const slugN = (n) => `ext:${SRC}:ext-${n}`;
function setupMany(count = 4) {
  const listings = Object.fromEntries(Array.from({ length: count }, (_, i) => [listingDocId(SRC, `ext-${i + 1}`), storedListing({ externalId: `ext-${i + 1}` })]));
  const made = setup({ listing: null });
  for (const [id, listing] of Object.entries(listings)) made.db.collection('externalProjects').doc(id).set(listing);
  return made;
}

test('circuit breaker: removals of three distinct existing listings in 24 hours pause the source once', async () => {
  const { db, deps, logs } = setupMany();
  const send = (n) => handleReport(db, reportBodySchema.parse(body({ slug: slugN(n) })), deps);
  await send(1); await send(2);
  assert.equal(db.docs('externalSources')[SRC].pausedReason, undefined);
  await send(3);
  assert.equal(db.docs('externalSources')[SRC].pausedReason, 'reports');
  const opened = () => logs.filter((l) => l.event === 'external_reports_circuit_open');
  assert.equal(opened().length, 1);
  assert.equal(opened()[0].severity, 'ERROR');
  await send(4); // already paused: no second pause, no second line
  assert.equal(opened().length, 1);
});

test('circuit breaker ignores junk slugs, claims, corrections and repeats of one listing', async () => {
  const { db, deps } = setupMany();
  const send = (patch) => handleReport(db, reportBodySchema.parse(body(patch)), deps);
  for (let i = 1; i <= 4; i += 1) await send({ slug: `ext:${SRC}:nope-${i}`, kind: 'correction' });
  for (let i = 1; i <= 4; i += 1) await send({ slug: `ext:${SRC}:nope-${i}`, kind: 'removal' });
  for (let i = 1; i <= 4; i += 1) await send({ slug: slugN(i), kind: 'claim' });
  for (let i = 1; i <= 4; i += 1) await send({ slug: slugN(i), kind: 'correction' });
  for (let i = 0; i < 5; i += 1) await send({ slug: slugN(1), kind: 'removal' });
  assert.equal(db.docs('externalSources')[SRC].pausedReason, undefined);
  assert.ok(Object.keys(db.docs('externalReports')).length >= 20, 'every report is still stored for the reviewer');
});

test('circuit breaker keeps an existing pause reason and ignores old reports', async () => {
  const paused = setup({ source: storedSource({ pausedReason: 'manual' }) });
  for (let i = 0; i < 3; i += 1) await paused.db.collection('externalReports').add({ slug: slugN(i + 10), sourceId: SRC, kind: 'removal', matched: true, message: 'new report text', status: 'open', createdAt: NOW });
  await handleReport(paused.db, reportBodySchema.parse(body({ kind: 'claim' })), paused.deps);
  assert.equal(paused.db.docs('externalSources')[SRC].pausedReason, 'manual');
  const old = setup();
  for (let i = 0; i < 3; i += 1) await old.db.collection('externalReports').add({ slug: slugN(i + 10), sourceId: SRC, kind: 'removal', matched: true, message: 'old report text', status: 'open', createdAt: NOW - 3 * 86_400_000 });
  await handleReport(old.db, reportBodySchema.parse(body()), old.deps);
  assert.equal(old.db.docs('externalSources')[SRC].pausedReason, undefined, 'three old removals and one new one are not three in a day');
});

test('a guest removal blanks pay like the operator removal', async () => {
  const { db, deps } = setup({ listing: storedListing({ pay: { min: 5000, currency: 'ILS', period: 'month' } }) });
  await handleReport(db, reportBodySchema.parse(body()), deps);
  assert.equal(db.docs('externalProjects')[ID].pay, undefined);
});

test('it needs no switch: the library never reads one and sends nothing', async () => {
  const { db, deps } = setup();
  assert.deepEqual(await handleReport(db, reportBodySchema.parse(body()), deps), { ok: true });
  assert.equal(db.docs('externalProjects')[ID].status, 'removed');
});

test('a repeated removal keeps endedAt and the suppression, and still stores the report', async () => {
  const { db, deps } = setup();
  await handleReport(db, reportBodySchema.parse(body()), deps);
  const before = structuredClone({ listing: db.docs('externalProjects')[ID], suppression: db.docs('externalSuppressions')[ID] });
  const writesBefore = db.writes.length;
  const later = { ...deps, now: NOW + 5000 };
  assert.deepEqual(await handleReport(db, reportBodySchema.parse(body()), later), { ok: true });
  assert.deepEqual(db.docs('externalProjects')[ID], before.listing);
  assert.deepEqual(db.docs('externalSuppressions')[ID], before.suppression);
  assert.equal(Object.keys(db.docs('externalReports')).length, 2);
  assert.deepEqual(db.writes.slice(writesBefore).map((w) => w.collection), ['externalReports']);
});

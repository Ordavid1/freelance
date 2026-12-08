import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { DAY, NOW, storedListing, storedSource } from './helpers/external-fixtures.mjs';
import * as store from '../src/lib/external/store.ts';

const SRC = 'drushimavodot';

test('constants: collection names and the cache tag', () => {
  assert.equal(store.EXTERNAL_SOURCES_COLLECTION, 'externalSources');
  assert.equal(store.EXTERNAL_PROJECTS_COLLECTION, 'externalProjects');
  assert.equal(store.EXTERNAL_SUPPRESSIONS_COLLECTION, 'externalSuppressions');
  assert.equal(store.EXTERNAL_REPORTS_COLLECTION, 'externalReports');
  assert.equal(store.EXTERNAL_RUNS_COLLECTION, 'externalRuns');
  assert.equal(store.EXTERNAL_PROJECTS_TAG, 'external-projects');
});

test('listingDocId is <sourceId>__<sha1(externalId)>, stable and safe for odd ids', () => {
  const id = store.listingDocId(SRC, 'abc');
  assert.equal(id, `${SRC}__${createHash('sha1').update('abc').digest('hex')}`);
  assert.match(id, /^drushimavodot__[0-9a-f]{40}$/);
  assert.equal(store.listingDocId(SRC, 'abc'), id);
  assert.notEqual(store.listingDocId(SRC, 'abd'), id);
  assert.match(store.listingDocId(SRC, 'a/b?c#ד'), /^drushimavodot__[0-9a-f]{40}$/);
});

test('getSource and patchSource: absent is null, a patch creates and then merges nested fields', async () => {
  const db = createFakeFirestore();
  assert.equal(await store.getSource(db, SRC), null);
  await store.patchSource(db, SRC, { enabled: true, lastRun: { at: 1, ok: true, durationMs: 2, pulled: 3, candidates: 4, classified: 5, published: 6, held: 7, expired: 8, errors: 0 } });
  await store.patchSource(db, SRC, { failures: 2, attribution: { name: 'N', url: 'https://x.test/' }, pausedReason: undefined });
  const source = await store.getSource(db, SRC);
  assert.equal(source.enabled, true);
  assert.equal(source.failures, 2);
  assert.equal(source.lastRun.pulled, 3);
  assert.equal('pausedReason' in source, false, 'undefined is never written');
  await store.patchSource(db, SRC, { lastRun: { ok: false } });
  assert.equal((await store.getSource(db, SRC)).lastRun.pulled, 3, 'merge keeps sibling fields');
});

test('takeLease: free, held by another, expired, same owner, and a missing source', async () => {
  const db = createFakeFirestore({ externalSources: { [SRC]: storedSource() } });
  assert.equal(await store.takeLease(db, SRC, 'a', NOW), true);
  assert.deepEqual(db.docs('externalSources')[SRC].lease, { owner: 'a', until: NOW + 240_000 }, 'default 4 minutes');
  assert.equal(await store.takeLease(db, SRC, 'b', NOW + 1000), false, 'an unexpired lease of another owner refuses');
  assert.equal(await store.takeLease(db, SRC, 'b', NOW + 240_000 - 1), false);
  assert.equal(await store.takeLease(db, SRC, 'b', NOW + 240_000), true, 'expired at the boundary');
  assert.equal(db.docs('externalSources')[SRC].lease.owner, 'b');
  assert.equal(await store.takeLease(db, SRC, 'b', NOW + 241_000, 1000), true, 'the same owner renews');
  assert.equal(db.docs('externalSources')[SRC].lease.until, NOW + 242_000, 'custom duration');
  assert.equal(await store.takeLease(db, 'nope', 'a', NOW), false);
  assert.equal(db.docs('externalSources').nope, undefined, 'a lease never creates a source');
});

test('two overlapping takeLease calls: exactly one wins', async () => {
  const db = createFakeFirestore({ externalSources: { [SRC]: storedSource() } });
  const results = await Promise.all([store.takeLease(db, SRC, 'a', NOW), store.takeLease(db, SRC, 'b', NOW)]);
  assert.equal(results.filter(Boolean).length, 1);
});

test('releaseLease frees only the owner’s lease', async () => {
  const db = createFakeFirestore({ externalSources: { [SRC]: storedSource() } });
  await store.takeLease(db, SRC, 'a', NOW);
  assert.equal(await store.releaseLease(db, SRC, 'b'), false);
  assert.equal(db.docs('externalSources')[SRC].lease.owner, 'a');
  assert.equal(await store.releaseLease(db, SRC, 'a'), true);
  assert.equal(db.docs('externalSources')[SRC].lease, null);
  assert.equal(await store.releaseLease(db, SRC, 'a'), false, 'nothing to release');
  assert.equal(await store.releaseLease(db, 'nope', 'a'), false);
  assert.equal(await store.takeLease(db, SRC, 'b', NOW), true);
});

test('listings: write, get, delete, and loadListings by source with one equality query', async () => {
  const db = createFakeFirestore();
  const a = store.listingDocId(SRC, 'a'); const b = store.listingDocId(SRC, 'b');
  await store.writeListing(db, a, storedListing({ externalId: 'a' }));
  await store.writeListing(db, b, storedListing({ externalId: 'b', pay: undefined }));
  await store.writeListing(db, 'other__1', storedListing({ sourceId: 'other', externalId: 'z' }));
  assert.equal((await store.getListing(db, a)).externalId, 'a');
  assert.equal(await store.getListing(db, 'missing'), null);
  assert.equal('pay' in db.docs('externalProjects')[b], false);
  const loaded = await store.loadListings(db, SRC);
  assert.deepEqual(loaded.map((entry) => entry.id).sort(), [a, b].sort());
  assert.equal(loaded[0].listing.sourceId, SRC);
  await store.deleteListing(db, a);
  assert.equal(await store.getListing(db, a), null);
  assert.equal((await store.loadListings(db, SRC)).length, 1);
});

test('findByFingerprint: single equality query; expired, removed and past-end twins do not count', async () => {
  const db = createFakeFirestore();
  await store.writeListing(db, 'x__1', storedListing({ externalId: '1', fingerprint: 'F', status: 'active' }));
  await store.writeListing(db, 'x__2', storedListing({ externalId: '2', fingerprint: 'F', status: 'held' }));
  await store.writeListing(db, 'x__3', storedListing({ externalId: '3', fingerprint: 'F', status: 'expired' }));
  await store.writeListing(db, 'x__4', storedListing({ externalId: '4', fingerprint: 'F', status: 'removed' }));
  await store.writeListing(db, 'x__5', storedListing({ externalId: '5', fingerprint: 'F', status: 'active', expiresAt: NOW - 1 }));
  await store.writeListing(db, 'y__6', storedListing({ externalId: '6', sourceId: 'other', fingerprint: 'F', status: 'active' }));
  await store.writeListing(db, 'x__7', storedListing({ externalId: '7', fingerprint: 'G' }));
  db.queries.length = 0;
  const same = await store.findByFingerprint(db, SRC, 'F', NOW);
  assert.deepEqual(same.map((entry) => entry.id).sort(), ['x__1', 'x__2']);
  assert.deepEqual(db.queries, [{ collection: 'externalProjects', filters: [['fingerprint', '==']], orderBy: null }]);
  const any = await store.findByFingerprint(db, undefined, 'F', NOW);
  assert.deepEqual(any.map((entry) => entry.id).sort(), ['x__1', 'x__2', 'y__6']);
  assert.deepEqual(await store.findByFingerprint(db, SRC, 'none', NOW), []);
});

test('suppressions: set, get, delete, and a per-source equality list', async () => {
  const db = createFakeFirestore();
  const id = store.listingDocId(SRC, 'a');
  assert.equal(await store.getSuppression(db, id), null);
  await store.setSuppression(db, id, { sourceId: SRC, reason: 'takedown', at: NOW, by: 'or' });
  await store.setSuppression(db, 'other__1', { sourceId: 'other', reason: 'rejected', at: NOW, by: 'system' });
  assert.equal((await store.getSuppression(db, id)).reason, 'takedown');
  const listed = await store.listSuppressions(db, SRC);
  assert.deepEqual(listed.map((entry) => entry.id), [id]);
  await store.deleteSuppression(db, id);
  assert.equal(await store.getSuppression(db, id), null);
  assert.deepEqual(await store.listSuppressions(db, SRC), []);
});

test('reports: add, list (newest first, optional status equality), patch', async () => {
  const db = createFakeFirestore();
  const base = { slug: 'ext:drushimavodot:1', sourceId: SRC, kind: 'removal', message: 'm', status: 'open' };
  const first = await store.addReport(db, { ...base, createdAt: 1000, contact: undefined });
  const second = await store.addReport(db, { ...base, createdAt: 3000 });
  const third = await store.addReport(db, { ...base, createdAt: 2000, status: 'done' });
  assert.ok(first && second && third && first !== second);
  assert.equal('contact' in db.docs('externalReports')[first], false);
  assert.deepEqual((await store.listReports(db)).map((entry) => entry.id), [second, third, first]);
  db.queries.length = 0;
  assert.deepEqual((await store.listReports(db, { status: 'open' })).map((entry) => entry.id), [second, first]);
  assert.deepEqual(db.queries, [{ collection: 'externalReports', filters: [['status', '==']], orderBy: null }]);
  assert.equal((await store.listReports(db, {}, 1)).length, 1);
  await store.patchReport(db, first, { status: 'done', handledBy: 'or', handledAt: NOW });
  const patched = db.docs('externalReports')[first];
  assert.deepEqual([patched.status, patched.handledBy, patched.message], ['done', 'or', 'm']);
});

test('addRun stores counts under a given or generated id', async () => {
  const db = createFakeFirestore();
  const run = { sourceId: SRC, at: NOW, ok: true, durationMs: 5, pulled: 1, candidates: 1, classified: 1, published: 1, held: 0, expired: 0, errors: 0 };
  assert.equal(await store.addRun(db, run, 'run-1'), 'run-1');
  const generated = await store.addRun(db, { ...run, tokens: { input: 1, output: 2 } });
  assert.ok(generated);
  assert.equal(db.docs('externalRuns')['run-1'].pulled, 1);
  assert.deepEqual(db.docs('externalRuns')[generated].tokens, { input: 1, output: 2 });
});

test('sweep: retention windows, single-field range queries, the cap, and only what is old', async () => {
  const db = createFakeFirestore();
  await store.writeListing(db, 'l-old', storedListing({ status: 'expired', endedAt: NOW - 15 * DAY, endedReason: 'left-feed' }));
  await store.writeListing(db, 'l-new', storedListing({ status: 'expired', endedAt: NOW - 13 * DAY, endedReason: 'left-feed' }));
  await store.writeListing(db, 'l-live', storedListing());
  await store.addRun(db, { sourceId: SRC, at: NOW - 91 * DAY, ok: true, durationMs: 1, pulled: 0, candidates: 0, classified: 0, published: 0, held: 0, expired: 0, errors: 0 }, 'r-old');
  await store.addRun(db, { sourceId: SRC, at: NOW - 89 * DAY, ok: true, durationMs: 1, pulled: 0, candidates: 0, classified: 0, published: 0, held: 0, expired: 0, errors: 0 }, 'r-new');
  await store.addReport(db, { slug: 's', sourceId: SRC, kind: 'removal', message: 'm', status: 'done', createdAt: NOW - 366 * DAY });
  await store.addReport(db, { slug: 's', sourceId: SRC, kind: 'removal', message: 'm', status: 'open', createdAt: NOW - 300 * DAY });
  db.queries.length = 0;
  assert.deepEqual(await store.sweep(db, NOW), { listings: 1, runs: 1, reports: 1 });
  assert.deepEqual(Object.keys(db.docs('externalProjects')).sort(), ['l-live', 'l-new']);
  assert.deepEqual(Object.keys(db.docs('externalRuns')), ['r-new']);
  assert.equal(Object.keys(db.docs('externalReports')).length, 1);
  assert.deepEqual(db.queries, [
    { collection: 'externalProjects', filters: [['endedAt', '<']], orderBy: null },
    { collection: 'externalRuns', filters: [['at', '<']], orderBy: null },
    { collection: 'externalReports', filters: [['createdAt', '<']], orderBy: null },
  ]);
  assert.deepEqual(await store.sweep(db, NOW), { listings: 0, runs: 0, reports: 0 }, 'idempotent');
});

test('sweep deletes at most maxDocs (default 200) documents across all three kinds', async () => {
  const db = createFakeFirestore();
  for (let i = 0; i < 5; i++) await store.writeListing(db, `l${i}`, storedListing({ status: 'expired', endedAt: NOW - 20 * DAY }));
  for (let i = 0; i < 5; i++) await store.addRun(db, { sourceId: SRC, at: NOW - 100 * DAY, ok: true, durationMs: 1, pulled: 0, candidates: 0, classified: 0, published: 0, held: 0, expired: 0, errors: 0 }, `r${i}`);
  assert.deepEqual(await store.sweep(db, NOW, { maxDocs: 7 }), { listings: 5, runs: 2, reports: 0 });
  assert.equal(Object.keys(db.docs('externalRuns')).length, 3);
  assert.deepEqual(await store.sweep(db, NOW, { maxDocs: 0 }), { listings: 0, runs: 0, reports: 0 });
  assert.deepEqual(await store.sweep(db, NOW), { listings: 0, runs: 3, reports: 0 });
});

test('no store function issues a query that needs a composite index', async () => {
  const db = createFakeFirestore({ externalSources: { [SRC]: storedSource() } });
  await store.takeLease(db, SRC, 'a', NOW);
  await store.loadListings(db, SRC);
  await store.findByFingerprint(db, SRC, 'F');
  await store.listSuppressions(db, SRC);
  await store.listReports(db, { status: 'open' });
  await store.sweep(db, NOW);
  assert.ok(db.queries.length >= 6);
  for (const query of db.queries) {
    assert.equal(query.filters.length, 1, JSON.stringify(query));
    assert.equal(query.orderBy, null);
  }
});

test('writeListingGuarded writes unless there is a suppression or the document is removed', async () => {
  const db = createFakeFirestore();
  const id = store.listingDocId(SRC, 'g-1');
  assert.equal(await store.writeListingGuarded(db, id, storedListing({ externalId: 'g-1' })), true);
  assert.equal(db.docs(store.EXTERNAL_PROJECTS_COLLECTION)[id].status, 'active');
  await store.setSuppression(db, id, { sourceId: SRC, reason: 'takedown', at: NOW, by: 'owner' });
  assert.equal(await store.writeListingGuarded(db, id, storedListing({ externalId: 'g-1', title: 'again' })), false);
  assert.equal(db.docs(store.EXTERNAL_PROJECTS_COLLECTION)[id].title, 'Freelance designer');
  const id2 = store.listingDocId(SRC, 'g-2');
  await store.writeListing(db, id2, storedListing({ externalId: 'g-2', status: 'removed', title: '' }));
  assert.equal(await store.writeListingGuarded(db, id2, storedListing({ externalId: 'g-2', title: 'back' })), false);
  assert.equal(db.docs(store.EXTERNAL_PROJECTS_COLLECTION)[id2].title, '');
});

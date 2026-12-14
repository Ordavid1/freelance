import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { runSource, runDueSources } from '../src/lib/external/run.ts';
import { listingDocId } from '../src/lib/external/store.ts';
import { shouldAudit } from '../src/lib/external/review.ts';
import { adapter } from '../src/lib/external/sources/drushimavodot.ts';
import { isVisible, sourceIsLive, toExternalProject } from '../src/lib/external/public.ts';
import { ImportError } from '../src/lib/imports/errors.ts';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const DAY = 86_400_000;
const HOUR = 3_600_000;
const SRC = 'drushimavodot';
const ATTRIBUTION = { name: 'Test Board', url: 'https://www.drushimavodot.co.il/' };
const GOOD = { kind: 'freelance', market: 'israel', workMode: 'remote', recipientNamed: true, category: 'design', language: 'he', flags: [], confidence: 0.95 };
const idOf = (externalId) => listingDocId(SRC, externalId);

/** Synthetic feed job; title, company and body carry a marker so a leak is easy to find. */
function job(n, over = {}) {
  return {
    id: `j${n}`, title: `SECRET-TITLE-${n}`, company: `SECRET-ORG-${n}`, location: 'Tel Aviv', category: 'cat', employment_type: 'פרילנס',
    remote_work: true, description: `SECRET-BODY-${n} plain text`, published_at: new Date(NOW - 2 * DAY).toISOString(), updated_at: null,
    expires_at: new Date(NOW + 10 * DAY).toISOString(), url: `https://www.drushimavodot.co.il/job/j${n}?utm_source=partner`, ...over,
  };
}
const jobs = (count, from = 1) => Array.from({ length: count }, (_, i) => job(from + i));

function world({ source = {}, feed = [], seed = {} } = {}) {
  const w = {
    t: NOW, feed, total: null, fetchCalls: 0, fetchError: null, classifyCalls: [], answers: {}, failWith: null,
    active: 0, maxActive: 0, onClassify: null, logs: [], revalidated: 0, ids: 0,
    db: createFakeFirestore({ externalSources: { [SRC]: { enabled: true, lease: null, failures: 0, trust: { reviewed: 0, autoPublish: true }, ...source } }, ...seed }),
  };
  w.deps = (owner = 'run-1') => ({
    db: w.db,
    fetchJson: async () => {
      w.fetchCalls += 1;
      if (w.fetchError) throw w.fetchError;
      return structuredClone({ total: w.total ?? w.feed.length, limit: 500, offset: 0, next: null, attribution: ATTRIBUTION, jobs: w.feed });
    },
    classify: async (candidate) => {
      w.classifyCalls.push(candidate.title);
      w.active += 1; w.maxActive = Math.max(w.maxActive, w.active);
      w.onClassify?.();
      await new Promise((resolve) => setImmediate(resolve));
      w.active -= 1;
      if (w.failWith) return { ok: false, reason: w.failWith };
      const override = w.answers[candidate.externalId] ?? {};
      return { ok: true, classification: { ...GOOD, ...override }, promptVersion: 'test-v1', model: 'fake-model', tokens: { input: 10, output: 2, total: 12 } };
    },
    now: () => w.t, owner, log: (entry) => w.logs.push(entry), revalidate: () => { w.revalidated += 1; },
    promptVersion: 'test-v1', newId: () => `run-${++w.ids}`,
  });
  w.run = (owner) => runSource(adapter, w.deps(owner));
  w.source = () => w.db.docs('externalSources')[SRC];
  w.listings = () => w.db.docs('externalProjects');
  w.listing = (externalId) => w.listings()[idOf(externalId)];
  w.logged = (event) => w.logs.filter((l) => l.event === event);
  return w;
}
const advance = (w, ms = HOUR) => { w.t += ms; };

test('first run: pulls, classifies, publishes and records counts', async () => {
  const w = world({ feed: jobs(3) });
  const summary = await w.run();
  assert.equal(summary.status, 'ran');
  assert.equal(summary.ok, true);
  assert.deepEqual([summary.pulled, summary.candidates, summary.classified, summary.published, summary.held, summary.expired], [3, 3, 3, 3, 0, 0]);
  assert.equal(w.classifyCalls.length, 3);
  const l = w.listing('j1');
  assert.equal(l.status, 'active');
  assert.equal(l.fetchedAt, NOW);
  assert.equal(l.lastSeenAt, NOW);
  assert.equal(l.expiresAt, NOW + 10 * DAY);
  assert.equal(l.hold, null);
  assert.equal(l.classification.model, 'fake-model');
  assert.equal(l.classification.promptVersion, 'test-v1');
  assert.equal(l.classification.decidedAt, NOW);
  assert.equal(l.classifyAttempts, 0);
  const s = w.source();
  assert.deepEqual(s.attribution, ATTRIBUTION);
  assert.equal(s.lastCompletePullAt, NOW);
  assert.equal(s.lastCompleteCount, 3);
  assert.equal(s.failures, 0);
  assert.equal(s.nextDueAt, NOW + HOUR);
  assert.equal(s.lease, null);
  assert.equal(s.licenceCheckedOn, adapter.licence.checkedOn);
  assert.deepEqual(s.surfaces, adapter.licence.surfaces);
  assert.deepEqual(s.lastRun, { at: NOW, ok: true, durationMs: 0, pulled: 3, candidates: 3, classified: 3, published: 3, held: 0, expired: 0, errors: 0 });
  const runs = Object.values(w.db.docs('externalRuns'));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].sourceId, SRC);
  assert.deepEqual(runs[0].tokens, { input: 30, output: 6 });
  assert.equal(w.revalidated, 1);
});

test('a new listing without a reviewed mark and without auto-publish is held review-required', async () => {
  const w = world({ feed: jobs(1), source: { trust: { reviewed: 0, autoPublish: false } } });
  const summary = await w.run();
  assert.equal(summary.held, 1);
  assert.equal(w.listing('j1').status, 'held');
  assert.deepEqual(w.listing('j1').hold, { reasons: ['review-required'], at: NOW });
});

test('unchanged re-run: no model call, only lastSeenAt moves', async () => {
  const w = world({ feed: jobs(3) });
  await w.run();
  w.classifyCalls.length = 0;
  advance(w);
  w.feed = w.feed.map((j) => ({ ...j, updated_at: new Date(w.t).toISOString() })); // updated_at is not part of the hash
  const summary = await w.run();
  assert.equal(w.classifyCalls.length, 0);
  assert.equal(summary.unchanged, 3);
  assert.equal(summary.modelCalls, 0);
  assert.equal(w.listing('j2').lastSeenAt, NOW + HOUR);
  assert.equal(w.listing('j2').fetchedAt, NOW);
  assert.equal(w.listing('j2').status, 'active');
});

test('a run before nextDueAt does nothing and costs no fetch', async () => {
  const w = world({ feed: jobs(1) });
  await w.run();
  const calls = w.fetchCalls;
  const summary = await w.run();
  assert.equal(summary.status, 'skipped');
  assert.equal(summary.skipReason, 'not-due');
  assert.equal(w.fetchCalls, calls);
});

test('content change: re-classified, and a human reviewed mark carries', async () => {
  const w = world({ feed: jobs(1), source: { trust: { reviewed: 0, autoPublish: false } } });
  await w.run();
  // the reviewer approves it (what the review tool will do)
  await w.db.collection('externalProjects').doc(idOf('j1')).set({ status: 'active', hold: null, reviewed: { by: 'owner', at: NOW } }, { merge: true });
  w.classifyCalls.length = 0;
  advance(w);
  w.feed = [job(1, { description: 'SECRET-BODY-1 changed text' })];
  const summary = await w.run();
  assert.equal(w.classifyCalls.length, 1);
  assert.equal(summary.classified, 1);
  const l = w.listing('j1');
  assert.equal(l.status, 'active');
  assert.deepEqual(l.reviewed, { by: 'owner', at: NOW });
  assert.match(l.excerpt, /changed text/);
  assert.equal(l.fetchedAt, NOW);
});

test('content change that fails rows 1 to 8 drops the human mark and holds', async () => {
  const w = world({ feed: jobs(1), source: { trust: { reviewed: 0, autoPublish: false } } });
  await w.run();
  await w.db.collection('externalProjects').doc(idOf('j1')).set({ status: 'active', hold: null, reviewed: { by: 'owner', at: NOW } }, { merge: true });
  advance(w);
  w.feed = [job(1, { description: 'SECRET-BODY-1 now abroad' })];
  w.answers.j1 = { market: 'abroad' };
  await w.run();
  const l = w.listing('j1');
  assert.equal(l.status, 'held');
  assert.deepEqual(l.hold.reasons, ['market-not-israel']);
  assert.equal(l.reviewed, null);
});

test('a listing that leaves the feed is expired left-feed; the others stay', async () => {
  const w = world({ feed: jobs(4) });
  await w.run();
  advance(w);
  w.feed = jobs(3);
  const summary = await w.run();
  assert.equal(summary.expired, 1);
  const gone = w.listing('j4');
  assert.equal(gone.status, 'expired');
  assert.equal(gone.endedReason, 'left-feed');
  assert.equal(gone.endedAt, NOW + HOUR);
  assert.equal(w.listing('j1').status, 'active');
});

test('a partial pull expires nothing, records the failure with backoff, keeps the attribution, logs ERROR', async () => {
  const w = world({ feed: jobs(4) });
  await w.run();
  const completeAt = w.source().lastCompletePullAt;
  advance(w);
  w.feed = jobs(2);
  w.total = 4; // the feed says 4, delivers 2
  const summary = await w.run();
  assert.equal(summary.ok, false);
  assert.equal(summary.expired, 0);
  assert.equal(w.listing('j3').status, 'active');
  assert.equal(w.listing('j4').status, 'active');
  const s = w.source();
  assert.equal(s.failures, 1);
  assert.equal(s.nextDueAt, w.t + 2 * HOUR);
  assert.equal(s.lastCompletePullAt, completeAt); // so the reader's staleness rule empties the section when pulls keep failing
  assert.deepEqual(s.attribution, ATTRIBUTION);
  assert.equal(s.lastRun.ok, false);
  assert.ok(w.logged('external_source_failed').some((l) => l.severity === 'ERROR'));
});

test('a half-size complete pull expires nothing and logs external_source_shrink at ERROR', async () => {
  const w = world({ feed: jobs(10) });
  await w.run();
  advance(w);
  w.feed = jobs(4);
  const summary = await w.run();
  assert.equal(summary.expired, 0);
  assert.equal(w.listing('j9').status, 'active');
  const shrink = w.logged('external_source_shrink');
  assert.equal(shrink.length, 1);
  assert.equal(shrink[0].severity, 'ERROR');
  assert.equal(w.source().lastCompleteCount, 10);
});

test('a lasting shrink deadlocks until --reset-baseline: then one pull sets the baseline and the next expires what left', async () => {
  const { setSource } = await import('../src/lib/external/review.ts');
  const w = world({ feed: jobs(10) });
  await w.run();
  advance(w);
  w.feed = jobs(4);
  await w.run(); advance(w);
  await w.run(); advance(w);
  assert.equal(w.source().lastCompleteCount, 10, 'two shrunk pulls leave the baseline and the pull time stale');
  assert.equal(w.listing('j9').status, 'active');
  assert.equal((await setSource(w.db, SRC, { kind: 'reset-baseline' }, { actor: 'tester', now: w.t, commit: true })).ok, true);
  const first = await w.run(); advance(w);
  assert.equal(first.expired, 0, 'the first pull after the reset only sets the baseline');
  assert.equal(w.source().lastCompleteCount, 4);
  assert.equal(w.source().lastCompletePullAt, w.t - HOUR);
  const second = await w.run();
  assert.equal(second.expired, 6);
  assert.equal(w.listing('j9').status, 'expired');
});

test('nextDueAt counts from the run start, and applyMode comes from the candidate', async () => {
  const w = world({ feed: jobs(1) });
  const start = w.t;
  w.onClassify = () => { w.t += 60_000; };
  await w.run();
  assert.ok(w.t > start, 'the run took time');
  assert.equal(w.source().nextDueAt, start + HOUR, 'the interval counts from the run start');
  assert.equal(w.listing('j1').applyMode, 'external-link');
});

test('age: an active listing past its expiresAt expires on every run, even a failed pull', async () => {
  const far = new Date(NOW + 90 * DAY).toISOString();
  const w = world({ feed: [job(1, { expires_at: far })] });
  await w.run();
  assert.equal(w.listing('j1').expiresAt, NOW + 30 * DAY); // min(feed expiry, fetchedAt + 30 days)
  w.t = NOW + 31 * DAY;
  w.fetchError = new Error('network');
  const summary = await w.run();
  assert.equal(summary.ok, false);
  assert.equal(w.listing('j1').status, 'expired');
  assert.equal(w.listing('j1').endedReason, 'age');
});

test('expiresAt may be lowered by a later pull but never raised', async () => {
  const w = world({ feed: [job(1)] });
  await w.run();
  assert.equal(w.listing('j1').expiresAt, NOW + 10 * DAY);
  advance(w);
  w.feed = [job(1, { expires_at: new Date(NOW + 5 * DAY).toISOString() })];
  await w.run();
  assert.equal(w.listing('j1').expiresAt, NOW + 5 * DAY);
  advance(w);
  w.feed = [job(1, { expires_at: new Date(NOW + 25 * DAY).toISOString() })];
  await w.run();
  assert.equal(w.listing('j1').expiresAt, NOW + 5 * DAY);
});

test('stored ids go first: a new listing with the same fingerprint listed earlier is the duplicate, the stored one stays active', async () => {
  const w = world({ feed: [job(1)] });
  await w.run();
  advance(w);
  const twin = job(2, { title: 'SECRET-TITLE-1', company: 'SECRET-ORG-1' });
  w.feed = [twin, job(1)];
  w.classifyCalls.length = 0;
  const summary = await w.run();
  assert.equal(w.listing('j1').status, 'active');
  assert.equal(w.listing('j2'), undefined);
  assert.equal(summary.duplicates, 1);
  assert.equal(w.classifyCalls.length, 0);
});

test('a new listing whose twin is stored but not in the feed is a duplicate by fingerprint; once the twin expired it is accepted', async () => {
  const w = world({ feed: [job(1)] });
  await w.run();
  advance(w);
  w.feed = [job(2, { title: 'SECRET-TITLE-1', company: 'SECRET-ORG-1' })];
  const summary = await w.run();
  assert.equal(summary.duplicates, 1);
  assert.equal(w.listing('j2'), undefined);
  assert.equal(w.listing('j1').status, 'expired'); // it left the feed (the shrink guard does not apply: 1 id against 1)
  advance(w);
  await w.run();
  assert.equal(w.listing('j2').status, 'active');
});

test('a suppression blocks a republish: no write, no model call', async () => {
  const w = world({ feed: jobs(2), seed: { externalSuppressions: { [idOf('j1')]: { sourceId: SRC, reason: 'takedown', at: NOW - DAY, by: 'owner' } } } });
  await w.run();
  assert.equal(w.listing('j1'), undefined);
  assert.equal(w.listing('j2').status, 'active');
  assert.deepEqual(w.classifyCalls, ['SECRET-TITLE-2']);
});

test('reject: a reject flag writes a rejected suppression and no listing; an existing listing is deleted; later runs skip it', async () => {
  const w = world({ feed: jobs(2) });
  w.answers.j2 = { flags: ['scam'] };
  const first = await w.run();
  assert.equal(first.rejected, 1);
  assert.equal(w.listing('j2'), undefined);
  const suppression = w.db.docs('externalSuppressions')[idOf('j2')];
  assert.equal(suppression.reason, 'rejected');
  assert.equal(suppression.sourceId, SRC);
  // an active listing whose new content turns out to be a scam
  advance(w);
  w.feed = [job(1, { description: 'SECRET-BODY-1 pay us a fee' }), job(2)];
  w.answers.j1 = { flags: ['spam'] };
  w.classifyCalls.length = 0;
  await w.run();
  assert.equal(w.listing('j1'), undefined);
  assert.equal(w.db.docs('externalSuppressions')[idOf('j1')].reason, 'rejected');
  assert.deepEqual(w.classifyCalls, ['SECRET-TITLE-1']); // j2 is suppressed: no model call
});

test('classification unavailable: held unclassified, retried next run, classification-failed after 3 attempts, recovers', async () => {
  const w = world({ feed: jobs(1) });
  w.failWith = 'unavailable';
  const first = await w.run();
  assert.equal(first.held, 1);
  assert.deepEqual(w.listing('j1').hold.reasons, ['unclassified']);
  assert.equal(w.listing('j1').classifyAttempts, 1);
  assert.equal(w.listing('j1').classification, null);
  advance(w);
  await w.run();
  assert.equal(w.listing('j1').classifyAttempts, 2);
  assert.deepEqual(w.listing('j1').hold.reasons, ['unclassified']);
  advance(w);
  await w.run();
  assert.equal(w.listing('j1').classifyAttempts, 3);
  assert.deepEqual(w.listing('j1').hold.reasons, ['classification-failed']);
  assert.equal(w.classifyCalls.length, 3);
  w.failWith = null;
  advance(w);
  await w.run();
  assert.equal(w.listing('j1').status, 'active');
  assert.equal(w.listing('j1').classifyAttempts, 0);
});

test('60 model calls per run, 3 in parallel; the rest wait unclassified without a counted attempt, and finish next run', async () => {
  const w = world({ feed: jobs(75) });
  const summary = await w.run();
  assert.equal(w.classifyCalls.length, 60);
  assert.equal(summary.modelCalls, 60);
  assert.equal(w.maxActive, 3);
  assert.equal(summary.deferred, 15);
  const waiting = Object.values(w.listings()).filter((l) => l.classification === null);
  assert.equal(waiting.length, 15);
  assert.ok(waiting.every((l) => l.status === 'held' && l.hold.reasons[0] === 'unclassified' && l.classifyAttempts === 0));
  advance(w);
  await w.run();
  assert.equal(w.classifyCalls.length, 75);
  assert.equal(Object.values(w.listings()).filter((l) => l.status === 'active').length, 75);
});

test('the 150 s wall clock stops new model calls', async () => {
  const w = world({ feed: jobs(10) });
  w.onClassify = () => { w.t += 100_000; };
  const summary = await w.run();
  assert.equal(summary.modelCalls, 2);
  assert.equal(summary.deferred, 8);
  assert.equal(Object.values(w.listings()).filter((l) => l.classification === null).length, 8);
});

test('lease: an overlapping run does nothing; a lease that expired can be retaken', async () => {
  const w = world({ feed: jobs(1), source: { lease: { owner: 'someone-else', until: NOW + 60_000 } } });
  const blocked = await w.run('me');
  assert.equal(blocked.skipReason, 'lease-held');
  assert.equal(w.fetchCalls, 0);
  assert.equal(w.source().lease.owner, 'someone-else');
  w.t = NOW + 61_000;
  const retaken = await w.run('me');
  assert.equal(retaken.status, 'ran');
  assert.equal(w.source().lease, null);

  const race = world({ feed: jobs(2) });
  const [a, b] = await Promise.all([race.run('a'), race.run('b')]);
  assert.deepEqual([a.status, b.status].sort(), ['ran', 'skipped']);
  assert.equal(race.fetchCalls, 1);
});

test('backoff doubles up to 6 hours; five failures in a row pause the source', async () => {
  const w = world({ feed: jobs(1) });
  w.fetchError = new Error('boom');
  const waits = [];
  for (let i = 1; i <= 5; i += 1) {
    const before = w.t;
    await w.run();
    waits.push(w.source().nextDueAt - before);
    assert.equal(w.source().failures, i);
    w.t = w.source().nextDueAt;
  }
  assert.deepEqual(waits, [2 * HOUR, 4 * HOUR, 6 * HOUR, 6 * HOUR, 6 * HOUR]);
  assert.equal(w.source().pausedReason, 'failures');
  const calls = w.fetchCalls;
  const next = await w.run();
  assert.equal(next.skipReason, 'paused');
  assert.equal(w.fetchCalls, calls);
  assert.ok(w.logged('external_source_failed').some((l) => l.paused === true && l.reason === 'failures'));
});

test('a refusal (HTTP 403 or 410) pauses the source as source-refused with an ERROR; a 404 is only a failure', async () => {
  for (const status of [403, 410]) {
    const w = world({ feed: jobs(1) });
    w.fetchError = new ImportError(status === 410 ? 'NOT_FOUND' : 'UPSTREAM_UNAVAILABLE', undefined, status);
    await w.run();
    assert.equal(w.source().pausedReason, 'source-refused');
    assert.ok(w.logged('external_source_failed').some((l) => l.severity === 'ERROR' && l.reason === 'source-refused'));
  }
  const w = world({ feed: jobs(1) });
  w.fetchError = new ImportError('NOT_FOUND', undefined, 404);
  await w.run();
  assert.equal(w.source().pausedReason, undefined);
  assert.equal(w.source().failures, 1);
});

test('licence evidence gone stale pauses the source as licence-invalid and fetches nothing', async () => {
  const w = world({ feed: jobs(1) });
  w.t = NOW + 120 * DAY;
  const summary = await w.run();
  assert.equal(summary.skipReason, 'licence-invalid');
  assert.equal(w.fetchCalls, 0);
  assert.equal(w.source().pausedReason, 'licence-invalid');
  assert.ok(w.logged('external_source_failed').some((l) => l.severity === 'ERROR' && l.reason === 'licence-invalid'));
});

test('guards: a missing, disabled or paused source document means no fetch at all', async () => {
  const missing = world({ feed: jobs(1) });
  await missing.db.collection('externalSources').doc(SRC).delete();
  assert.equal((await runSource(adapter, missing.deps())).skipReason, 'source-missing');
  assert.equal(missing.fetchCalls, 0);
  assert.equal(missing.source(), undefined);
  const disabled = world({ feed: jobs(1), source: { enabled: false } });
  assert.equal((await disabled.run()).skipReason, 'disabled');
  const paused = world({ feed: jobs(1), source: { pausedReason: 'manual' } });
  assert.equal((await paused.run()).skipReason, 'paused');
  for (const x of [disabled, paused]) { assert.equal(x.fetchCalls, 0); assert.equal(x.classifyCalls.length, 0); assert.equal(x.revalidated, 0); }
  const all = await runDueSources(missing.deps());
  assert.equal(all.length, 1);
  assert.equal(all[0].status, 'skipped');
  assert.equal(missing.fetchCalls, 0);
});

test('runDueSources runs every registered enabled source', async () => {
  const w = world({ feed: jobs(2) });
  const all = await runDueSources(w.deps());
  assert.deepEqual(all.map((s) => [s.sourceId, s.status]), [[SRC, 'ran']]);
});

test('a stored listing that now fails the prefilter is held (prefilter:<reason>) or expired (prefilter)', async () => {
  const w = world({ feed: jobs(2) });
  await w.run();
  advance(w);
  w.feed = [job(1, { employment_type: 'משרה מלאה' }), job(2, { expires_at: new Date(w.t - 1000).toISOString() })];
  await w.run();
  assert.equal(w.listing('j1').status, 'held');
  assert.deepEqual(w.listing('j1').hold.reasons, ['prefilter:not-freelance-type']);
  assert.equal(w.listing('j2').status, 'expired');
  assert.equal(w.listing('j2').endedReason, 'prefilter');
});

test('sweep runs: old ended listings and old runs are deleted', async () => {
  const old = { sourceId: SRC, status: 'expired', endedAt: NOW - 20 * DAY, endedReason: 'age', externalId: 'old' };
  const w = world({ feed: jobs(1), seed: { externalProjects: { oldlisting: old }, externalRuns: { oldrun: { sourceId: SRC, at: NOW - 100 * DAY } } } });
  const summary = await w.run();
  assert.equal(w.db.docs('externalProjects').oldlisting, undefined);
  assert.equal(w.db.docs('externalRuns').oldrun, undefined);
  assert.equal(summary.swept, 2);
});

test('run documents, lastRun and logs carry counts only, never listing text; the stored classification is enums only', async () => {
  const w = world({ feed: jobs(3) });
  w.answers.j2 = { flags: ['scam'] };
  await w.run();
  advance(w);
  w.feed = jobs(1);
  w.total = 3;
  await w.run(); // a failed pull as well
  const haystack = JSON.stringify([w.db.docs('externalRuns'), w.source().lastRun, w.logs, w.db.docs('externalSuppressions')]);
  assert.doesNotMatch(haystack, /SECRET-/);
  const allowed = new Set(['sourceId', 'at', 'ok', 'durationMs', 'pulled', 'candidates', 'classified', 'published', 'held', 'expired', 'errors', 'tokens']);
  for (const run of Object.values(w.db.docs('externalRuns'))) for (const key of Object.keys(run)) assert.ok(allowed.has(key), key);
  for (const l of Object.values(w.listings())) {
    if (!l.classification) continue;
    assert.deepEqual(Object.keys(l.classification).sort(), ['category', 'confidence', 'decidedAt', 'flags', 'kind', 'language', 'market', 'model', 'promptVersion', 'recipientNamed', 'workMode']);
    for (const value of Object.values(l.classification)) assert.notEqual(typeof value === 'string' && value.includes('SECRET'), true);
  }
});

test('queries stay single-field: no run needs a composite index', async () => {
  const w = world({ feed: jobs(3) });
  await w.run();
  for (const q of w.db.queries) assert.ok(q.filters.length <= 1 && q.orderBy === null, JSON.stringify(q));
});

test('first run on a fresh source with autoPublish false leaves every listing held as review-required, none active, and the reader returns nothing', async () => {
  const w = world({ feed: jobs(5), source: { trust: { reviewed: 0, autoPublish: false } } });
  const summary = await w.run();
  assert.equal(summary.published, 0);
  assert.equal(summary.held, 5);
  const stored = Object.values(w.listings());
  assert.equal(stored.length, 5);
  for (const l of stored) {
    assert.equal(l.status, 'held');
    assert.ok(l.hold.reasons.includes('review-required'), JSON.stringify(l.hold));
  }
  assert.equal(stored.filter((l) => l.status === 'active').length, 0);
  // What listExternalProjects does with these documents, through its pure pieces: the source is live, yet nothing is visible.
  assert.equal(sourceIsLive(w.source(), adapter.licence, NOW), true);
  const shown = stored.filter((l) => isVisible(l, NOW)).map((l) => toExternalProject(l, w.source().attribution)).filter(Boolean);
  assert.deepEqual(shown, []);
});

test('takedown race: a suppression created while the run classifies is respected for a new listing', async () => {
  const w = world({ feed: jobs(2) });
  w.onClassify = () => { w.db.collection('externalSuppressions').doc(idOf('j1')).set({ sourceId: SRC, reason: 'takedown', at: NOW, by: 'report' }); };
  const summary = await w.run();
  assert.equal(w.listing('j1'), undefined);
  assert.equal(w.listing('j2').status, 'active');
  assert.equal(summary.errors, 0);
  assert.equal(summary.skipped, 1);
});

test('takedown race: a removed shell created while the run classifies is never overwritten, and its text never returns', async () => {
  const w = world({ feed: jobs(1) });
  await w.run();
  advance(w);
  w.feed = [job(1, { title: 'SECRET-TITLE-1 changed' })];
  w.onClassify = () => {
    w.db.collection('externalProjects').doc(idOf('j1')).set({ ...w.listing('j1'), status: 'removed', endedAt: w.t, endedReason: 'takedown', title: '', organisation: '', location: '', excerpt: '', sourceUrl: '' });
  };
  const summary = await w.run();
  const l = w.listing('j1');
  assert.equal(l.status, 'removed');
  assert.equal(l.title, '');
  assert.equal(l.excerpt, '');
  assert.equal(summary.errors, 0);
  assert.equal(summary.skipped, 1);
  assert.ok(!JSON.stringify(w.listings()).includes('changed'));
});

test('takedown race: a left-feed expiry does not undo a takedown that arrived during the run', async () => {
  const w = world({ feed: jobs(1) });
  await w.run();
  advance(w);
  w.feed = [job(2), job(3)]; // j1 left the feed; the new ones are classified after the load
  w.onClassify = () => {
    w.db.collection('externalSuppressions').doc(idOf('j1')).set({ sourceId: SRC, reason: 'takedown', at: w.t, by: 'report' });
    w.db.collection('externalProjects').doc(idOf('j1')).set({ ...w.listing('j1'), status: 'removed', title: '', endedAt: w.t, endedReason: 'takedown' });
  };
  const summary = await w.run();
  assert.equal(w.listing('j1').status, 'removed');
  assert.equal(w.listing('j1').endedReason, 'takedown');
  assert.equal(summary.expired, 0);
  assert.equal(summary.errors, 0);
});

test('prefilter hold recovers: the feed restores the type, the stored classification is decided again with no model call', async () => {
  const w = world({ feed: jobs(1) });
  await w.run();
  const hash = w.listing('j1').contentHash;
  advance(w);
  w.feed = [job(1, { employment_type: 'משרה מלאה' })];
  await w.run();
  assert.deepEqual(w.listing('j1').hold.reasons, ['prefilter:not-freelance-type']);
  assert.equal(w.listing('j1').contentHash, hash);
  assert.ok(w.listing('j1').classification);
  w.classifyCalls.length = 0;
  advance(w);
  w.feed = [job(1)];
  const summary = await w.run();
  assert.equal(w.classifyCalls.length, 0);
  assert.equal(summary.modelCalls, 0);
  assert.equal(w.listing('j1').status, 'active');
  assert.equal(w.listing('j1').hold, null);
  assert.equal(summary.published, 1);
});

test('prefilter hold recovers to review-required when autoPublish is off', async () => {
  const w = world({ feed: jobs(1), source: { trust: { reviewed: 0, autoPublish: false } } });
  await w.run();
  advance(w);
  w.feed = [job(1, { employment_type: 'משרה מלאה' })];
  await w.run();
  advance(w);
  w.feed = [job(1)];
  w.classifyCalls.length = 0;
  await w.run();
  assert.equal(w.classifyCalls.length, 0);
  assert.equal(w.listing('j1').status, 'held');
  assert.deepEqual(w.listing('j1').hold.reasons, ['review-required']);
});

test('prefilter hold without a stored classification is classified normally when it recovers', async () => {
  const w = world({ feed: jobs(1) });
  await w.run();
  advance(w);
  w.feed = [job(1, { employment_type: 'משרה מלאה' })];
  await w.run();
  await w.db.collection('externalProjects').doc(idOf('j1')).set({ classification: null }, { merge: true });
  advance(w);
  w.feed = [job(1)];
  w.classifyCalls.length = 0;
  await w.run();
  assert.equal(w.classifyCalls.length, 1);
  assert.equal(w.listing('j1').status, 'active');
});

function idsWithSample(want, count) {
  const out = [];
  for (let n = 1; out.length < count && n < 5000; n++) if (shouldAudit(idOf(`j${n}`)) === want) out.push(n);
  return out;
}

test('audit sampling: a new auto-published listing is pending when sampled, null otherwise; existing marks stay', async () => {
  const [hit] = idsWithSample(true, 1);
  const [miss] = idsWithSample(false, 1);
  const w = world({ feed: [job(hit), job(miss)] });
  await w.run();
  assert.equal(w.listing(`j${hit}`).audit, 'pending');
  assert.equal(w.listing(`j${miss}`).audit, null);
  await w.db.collection('externalProjects').doc(idOf(`j${hit}`)).set({ audit: 'ok' }, { merge: true });
  advance(w);
  w.feed = [job(hit, { title: 'SECRET-TITLE changed' }), job(miss)];
  await w.run();
  assert.equal(w.listing(`j${hit}`).audit, 'ok');
});

test('audit sampling: nothing is sampled when the source does not auto-publish', async () => {
  const [hit] = idsWithSample(true, 1);
  const w = world({ feed: [job(hit)], source: { trust: { reviewed: 0, autoPublish: false } } });
  await w.run();
  assert.equal(w.listing(`j${hit}`).audit, null);
});

// ---- per-source pull cadence --------------------------------------------------------------------------------------

test('cadence: a complete pull at 1440 is next due 1435 minutes after the run start; the default is unchanged', async () => {
  const daily = world({ feed: jobs(2), source: { pollEveryMinutes: 1440 } });
  const start = daily.t;
  await daily.run();
  assert.equal(daily.source().nextDueAt, start + 1435 * 60_000);
  const hourly = world({ feed: jobs(2) });
  await hourly.run();
  assert.equal(hourly.source().nextDueAt, hourly.t + HOUR);
  const invalid = world({ feed: jobs(2), source: { pollEveryMinutes: 5 } });
  await invalid.run();
  assert.equal(invalid.source().nextDueAt, invalid.t + HOUR, 'a stored value below the floor is ignored');
});

test('cadence: failure backoff at 1440 stays floor based (2 h, then 4 h)', async () => {
  const w = world({ feed: jobs(1), source: { pollEveryMinutes: 1440 } });
  w.fetchError = new Error('boom');
  const waits = [];
  for (let i = 0; i < 2; i += 1) {
    const before = w.t;
    await w.run();
    waits.push(w.source().nextDueAt - before);
    w.t = w.source().nextDueAt;
  }
  assert.deepEqual(waits, [2 * HOUR, 4 * HOUR]);
});

test('cadence: a suspicious shrink retries at the floor, not at the daily cadence', async () => {
  const w = world({ feed: jobs(10), source: { pollEveryMinutes: 1440 } });
  await w.run();
  w.t = w.source().nextDueAt;
  w.feed = jobs(2);
  const start = w.t;
  await w.run();
  assert.equal(w.logged('external_source_shrink').length, 1);
  assert.equal(w.source().nextDueAt, start + HOUR);
});

test('cadence: unfinished work (deferred or unclassified with attempts left) is due again at the floor; an exhausted one is not', async () => {
  const deferred = world({ feed: jobs(75), source: { pollEveryMinutes: 1440 } });
  const start = deferred.t;
  const summary = await deferred.run();
  assert.equal(summary.deferred, 15);
  assert.equal(deferred.source().nextDueAt, start + HOUR);

  const failing = world({ feed: jobs(1), source: { pollEveryMinutes: 1440 } });
  const anchor = failing.t;
  failing.failWith = 'unavailable';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const at = failing.t;
    const s = await failing.run();
    assert.equal(s.unclassified, 1);
    assert.equal(failing.source().nextDueAt, at + HOUR, `attempt ${attempt} retries at the floor`);
    failing.t = failing.source().nextDueAt;
  }
  const last = await failing.run();
  assert.deepEqual(failing.listing('j1').hold.reasons, ['classification-failed']);
  assert.equal(last.unclassified, 0);
  assert.equal(failing.source().nextDueAt, anchor + 1435 * 60_000, 'exhausted attempts no longer count as unfinished; the retry schedules from the anchor');
});

test('cadence: a week of 10-minute ticks with a few seconds of jitter runs once a day at the same time of day', async () => {
  const w = world({ feed: jobs(2), source: { pollEveryMinutes: 1440, nextDueAt: NOW } });
  const starts = [];
  const end = NOW + 7 * DAY;
  for (let tick = NOW; tick < end; tick += 10 * 60_000) {
    w.t = tick + (tick / 600_000 % 7) * 1000 + 3000; // 3 to 9 seconds late
    const summary = await w.run();
    if (summary.status === 'ran') starts.push(w.t);
  }
  assert.equal(starts.length, 7);
  const timeOfDay = starts.map((t) => (t - NOW) % DAY);
  assert.ok(Math.max(...timeOfDay) - Math.min(...timeOfDay) < 10 * 60_000, JSON.stringify(timeOfDay));
  assert.ok(timeOfDay.every((x) => x < 60_000), 'no drift to a later tick');
});

test('cadence: an item that failed to process (a Firestore error) is retried at the floor, not a day later', async () => {
  const w = world({ feed: jobs(2), source: { pollEveryMinutes: 1440 } });
  const collection = w.db.collection.bind(w.db);
  let failLookups = true;
  w.db.collection = (name) => {
    const ref = collection(name);
    if (name !== 'externalProjects' || !failLookups) return ref;
    return new Proxy(ref, { get: (target, prop) => (prop === 'where' ? (field, ...rest) => { if (field === 'fingerprint') throw new Error('firestore unavailable'); return target.where(field, ...rest); } : typeof target[prop] === 'function' ? target[prop].bind(target) : target[prop]) });
  };
  const start = w.t;
  const summary = await w.run();
  assert.equal(summary.itemFailures, 2);
  assert.equal(w.source().nextDueAt, start + HOUR);
  failLookups = false;
  w.t = w.source().nextDueAt;
  const again = await w.run();
  assert.equal(again.itemFailures, 0);
  assert.equal(w.source().nextDueAt, start + 1435 * 60_000, 'the clean retry schedules from the first run start (the anchor)');
});

test('cadence anchor: a daily run with a failure, then a clean retry, is next due at the first start + 1435 minutes', async () => {
  const w = world({ feed: jobs(2), source: { pollEveryMinutes: 1440, nextDueAt: NOW } });
  w.failWith = 'truncated';
  const first = w.t;
  await w.run();
  assert.equal(w.source().cadenceAnchorAt, first);
  assert.equal(w.source().nextDueAt, first + HOUR);
  const failed = w.logged('external_classify_failed');
  assert.equal(failed.length, 1);
  assert.deepEqual(failed[0].reasons, { truncated: 2 });
  assert.equal(failed[0].failed, 2);

  w.failWith = null;
  w.t = w.source().nextDueAt;
  const retry = await w.run();
  assert.equal(retry.unclassified, 0);
  assert.equal(w.source().cadenceAnchorAt, first, 'the retry keeps the anchor');
  assert.equal(w.source().nextDueAt, first + 1435 * 60_000);

  // the next day's run starts there (a few seconds late) and becomes the new anchor
  w.t = w.source().nextDueAt + 4000;
  await w.run();
  assert.equal(w.source().cadenceAnchorAt, w.t);
  assert.equal(w.source().nextDueAt, w.t + 1435 * 60_000);
});

test('cadence anchor: a clean retry close to the anchored time still waits the licence floor', async () => {
  // 90-minute cadence, 60-minute floor: the anchored time (first + 85 min) is only 25 minutes after the retry.
  const w = world({ feed: jobs(1), source: { pollEveryMinutes: 90, nextDueAt: NOW } });
  w.failWith = 'truncated';
  const first = w.t;
  await w.run();
  assert.equal(w.source().nextDueAt, first + HOUR);
  w.failWith = null;
  w.t = w.source().nextDueAt;
  const retryStart = w.t;
  await w.run();
  assert.equal(w.source().cadenceAnchorAt, first);
  assert.equal(w.source().nextDueAt, retryStart + HOUR, 'never sooner than the floor after the retry');
});

test('cadence anchor: an operator "due now" run keeps the anchor, so the daily pull stays at its time', async () => {
  const anchor = NOW - 3 * HOUR;
  const w = world({ feed: jobs(1), source: { pollEveryMinutes: 1440, cadenceAnchorAt: anchor, nextDueAt: NOW } });
  await w.run();
  assert.equal(w.source().cadenceAnchorAt, anchor);
  assert.equal(w.source().nextDueAt, anchor + 1435 * 60_000);
});

test('cadence anchor: two failing retries in a row still schedule from the first start; a clean daily run is unchanged', async () => {
  const w = world({ feed: jobs(1), source: { pollEveryMinutes: 1440 } });
  const first = w.t;
  w.failWith = 'error';
  await w.run();
  w.t = w.source().nextDueAt;
  await w.run();
  assert.equal(w.source().nextDueAt, w.t + HOUR, 'a failing retry is still floor based');
  assert.equal(w.source().cadenceAnchorAt, first);
  w.failWith = null;
  w.t = w.source().nextDueAt;
  await w.run();
  assert.equal(w.source().nextDueAt, first + 1435 * 60_000);

  const clean = world({ feed: jobs(2), source: { pollEveryMinutes: 1440 } });
  const start = clean.t;
  await clean.run();
  assert.equal(clean.source().cadenceAnchorAt, start);
  assert.equal(clean.source().nextDueAt, start + 1435 * 60_000);
});

test('cadence anchor: a retry that runs after the anchor cadence has passed (long backoff) re-anchors at its own start; failure backoff is unchanged', async () => {
  const w = world({ feed: jobs(1), source: { pollEveryMinutes: 1440, cadenceAnchorAt: NOW - 2 * DAY, nextDueAt: NOW - HOUR } });
  const start = w.t;
  await w.run();
  assert.equal(w.source().cadenceAnchorAt, start);
  assert.equal(w.source().nextDueAt, start + 1435 * 60_000);

  const failing = world({ feed: jobs(1), source: { pollEveryMinutes: 1440 } });
  failing.fetchError = new Error('boom');
  const first = failing.t;
  const waits = [];
  for (let i = 0; i < 2; i += 1) {
    const before = failing.t;
    await failing.run();
    waits.push(failing.source().nextDueAt - before);
    failing.t = failing.source().nextDueAt;
  }
  assert.deepEqual(waits, [2 * HOUR, 4 * HOUR]);
  assert.equal(failing.source().cadenceAnchorAt, first, 'backoff runs keep the anchor');
});

test('classify failures are counted per reason in the external_classify_failed line', async () => {
  const w = world({ feed: jobs(3) });
  const reasons = ['truncated', 'error', 'truncated'];
  const deps = w.deps();
  deps.classify = async () => ({ ok: false, reason: reasons.shift() });
  await runSource(adapter, deps);
  const [line] = w.logged('external_classify_failed');
  assert.deepEqual(line.reasons, { truncated: 2, error: 1 });
  assert.equal(line.failed, 3);
  assert.equal(line.calls, 3);
});

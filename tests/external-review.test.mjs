// External review tool: library against the fake Firestore, CLI only for inputs that exit 2 before any Firestore access.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { DAY, NOW, storedListing, storedSource } from './helpers/external-fixtures.mjs';
import { EXTERNAL_CLASSIFY_PROMPT_VERSION } from '../src/lib/external/classify.ts';
import { approve, auditListings, listForReview, listReportsForReview, reject, remove, resolveReport, restore, REVIEW_APPROVABLE, setSource, shouldAudit, stats } from '../src/lib/external/review.ts';
import { listingDocId } from '../src/lib/external/store.ts';

const SRC = 'drushimavodot';
const slugOf = (externalId) => `ext:${SRC}:${externalId}`;
const idOf = (externalId) => listingDocId(SRC, externalId);
const classification = (overrides = {}) => ({ promptVersion: 'v', model: 'm', kind: 'freelance', market: 'israel', workMode: 'remote', recipientNamed: true, category: 'design', language: 'he', flags: [], confidence: 0.9, decidedAt: NOW, ...overrides });
const held = (externalId, reasons, overrides = {}) => storedListing({ externalId, status: 'held', hold: { reasons, at: NOW }, classification: classification(), ...overrides });
const ctx = { actor: 'tester', now: NOW, commit: true };

function setup({ listings = {}, source = storedSource(), extra = {} } = {}) {
  return createFakeFirestore({
    externalProjects: Object.fromEntries(Object.entries(listings).map(([externalId, listing]) => [idOf(externalId), listing])),
    ...(source ? { externalSources: { [SRC]: source } } : {}),
    ...extra,
  });
}
const audits = (db) => Object.values(db.docs('securityAuditEvents'));

test('approve publishes allowed holds, stamps reviewed, counts toward trust and writes an audit record', async () => {
  assert.deepEqual([...REVIEW_APPROVABLE], ['review-required', 'low-confidence', 'flagged', 'unnamed-employer']);
  const db = setup({ listings: { a: held('a', ['review-required']), b: held('b', ['low-confidence', 'flagged']) } });
  const results = await approve(db, [slugOf('a'), slugOf('b')], ctx);
  assert.deepEqual(results.map((r) => r.ok), [true, true]);
  const a = db.docs('externalProjects')[idOf('a')];
  assert.equal(a.status, 'active');
  assert.equal(a.hold, null);
  assert.deepEqual(a.reviewed, { by: 'script:tester', at: NOW });
  assert.equal(a.classification.confidence, 0.9, 'classification is not re-decided');
  assert.equal(db.docs('externalSources')[SRC].trust.reviewed, 2);
  assert.equal(db.docs('externalSources')[SRC].trust.autoPublish, false);
  const records = audits(db);
  assert.equal(records.length, 2);
  assert.equal(records[0].actorUid, 'script:tester');
  assert.equal(records[0].action, 'external.approve');
});

test('approve refuses every non-approvable hold reason and a mix that contains one', async () => {
  const reasons = ['unclassified', 'classification-failed', 'kind-mismatch', 'out-of-scope', 'market-not-israel', 'anonymous-recipient', 'prefilter:expired'];
  const listings = Object.fromEntries(reasons.map((reason) => [reason, held(reason, [reason])]));
  listings.mixed = held('mixed', ['review-required', 'anonymous-recipient']);
  const db = setup({ listings });
  const results = await approve(db, [...reasons, 'mixed'].map(slugOf), ctx);
  for (const result of results) { assert.equal(result.ok, false, result.slug); assert.equal(result.code, 'NOT_APPROVABLE'); }
  assert.match(results.at(-1).detail, /anonymous-recipient/);
  assert.ok(Object.values(db.docs('externalProjects')).every((l) => l.status === 'held'));
  assert.equal(audits(db).length, 0);
  assert.equal(db.docs('externalSources')[SRC].trust.reviewed, 0);
});

test('approve refusals: paused or disabled source, suppression, rules, missing, malformed, not held', async () => {
  const listings = { a: held('a', ['flagged']), bad: held('bad', ['flagged'], { classification: classification({ recipientNamed: false }) }), flagged: held('flagged', ['flagged'], { classification: classification({ flags: ['spam'] }) }), none: held('none', ['flagged'], { classification: null }), live: storedListing({ externalId: 'live' }) };
  const paused = setup({ listings, source: storedSource({ pausedReason: 'reports' }) });
  assert.equal((await approve(paused, [slugOf('a')], ctx))[0].code, 'SOURCE_PAUSED');
  assert.equal(paused.docs('externalProjects')[idOf('a')].status, 'held');
  const disabled = setup({ listings, source: storedSource({ enabled: false }) });
  assert.equal((await approve(disabled, [slugOf('a')], ctx))[0].code, 'SOURCE_DISABLED');
  assert.equal((await approve(setup({ listings, source: null }), [slugOf('a')], ctx))[0].code, 'SOURCE_MISSING');

  const db = setup({ listings, extra: { externalSuppressions: { [idOf('a')]: { sourceId: SRC, reason: 'rejected', at: NOW, by: 'x' } } } });
  const codes = (await approve(db, [slugOf('a'), slugOf('bad'), slugOf('flagged'), slugOf('none'), slugOf('live'), slugOf('missing'), 'nonsense'], ctx)).map((r) => r.code);
  assert.deepEqual(codes, ['SUPPRESSED', 'RULES_FAIL', 'RULES_FAIL', 'NO_CLASSIFICATION', 'NOT_HELD', 'NOT_FOUND', 'INVALID_SLUG']);
  const expired = setup({ listings: { old: held('old', ['flagged'], { expiresAt: NOW - 1 }) } });
  assert.equal((await approve(expired, [slugOf('old')], ctx))[0].code, 'EXPIRED');
});

test('reject writes the rejected suppression, deletes the listing and counts toward trust', async () => {
  const db = setup({ listings: { a: held('a', ['review-required']), b: storedListing({ externalId: 'b' }) } });
  const results = await reject(db, [slugOf('a'), slugOf('b'), slugOf('zz')], ctx);
  assert.deepEqual(results.map((r) => r.ok), [true, true, false]);
  assert.equal(db.docs('externalProjects')[idOf('a')], undefined);
  assert.deepEqual(db.docs('externalSuppressions')[idOf('a')], { sourceId: SRC, reason: 'rejected', at: NOW, by: 'script:tester' });
  assert.equal(db.docs('externalSources')[SRC].trust.reviewed, 2);
  assert.equal(audits(db).filter((r) => r.action === 'external.reject').length, 2);
  assert.equal((await reject(db, [slugOf('a')], ctx))[0].code, 'NOT_FOUND');
});

test('restore removes the suppression and creates nothing', async () => {
  const db = setup({ extra: { externalSuppressions: { [idOf('a')]: { sourceId: SRC, reason: 'rejected', at: NOW, by: 'x' } } } });
  const result = await restore(db, slugOf('a'), ctx);
  assert.equal(result.ok, true);
  assert.deepEqual(db.docs('externalSuppressions'), {});
  assert.deepEqual(db.docs('externalProjects'), {}, 'the listing comes back on the next run, not here');
  assert.equal((await restore(db, slugOf('a'), ctx)).code, 'NOT_SUPPRESSED');
});

test('remove blanks the text, keeps ids and hashes, writes the takedown suppression', async () => {
  const db = setup({ listings: { a: storedListing({ externalId: 'a', pay: { min: 1, currency: 'ILS', period: 'month' } }) } });
  assert.equal((await remove(db, slugOf('a'), { ...ctx, reason: 'ab' })).code, 'REASON_REQUIRED');
  const result = await remove(db, slugOf('a'), { ...ctx, reason: 'owner asked' });
  assert.equal(result.ok, true);
  const listing = db.docs('externalProjects')[idOf('a')];
  assert.equal(listing.status, 'removed');
  for (const field of ['title', 'organisation', 'location', 'excerpt', 'sourceUrl']) assert.equal(listing[field], '');
  assert.equal(listing.pay, undefined);
  assert.equal(listing.contentHash, 'hash-1');
  assert.equal(listing.externalId, 'a');
  assert.equal(listing.endedReason, 'takedown');
  assert.equal(db.docs('externalSuppressions')[idOf('a')].reason, 'takedown');
  assert.equal(audits(db)[0].reason, 'owner asked');
  assert.equal((await remove(db, slugOf('a'), { ...ctx, reason: 'again please' })).code, 'ALREADY_REMOVED');
  // Restoring a takedown also clears the removed shell so the next run starts clean.
  await restore(db, slugOf('a'), ctx);
  assert.equal(db.docs('externalProjects')[idOf('a')], undefined);
});

test('reports: list open ones and resolve with remove or dismiss', async () => {
  const report = (slug, status = 'open', createdAt = NOW) => ({ slug, sourceId: SRC, kind: 'removal', message: 'please remove this', status, createdAt });
  const db = setup({ listings: { a: storedListing({ externalId: 'a' }) }, extra: { externalReports: { r1: report(slugOf('a')), r2: report(slugOf('gone')), r3: report(slugOf('a')), r4: report(slugOf('a'), 'done') } } });
  assert.equal((await listReportsForReview(db)).length, 3);
  assert.deepEqual(await resolveReport(db, 'r1', { ...ctx, action: 'remove' }), { id: 'r1', ok: true, applied: true, action: 'remove' });
  assert.equal(db.docs('externalProjects')[idOf('a')].status, 'removed');
  assert.equal(db.docs('externalReports').r1.status, 'done');
  assert.equal(db.docs('externalReports').r1.handledBy, 'script:tester');
  // A report on a listing that is already gone still writes the suppression.
  assert.equal((await resolveReport(db, 'r2', { ...ctx, action: 'remove' })).ok, true);
  assert.equal(db.docs('externalSuppressions')[idOf('gone')].reason, 'takedown');
  // Dismiss leaves the listing alone.
  const db2 = setup({ listings: { a: storedListing({ externalId: 'a' }) }, extra: { externalReports: { r3: report(slugOf('a')) } } });
  await resolveReport(db2, 'r3', { ...ctx, action: 'dismiss' });
  assert.equal(db2.docs('externalProjects')[idOf('a')].status, 'active');
  assert.equal(db2.docs('externalReports').r3.status, 'dismissed');
  assert.equal((await resolveReport(db2, 'r3', { ...ctx, action: 'dismiss' })).code, 'NOT_OPEN');
  assert.equal((await resolveReport(db2, 'nope', { ...ctx, action: 'dismiss' })).code, 'NOT_FOUND');
});

test('auto-publish: refused below 25 reviewed, with no eval, with a stale prompt version and below thresholds; accepted otherwise', async () => {
  const good = { promptVersion: EXTERNAL_CLASSIFY_PROMPT_VERSION, at: NOW, precision: 0.97, marketAccuracy: 0.96, unsafePublished: 0 };
  const attempt = async (trust, evalRecord) => {
    const db = setup({ source: storedSource({ trust: { reviewed: trust, autoPublish: false }, ...(evalRecord ? { eval: evalRecord } : {}) }) });
    return { db, result: await setSource(db, SRC, { kind: 'autoPublish', on: true }, ctx) };
  };
  assert.equal((await attempt(24, good)).result.code, 'NOT_ENOUGH_REVIEWED');
  assert.equal((await attempt(25, null)).result.code, 'NO_EVAL');
  assert.equal((await attempt(25, { ...good, promptVersion: 'external-classify-v0' })).result.code, 'STALE_EVAL');
  assert.equal((await attempt(25, { ...good, precision: 0.9 })).result.code, 'EVAL_BELOW_THRESHOLDS');
  assert.equal((await attempt(25, { ...good, marketAccuracy: 0.9 })).result.code, 'EVAL_BELOW_THRESHOLDS');
  assert.equal((await attempt(25, { ...good, unsafePublished: 1 })).result.code, 'EVAL_BELOW_THRESHOLDS');
  const refused = await attempt(24, good);
  assert.equal(refused.db.docs('externalSources')[SRC].trust.autoPublish, false);
  assert.equal(audits(refused.db).length, 0);

  const ok = await attempt(25, good);
  assert.equal(ok.result.ok, true);
  assert.equal(ok.db.docs('externalSources')[SRC].trust.autoPublish, true);
  assert.equal(ok.db.docs('externalSources')[SRC].trust.reviewed, 25);
  // Off is always allowed.
  assert.equal((await setSource(ok.db, SRC, { kind: 'autoPublish', on: false }, ctx)).ok, true);
  assert.equal(ok.db.docs('externalSources')[SRC].trust.autoPublish, false);
});

test('source enable creates the document, disable, pause and resume change it', async () => {
  const db = setup({ source: null });
  assert.equal((await setSource(db, SRC, { kind: 'disable' }, ctx)).code, 'NOT_FOUND');
  assert.equal((await setSource(db, 'unknown', { kind: 'enable' }, ctx)).code, 'UNKNOWN_SOURCE');
  await setSource(db, SRC, { kind: 'enable' }, ctx);
  assert.deepEqual(db.docs('externalSources')[SRC].trust, { reviewed: 0, autoPublish: false });
  assert.equal(db.docs('externalSources')[SRC].enabled, true);
  assert.equal((await setSource(db, SRC, { kind: 'pause', reason: 'because' }, ctx)).code, 'INVALID_REASON');
  await setSource(db, SRC, { kind: 'pause', reason: 'manual' }, ctx);
  assert.equal(db.docs('externalSources')[SRC].pausedReason, 'manual');
  await setSource(db, SRC, { kind: 'resume' }, ctx);
  assert.equal('pausedReason' in db.docs('externalSources')[SRC], false);
  await setSource(db, SRC, { kind: 'disable' }, ctx);
  assert.equal(db.docs('externalSources')[SRC].enabled, false);
  // Enabling an existing source keeps its trust counters.
  await setSource(db, SRC, { kind: 'enable' }, ctx);
  assert.equal(db.docs('externalSources')[SRC].trust.reviewed, 0);
});

test('dry run is the default: nothing is written, not even the audit record', async () => {
  const db = setup({ listings: { a: held('a', ['review-required']), b: held('b', ['flagged']), c: storedListing({ externalId: 'c' }), d: storedListing({ externalId: 'd' }) }, extra: { externalSuppressions: { [idOf('s')]: { sourceId: SRC, reason: 'rejected', at: NOW, by: 'x' } }, externalReports: { r: { slug: slugOf('d'), sourceId: SRC, kind: 'removal', message: 'm', status: 'open', createdAt: NOW } } } });
  const dry = { actor: 'tester', now: NOW };
  const results = [
    ...(await approve(db, [slugOf('a')], dry)), ...(await reject(db, [slugOf('b')], dry)), await restore(db, slugOf('s'), dry),
    await remove(db, slugOf('c'), { ...dry, reason: 'takedown test' }), await resolveReport(db, 'r', { ...dry, action: 'remove' }),
    await setSource(db, SRC, { kind: 'pause', reason: 'manual' }, dry),
  ];
  for (const result of results) { assert.equal(result.ok, true); assert.equal(result.applied, false); }
  assert.deepEqual(db.writes, []);
});

test('list filters by status, reason and audit; stats counts only', async () => {
  const db = setup({ listings: {
    a: held('a', ['review-required'], { title: 'SECRET TITLE A', postedAt: NOW - 2 * DAY }), b: held('b', ['flagged', 'low-confidence'], { title: 'SECRET TITLE B' }),
    c: storedListing({ externalId: 'c', audit: 'pending' }), d: storedListing({ externalId: 'd' }), e: storedListing({ externalId: 'e', status: 'expired' }),
  }, extra: { externalSuppressions: { x: { sourceId: SRC, reason: 'rejected', at: NOW, by: 'y' } }, externalReports: { r: { slug: slugOf('a'), sourceId: SRC, kind: 'removal', message: 'MESSAGE TEXT', status: 'open', createdAt: NOW } } } });
  const heldItems = await listForReview(db, { sourceId: SRC });
  assert.deepEqual(heldItems.map((i) => i.slug), [slugOf('b'), slugOf('a')], 'default held, newest first');
  assert.equal(heldItems[0].link, 'https://example.test/job/1');
  assert.deepEqual(heldItems[0].holdReasons, ['flagged', 'low-confidence']);
  assert.deepEqual((await listForReview(db, { sourceId: SRC, reason: 'flagged' })).map((i) => i.slug), [slugOf('b')]);
  assert.equal((await listForReview(db, { sourceId: SRC, status: 'active' })).length, 2);
  assert.deepEqual((await listForReview(db, { sourceId: SRC, status: 'active', audit: true })).map((i) => i.slug), [slugOf('c')]);

  const counts = await stats(db, SRC);
  assert.deepEqual(counts.byStatus, { held: 2, active: 2, expired: 1 });
  assert.deepEqual(counts.holdReasons, { 'review-required': 1, flagged: 1, 'low-confidence': 1 });
  assert.equal(counts.pendingAudit, 1);
  assert.deepEqual(counts.suppressions, { rejected: 1 });
  assert.equal(counts.openReports, 1);
  const text = JSON.stringify(counts);
  assert.ok(!text.includes('SECRET') && !text.includes('MESSAGE TEXT') && !text.includes('example.test'));
});

test('the 5% audit selection is deterministic and about one in twenty', () => {
  const ids = Array.from({ length: 4000 }, (_, i) => listingDocId(SRC, `id-${i}`));
  const first = ids.filter(shouldAudit);
  assert.deepEqual(ids.filter(shouldAudit), first);
  assert.ok(first.length > 4000 * 0.035 && first.length < 4000 * 0.065, `selected ${first.length}`);
  for (const id of first) assert.equal(Number.parseInt(id.split('__')[1].slice(0, 8), 16) % 20, 0);
  assert.equal(shouldAudit(first[0]), shouldAudit(first[0].split('__')[1]));
  assert.equal(shouldAudit('not-a-hash'), false);
});

test('audit ok marks the sample listing and pendingAudit drops; one audit record', async () => {
  const db = setup({ listings: { a: storedListing({ externalId: 'a', audit: 'pending' }), b: storedListing({ externalId: 'b', audit: 'pending' }) }, source: storedSource({ trust: { reviewed: 30, autoPublish: true } }) });
  assert.equal((await stats(db, SRC)).pendingAudit, 2);
  const [result] = await auditListings(db, [slugOf('a')], { ...ctx, result: 'ok' });
  assert.equal(result.ok, true);
  assert.equal(db.docs('externalProjects')[idOf('a')].audit, 'ok');
  assert.equal(db.docs('externalProjects')[idOf('a')].status, 'active');
  assert.equal(db.docs('externalSources')[SRC].trust.autoPublish, true, 'a good answer changes nothing else');
  assert.equal((await stats(db, SRC)).pendingAudit, 1);
  assert.deepEqual(audits(db).map((r) => [r.action, r.result]), [['external.audit', 'ok']]);
  const again = await auditListings(db, [slugOf('a')], { ...ctx, result: 'ok' });
  assert.equal(again[0].ok, false);
  assert.equal(again[0].code, 'NOT_PENDING');
});

test('audit bad removes the listing, suppresses it and turns auto-publish off in one transaction', async () => {
  const db = setup({ listings: { a: storedListing({ externalId: 'a', audit: 'pending', pay: { min: 1, currency: 'ILS', period: 'month' } }) }, source: storedSource({ trust: { reviewed: 30, autoPublish: true } }) });
  const [result] = await auditListings(db, [slugOf('a')], { ...ctx, result: 'bad' });
  assert.equal(result.ok, true);
  const listing = db.docs('externalProjects')[idOf('a')];
  assert.equal(listing.status, 'removed');
  assert.equal(listing.audit, 'bad');
  assert.equal(listing.title, '');
  assert.equal(listing.pay, undefined);
  assert.equal(db.docs('externalSuppressions')[idOf('a')].reason, 'takedown');
  assert.deepEqual(db.docs('externalSources')[SRC].trust, { reviewed: 30, autoPublish: false });
  const [record] = audits(db);
  assert.equal(record.action, 'external.audit');
  assert.equal(record.result, 'bad');
});

test('audit dry run writes nothing; missing, malformed and unmarked refuse', async () => {
  const db = setup({ listings: { a: storedListing({ externalId: 'a', audit: 'pending' }), plain: storedListing({ externalId: 'plain' }) }, source: storedSource({ trust: { reviewed: 30, autoPublish: true } }) });
  const before = JSON.stringify([db.docs('externalProjects'), db.docs('externalSources')]);
  const [dry] = await auditListings(db, [slugOf('a')], { ...ctx, commit: false, result: 'bad' });
  assert.equal(dry.ok, true);
  assert.equal(dry.applied, false);
  assert.equal(JSON.stringify([db.docs('externalProjects'), db.docs('externalSources')]), before);
  assert.equal(audits(db).length, 0);
  const refused = await auditListings(db, [slugOf('missing'), 'nope', slugOf('plain')], { ...ctx, result: 'ok' });
  assert.deepEqual(refused.map((r) => r.code), ['NOT_FOUND', 'INVALID_SLUG', 'NOT_PENDING']);
});

test('source --reset-baseline clears lastCompleteCount only, with an audit record, and is a dry run by default', async () => {
  const db = setup({ source: storedSource({ lastCompleteCount: 100, failures: 0 }) });
  const dry = await setSource(db, SRC, { kind: 'reset-baseline' }, { ...ctx, commit: false });
  assert.equal(dry.ok, true);
  assert.equal(db.docs('externalSources')[SRC].lastCompleteCount, 100);
  const done = await setSource(db, SRC, { kind: 'reset-baseline' }, ctx);
  assert.equal(done.ok, true);
  const source = db.docs('externalSources')[SRC];
  assert.equal(source.lastCompleteCount, undefined);
  assert.equal(source.enabled, true);
  assert.equal(audits(db)[0].action, 'external.source.reset-baseline');
  assert.equal((await setSource(db, 'unknown-source', { kind: 'reset-baseline' }, ctx)).ok, false);
});

function runCli(args) {
  return spawnSync(process.execPath, ['--experimental-transform-types', 'scripts/external/review.ts', ...args], { encoding: 'utf8', env: { ...process.env, GOOGLE_CLOUD_PROJECT: '' } });
}

test('CLI exits 2 with a usage line before any Firestore access', () => {
  const cases = [
    ['list'], // no --project
    ['bogus', '--project', 'p'],
    [],
    ['approve', '--project', 'p'], // no slug
    ['approve', 'ext:drushimavodot:a', '--project', 'p', '--commit'], // no --actor
    ['source', 'drushimavodot', '--auto-publish', 'maybe', '--project', 'p'],
    ['source', 'drushimavodot', '--project', 'p'], // no operation
    ['list', '--project', 'p', '--out', 'file.txt'],
    ['list', '--project', 'p', '--status', 'expired'],
    ['source', 'drushimavodot', '--cadence', 'daily', '--project', 'p'],
    ['source', 'drushimavodot', '--cadence', '90.5', '--project', 'p'],
    ['source', 'drushimavodot', '--cadence', '1440', '--disable', '--project', 'p'], // two operations
  ];
  for (const args of cases) {
    const run = runCli(args);
    assert.equal(run.status, 2, `${args.join(' ')} -> ${run.status}: ${run.stderr}`);
    assert.match(run.stderr, /usage:|--project/);
  }
});

// ---- --cadence ----------------------------------------------------------------------------------------------------

const MIN = 60_000;
const cadenceSource = (extra = {}) => storedSource({ lastCompletePullAt: NOW - 10 * MIN, nextDueAt: NOW + 50 * MIN, ...extra });
const sourceDoc = (db) => db.docs('externalSources')[SRC];

test('cadence: out of range or unknown input is refused and writes nothing', async () => {
  const db = setup({ source: cadenceSource() });
  for (const minutes of [59, 0, -5, 1441, 90.5, Number.NaN]) {
    assert.equal((await setSource(db, SRC, { kind: 'cadence', minutes }, ctx)).code, 'CADENCE_OUT_OF_RANGE', String(minutes));
  }
  assert.equal((await setSource(db, 'unknown', { kind: 'cadence', minutes: 1440 }, ctx)).code, 'NOT_FOUND');
  assert.equal(sourceDoc(db).pollEveryMinutes, undefined);
  assert.equal(audits(db).length, 0);
});

test('cadence: a dry run writes nothing, a commit writes the field and an audit record', async () => {
  const db = setup({ source: cadenceSource() });
  const dry = await setSource(db, SRC, { kind: 'cadence', minutes: 1440 }, { ...ctx, commit: false });
  assert.equal(dry.ok, true);
  assert.equal(dry.applied, false);
  assert.equal(sourceDoc(db).pollEveryMinutes, undefined);
  assert.equal(audits(db).length, 0);
  const done = await setSource(db, SRC, { kind: 'cadence', minutes: 1440 }, ctx);
  assert.equal(done.applied, true);
  assert.equal(sourceDoc(db).pollEveryMinutes, 1440);
  assert.equal(audits(db).length, 1);
  assert.equal(audits(db)[0].action, 'external.source.cadence');
  assert.equal(audits(db)[0].actorUid, 'script:tester');
});

test('cadence: a slower cadence never pulls early; a faster one applies at once; default clears the field', async () => {
  const db = setup({ source: cadenceSource() });
  await setSource(db, SRC, { kind: 'cadence', minutes: 1440 }, ctx);
  assert.equal(sourceDoc(db).nextDueAt, NOW + 50 * MIN, 'min(current, last pull + 1435 min) keeps the earlier time');

  const fast = setup({ source: cadenceSource({ pollEveryMinutes: 1440, nextDueAt: NOW - 10 * MIN + 1435 * MIN }) });
  await setSource(fast, SRC, { kind: 'cadence', minutes: 120 }, ctx);
  assert.equal(sourceDoc(fast).pollEveryMinutes, 120);
  assert.equal(sourceDoc(fast).nextDueAt, NOW - 10 * MIN + 115 * MIN, 'last pull + (120 - 5) minutes');

  await setSource(fast, SRC, { kind: 'cadence', minutes: 'default' }, ctx);
  assert.equal('pollEveryMinutes' in sourceDoc(fast), false);
  assert.equal(sourceDoc(fast).nextDueAt, NOW - 10 * MIN + 60 * MIN, 'back at the floor');
  assert.equal(sourceDoc(fast).enabled, true, 'the rest of the document is kept');
});

test('cadence: stats print the effective cadence and when the cards stop being shown', async () => {
  const db = setup({ source: cadenceSource({ pollEveryMinutes: 1440 }) });
  const daily = await stats(db, SRC);
  assert.equal(daily.pollEveryMinutes, 1440);
  assert.equal(daily.visibleUntil, NOW - 10 * MIN + 1560 * MIN);
  const plain = await stats(setup({ source: cadenceSource() }), SRC);
  assert.equal(plain.pollEveryMinutes, 60);
  assert.equal(plain.visibleUntil, NOW - 10 * MIN + 180 * MIN);
});

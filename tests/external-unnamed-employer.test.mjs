// Listings that name no employer (brief 14-12-26): a per-source setting, one helper for the allow rule, prefilter step 3,
// decision row 7 and 9, the fingerprint of an empty organisation, the review tool and a whole run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { NOW, DAY, storedListing, storedSource } from './helpers/external-fixtures.mjs';
import { decide, HOLD_REASONS, REVIEW_APPROVABLE, unnamedEmployerAllowed } from '../src/lib/external/decide.ts';
import { fingerprint } from '../src/lib/external/dedupe.ts';
import { normaliseListing } from '../src/lib/external/normalise.ts';
import { createSeenSet, prefilter } from '../src/lib/external/prefilter.ts';
import { approve, listForReview, setSource, stats } from '../src/lib/external/review.ts';
import { runSource } from '../src/lib/external/run.ts';
import { HOSTS, adapter } from '../src/lib/external/sources/drushimavodot.ts';
import { listingDocId } from '../src/lib/external/store.ts';

const SRC = 'drushimavodot';
const HOST = HOSTS[0];
const URL_OK = `https://${HOST}/job/1`;
const good = { kind: 'freelance', market: 'israel', category: 'design', recipientNamed: false, flags: [], confidence: 0.95 };

// ---- the helper -----------------------------------------------------------------------------------------------------

test('unnamedEmployerAllowed: the setting is review AND the application is an external link to the source own host', () => {
  const base = { setting: 'review', applyMode: 'external-link', sourceUrl: URL_OK, hosts: HOSTS };
  assert.equal(unnamedEmployerAllowed(base), true);
  assert.equal(unnamedEmployerAllowed({ ...base, setting: 'hold' }), false);
  assert.equal(unnamedEmployerAllowed({ ...base, setting: undefined }), false);
  assert.equal(unnamedEmployerAllowed({ ...base, setting: 'anything' }), false);
  for (const applyMode of ['source-form', 'anonymous-recipient', 'unclear', undefined]) assert.equal(unnamedEmployerAllowed({ ...base, applyMode }), false, String(applyMode));
  assert.equal(unnamedEmployerAllowed({ ...base, sourceUrl: 'https://elsewhere.example/job/1' }), false);
  assert.equal(unnamedEmployerAllowed({ ...base, sourceUrl: `http://${HOST}/job/1` }), false);
  assert.equal(unnamedEmployerAllowed({ ...base, hosts: undefined }), false);
});

// ---- decision table -------------------------------------------------------------------------------------------------

const candidate = { sourceId: SRC, externalId: 'x', organisation: '', applyMode: 'external-link', sourceUrl: URL_OK };
const review = (autoPublish) => ({ paused: false, autoPublish, unnamedEmployer: 'review', hosts: HOSTS });
const input = (over = {}) => ({ candidate, classification: good, suppressed: false, source: review(true), existing: null, classifyAttempts: 0, ...over });
const held = (...reasons) => ({ outcome: 'held', reasons });

test('decide: unnamed and not allowed is held anonymous-recipient (setting absent, hold, or wrong apply mode)', () => {
  assert.deepEqual(decide(input({ source: { paused: false, autoPublish: true } })), held('anonymous-recipient'));
  assert.deepEqual(decide(input({ source: { ...review(true), unnamedEmployer: 'hold' } })), held('anonymous-recipient'));
  assert.deepEqual(decide(input({ candidate: { ...candidate, applyMode: 'source-form' } })), held('anonymous-recipient'));
  assert.deepEqual(decide(input({ candidate: { ...candidate, sourceUrl: 'https://elsewhere.example/1' } })), held('anonymous-recipient'));
  assert.deepEqual(decide(input({ source: { paused: false, autoPublish: true, unnamedEmployer: 'review' } })), held('anonymous-recipient'), 'no hosts, no permission');
});

test('decide: unnamed and allowed is held unnamed-employer with auto-publish off and on', () => {
  assert.deepEqual(decide(input({ source: review(false) })), held('unnamed-employer'));
  assert.deepEqual(decide(input({ source: review(true) })), held('unnamed-employer'));
});

test('decide: an empty organisation counts as unnamed even when the model says the recipient is named', () => {
  assert.deepEqual(decide(input({ classification: { ...good, recipientNamed: true } })), held('unnamed-employer'));
  assert.deepEqual(decide(input({ classification: { ...good, recipientNamed: true }, source: { paused: false, autoPublish: true } })), held('anonymous-recipient'));
});

test('decide: a human mark makes an allowed unnamed listing active, and only while it stays allowed', () => {
  const existing = { reviewed: { by: 'me', at: 1 } };
  assert.deepEqual(decide(input({ existing })), { outcome: 'active' });
  assert.deepEqual(decide(input({ existing, source: review(false) })), { outcome: 'active' });
  assert.deepEqual(decide(input({ existing, source: { ...review(true), unnamedEmployer: 'hold' } })), held('anonymous-recipient'));
});

test('decide: rows 8 and 9 still apply to an allowed unnamed listing; a paused source holds review-required', () => {
  assert.deepEqual(decide(input({ classification: { ...good, flags: ['personal_data'] } })), held('flagged'));
  assert.deepEqual(decide(input({ classification: { ...good, confidence: 0.5 } })), held('low-confidence'));
  assert.deepEqual(decide(input({ classification: { ...good, flags: ['other_concern'], confidence: 0.5 } })), held('flagged', 'low-confidence'));
  assert.deepEqual(decide(input({ classification: { ...good, flags: ['scam'] } })), { outcome: 'reject' });
  assert.deepEqual(decide(input({ classification: { ...good, kind: 'employee' } })), held('kind-mismatch'));
  assert.deepEqual(decide(input({ source: { ...review(true), paused: true } })), held('review-required'));
});

test('decide: a named listing behaves exactly as before, whatever the setting', () => {
  const named = { ...good, recipientNamed: true };
  const namedCandidate = { ...candidate, organisation: 'חברת דוגמה' };
  assert.deepEqual(decide(input({ candidate: namedCandidate, classification: named })), { outcome: 'active' });
  assert.deepEqual(decide(input({ candidate: namedCandidate, classification: named, source: review(false) })), held('review-required'));
  assert.deepEqual(decide(input({ candidate: { sourceId: SRC, externalId: 'x' }, classification: named, source: { paused: false, autoPublish: true } })), { outcome: 'active' });
  assert.ok(HOLD_REASONS.includes('unnamed-employer'));
  assert.ok(REVIEW_APPROVABLE.includes('unnamed-employer'));
  assert.ok(!REVIEW_APPROVABLE.includes('anonymous-recipient'));
});

// ---- prefilter and fingerprint ---------------------------------------------------------------------------------------

const FEED_HOST = 'www.example-feed.test';
const policy = { kindByEmploymentType: { 'פרילנס': 'freelance' }, maxAgeDays: 90, maxLifetimeDays: 30, maxScrubRemovals: 5, marketHint: 'israel', remoteIsWorkMode: true, monthlyPayFloor: 3000 };
const raw = (over = {}) => ({
  externalId: 'job-1', title: 'מנהל/ת סושיאל', organisation: '', location: 'תל אביב', employmentType: 'פרילנס', category: 'שיווק', remote: null,
  salaryMin: null, salaryMax: null, description: 'ניהול עמודי חברה ברשתות החברתיות והפקת תוכן', url: `https://${FEED_HOST}/jobs/1`,
  publishedAt: new Date(NOW - 2 * DAY).toISOString(), updatedAt: null, expiresAt: new Date(NOW + 10 * DAY).toISOString(), ...over,
});
function pre(over = {}, ctx = {}, seen = createSeenSet()) {
  const n = normaliseListing(raw(over), { sourceId: SRC, allowedHosts: [FEED_HOST], fetchedAt: NOW });
  assert.equal(n.ok, true);
  return prefilter(n.listing, policy, { sourceId: SRC, now: NOW, seen, ...ctx });
}

test('prefilter step 3: drops anonymous-recipient with the setting hold or absent, passes with review on the source own host', () => {
  assert.deepEqual(pre(), { outcome: 'drop', reason: 'anonymous-recipient' });
  assert.deepEqual(pre({}, { unnamedEmployer: 'hold', hosts: [FEED_HOST] }), { outcome: 'drop', reason: 'anonymous-recipient' });
  assert.deepEqual(pre({}, { unnamedEmployer: 'review' }), { outcome: 'drop', reason: 'anonymous-recipient' }, 'no hosts, no permission');
  assert.deepEqual(pre({}, { unnamedEmployer: 'review', hosts: ['other.example'] }), { outcome: 'drop', reason: 'anonymous-recipient' });
  const open = pre({}, { unnamedEmployer: 'review', hosts: [FEED_HOST] });
  assert.equal(open.outcome, 'candidate');
  assert.equal(open.candidate.organisation, '');
  assert.equal(open.candidate.applyMode, 'external-link');
});

test('prefilter: the setting does not change the other steps, and a named listing is unaffected', () => {
  const ctx = { unnamedEmployer: 'review', hosts: [FEED_HOST] };
  assert.deepEqual(pre({ employmentType: 'משרה מלאה' }, ctx), { outcome: 'drop', reason: 'not-freelance-type' });
  assert.deepEqual(pre({ title: '' }, ctx), { outcome: 'drop', reason: 'unsafe-text' });
  assert.equal(pre({ organisation: 'חברת בדיקה' }, ctx).candidate.fingerprint, pre({ organisation: 'חברת בדיקה' }).candidate.fingerprint);
});

test('fingerprint: an empty organisation adds the excerpt, so different jobs with one title differ and a repost matches', () => {
  const ctx = { unnamedEmployer: 'review', hosts: [FEED_HOST] };
  const a = pre({}, ctx).candidate.fingerprint;
  const different = pre({ externalId: 'job-2', description: 'עריכת וידאו קצר לרשתות, חבילת עבודה חודשית' }, ctx).candidate.fingerprint;
  const repost = pre({ externalId: 'job-3', description: '  ניהול עמודי חברה ברשתות החברתיות, והפקת תוכן!! ' }, ctx).candidate.fingerprint;
  assert.notEqual(a, different);
  assert.equal(a, repost);
  const seen = createSeenSet();
  assert.equal(pre({}, ctx, seen).outcome, 'candidate');
  assert.equal(pre({ externalId: 'job-2', description: 'עריכת וידאו קצר לרשתות' }, ctx, seen).outcome, 'candidate', 'same title, other text: not a duplicate');
  assert.deepEqual(pre({ externalId: 'job-3' }, ctx, seen), { outcome: 'drop', reason: 'duplicate' });
  assert.notEqual(fingerprint('מנהל/ת סושיאל', '', 'text one'), fingerprint('מנהל/ת סושיאל', '', 'text two'));
  assert.equal(fingerprint('מנהל/ת סושיאל', ''), fingerprint('מנהל/ת סושיאל', '', ''), 'without an excerpt the basis is the old one');
  const long = 'x'.repeat(200);
  assert.equal(fingerprint('t', '', `${long}AAA`), fingerprint('t', '', `${long}BBB`), 'only a fixed-length prefix counts');
});

test('fingerprint: a named listing is byte-identical to the value computed from the code before this change', () => {
  // Pinned from the previous implementation (title|organisation, sha256, first 32 hex chars).
  assert.equal(fingerprint('מנהל/ת סושיאל', 'חברת דוגמה בע"מ'), 'e606c432844ca8c892e2081ca84ab036');
  assert.equal(fingerprint('Social Media Manager', 'Acme Ltd.'), 'f9c189353f750659bdc014009059db05');
  assert.equal(fingerprint('Social Media Manager', 'Acme Ltd.', 'an excerpt that must not matter'), 'f9c189353f750659bdc014009059db05');
});

// ---- review tool ----------------------------------------------------------------------------------------------------

const slugOf = (externalId) => `ext:${SRC}:${externalId}`;
const idOf = (externalId) => listingDocId(SRC, externalId);
const classification = (over = {}) => ({ promptVersion: 'v', model: 'm', kind: 'freelance', market: 'israel', workMode: 'remote', recipientNamed: false, category: 'marketing', language: 'he', flags: [], confidence: 0.9, decidedAt: NOW, ...over });
const unnamed = (externalId, reasons = ['unnamed-employer'], over = {}) => storedListing({
  externalId, status: 'held', hold: { reasons, at: NOW }, classification: classification(), organisation: '', sourceUrl: `https://${HOST}/job/${externalId}`, ...over,
});
const ctx = { actor: 'tester', now: NOW, commit: true };
const setup = ({ listings = {}, source = storedSource() } = {}) => createFakeFirestore({
  externalProjects: Object.fromEntries(Object.entries(listings).map(([id, l]) => [idOf(id), l])),
  externalSources: { [SRC]: source },
});
const audits = (db) => Object.values(db.docs('securityAuditEvents'));
const sourceDoc = (db) => db.docs('externalSources')[SRC];

test('approve: an unnamed-employer listing is approved with the setting review and fails RULES_FAIL with hold or absent', async () => {
  const ok = setup({ listings: { a: unnamed('a') }, source: storedSource({ unnamedEmployer: 'review' }) });
  const done = await approve(ok, [slugOf('a')], ctx);
  assert.equal(done[0].ok, true);
  assert.equal(ok.docs('externalProjects')[idOf('a')].status, 'active');
  assert.deepEqual(ok.docs('externalProjects')[idOf('a')].reviewed, { by: 'script:tester', at: NOW });
  for (const source of [storedSource({ unnamedEmployer: 'hold' }), storedSource()]) {
    const db = setup({ listings: { a: unnamed('a') }, source });
    const result = await approve(db, [slugOf('a')], ctx);
    assert.equal(result[0].ok, false);
    assert.equal(result[0].code, 'RULES_FAIL');
    assert.equal(db.docs('externalProjects')[idOf('a')].status, 'held');
    assert.equal(audits(db).length, 0);
  }
});

test('approve: review does not open other apply modes or foreign hosts, and anonymous-recipient stays NOT_APPROVABLE', async () => {
  const source = storedSource({ unnamedEmployer: 'review' });
  const db = setup({
    listings: {
      form: unnamed('form', ['unnamed-employer'], { applyMode: 'source-form' }),
      away: unnamed('away', ['unnamed-employer'], { sourceUrl: 'https://elsewhere.example/job/away' }),
      anon: unnamed('anon', ['anonymous-recipient']),
    },
    source,
  });
  const results = await approve(db, [slugOf('form'), slugOf('away'), slugOf('anon')], ctx);
  assert.deepEqual(results.map((r) => r.code), ['RULES_FAIL', 'RULES_FAIL', 'NOT_APPROVABLE']);
});

test('approve: the rules shared with decide still refuse (reject flag, kind, category, market) for an unnamed listing', async () => {
  const source = storedSource({ unnamedEmployer: 'review' });
  const bad = (over) => unnamed('x', ['unnamed-employer'], { classification: classification(over) });
  const db = setup({ listings: { spam: bad({ flags: ['spam'] }), kind: bad({ kind: 'employee' }), cat: bad({ category: 'none' }), mkt: bad({ market: 'abroad' }), none: unnamed('none', ['unnamed-employer'], { classification: null }) }, source });
  const results = await approve(db, ['spam', 'kind', 'cat', 'mkt', 'none'].map(slugOf), ctx);
  assert.deepEqual(results.map((r) => r.code), ['RULES_FAIL', 'RULES_FAIL', 'RULES_FAIL', 'RULES_FAIL', 'NO_CLASSIFICATION']);
});

test('list --reason unnamed-employer finds them, and stats counts the reason and shows the setting', async () => {
  const db = setup({ listings: { a: unnamed('a'), b: unnamed('b'), c: unnamed('c', ['review-required']) }, source: storedSource({ unnamedEmployer: 'review' }) });
  const items = await listForReview(db, { sourceId: SRC, reason: 'unnamed-employer' });
  assert.deepEqual(items.map((i) => i.slug).sort(), [slugOf('a'), slugOf('b')]);
  const s = await stats(db, SRC);
  assert.equal(s.holdReasons['unnamed-employer'], 2);
  assert.equal(s.unnamedEmployer, 'review');
  assert.equal((await stats(setup({ source: storedSource() }), SRC)).unnamedEmployer, 'hold');
  assert.equal((await stats(setup({ source: storedSource({ unnamedEmployer: 'hold' }) }), SRC)).unnamedEmployer, 'hold');
});

const MIN = 60_000;
const due = (extra = {}) => storedSource({ nextDueAt: NOW + 50 * MIN, ...extra });

test('source --unnamed-employer: a dry run writes nothing; a commit writes the field, an audit record, and makes the source due', async () => {
  const db = setup({ source: due() });
  const dry = await setSource(db, SRC, { kind: 'unnamedEmployer', value: 'review' }, { ...ctx, commit: false });
  assert.equal(dry.ok, true);
  assert.equal(dry.applied, false);
  assert.match(dry.change, /unnamed employer: review/);
  assert.equal(sourceDoc(db).unnamedEmployer, undefined);
  assert.equal(sourceDoc(db).nextDueAt, NOW + 50 * MIN);
  assert.equal(audits(db).length, 0);

  const done = await setSource(db, SRC, { kind: 'unnamedEmployer', value: 'review' }, ctx);
  assert.equal(done.applied, true);
  assert.equal(sourceDoc(db).unnamedEmployer, 'review');
  assert.equal(sourceDoc(db).nextDueAt, NOW, 'min(current, now)');
  assert.equal(sourceDoc(db).enabled, true, 'the rest of the document is kept');
  assert.equal(audits(db).length, 1);
  assert.equal(audits(db)[0].action, 'external.source.unnamedEmployer');
  assert.equal(audits(db)[0].actorUid, 'script:tester');
  assert.equal(audits(db)[0].targetId, SRC);

  await setSource(db, SRC, { kind: 'unnamedEmployer', value: 'hold' }, ctx);
  assert.equal(sourceDoc(db).unnamedEmployer, 'hold');
  assert.equal(audits(db).length, 2);
});

test('source --unnamed-employer: never pushes a nextDueAt that is already earlier, and refuses other values or unknown sources', async () => {
  const early = setup({ source: due({ nextDueAt: NOW - 5 * MIN }) });
  await setSource(early, SRC, { kind: 'unnamedEmployer', value: 'review' }, ctx);
  assert.equal(sourceDoc(early).nextDueAt, NOW - 5 * MIN);

  const db = setup({ source: due() });
  for (const value of ['on', 'REVIEW', '', 'auto', 'publish', undefined, null]) {
    const result = await setSource(db, SRC, { kind: 'unnamedEmployer', value }, ctx);
    assert.equal(result.ok, false, String(value));
    assert.equal(result.code, 'INVALID_VALUE');
  }
  assert.equal((await setSource(db, 'unknown', { kind: 'unnamedEmployer', value: 'review' }, ctx)).code, 'NOT_FOUND');
  assert.equal(sourceDoc(db).unnamedEmployer, undefined);
  assert.equal(sourceDoc(db).nextDueAt, NOW + 50 * MIN);
  assert.equal(audits(db).length, 0);
});

// ---- a whole run ----------------------------------------------------------------------------------------------------

function world({ source = {}, feed = [], recipientNamed = false } = {}) {
  const w = {
    t: NOW, feed, classifyCalls: 0,
    db: createFakeFirestore({ externalSources: { [SRC]: { enabled: true, lease: null, failures: 0, trust: { reviewed: 0, autoPublish: true }, ...source } } }),
  };
  w.run = () => runSource(adapter, {
    db: w.db,
    fetchJson: async () => structuredClone({ total: w.feed.length, limit: 500, offset: 0, next: null, attribution: { name: 'Test Board', url: `https://${HOST}/` }, jobs: w.feed }),
    classify: async () => {
      w.classifyCalls += 1;
      return { ok: true, classification: { kind: 'freelance', market: 'israel', workMode: 'remote', recipientNamed, category: 'marketing', language: 'he', flags: [], confidence: 0.97 }, promptVersion: 'test-v1', model: 'fake-model' };
    },
    now: () => w.t, owner: 'run-1', log: () => {}, revalidate: () => {}, promptVersion: 'test-v1', newId: () => 'run-id',
  });
  w.listings = () => Object.values(w.db.docs('externalProjects'));
  return w;
}
const unnamedJob = (over = {}) => ({
  id: 'u1', title: 'מנהל/ת סושיאל', company: '', location: 'Tel Aviv', category: 'cat', employment_type: 'פרילנס', remote_work: true,
  description: 'ניהול עמודי חברה ברשתות', published_at: new Date(NOW - 2 * DAY).toISOString(), updated_at: null,
  expires_at: new Date(NOW + 10 * DAY).toISOString(), url: `https://${HOST}/job/u1`, ...over,
});

test('run: with the setting review and auto-publish on, an unnamed listing ends held unnamed-employer', async () => {
  const w = world({ source: { unnamedEmployer: 'review' }, feed: [unnamedJob()] });
  const summary = await w.run();
  assert.equal(summary.candidates, 1);
  assert.equal(summary.classified, 1);
  assert.equal(summary.published, 0);
  assert.equal(summary.held, 1);
  const [listing] = w.listings();
  assert.equal(listing.status, 'held');
  assert.deepEqual(listing.hold.reasons, ['unnamed-employer']);
  assert.equal(listing.organisation, '');
  assert.equal(listing.reviewed, null);
  assert.equal(listing.audit, null, 'nothing was auto-published, so nothing is sampled');
});

test('run: the same listing with the setting hold (or none) is dropped at the prefilter, as before', async () => {
  for (const source of [{ unnamedEmployer: 'hold' }, {}]) {
    const w = world({ source, feed: [unnamedJob()] });
    const summary = await w.run();
    assert.equal(summary.candidates, 0);
    assert.equal(w.classifyCalls, 0);
    assert.equal(w.listings().length, 0);
  }
});

test('run: a person approves it, it stays active on the next pull, and going back to hold takes it out of the section', async () => {
  const w = world({ source: { unnamedEmployer: 'review' }, feed: [unnamedJob()] });
  await w.run();
  const slug = `ext:${SRC}:u1`;
  const approved = await approve(w.db, [slug], { actor: 'or', now: w.t, commit: true });
  assert.equal(approved[0].ok, true);

  w.t += 61 * MIN;
  w.feed = [unnamedJob({ description: 'ניהול עמודי חברה ברשתות, תוכן מעודכן' })];
  await w.run();
  assert.equal(w.listings()[0].status, 'active', 'the human mark carries over a content change');
  assert.equal(w.listings()[0].reviewed.by, 'script:or');

  await setSource(w.db, SRC, { kind: 'unnamedEmployer', value: 'hold' }, { actor: 'or', now: w.t, commit: true });
  w.t += 1;
  await w.run();
  assert.equal(w.listings()[0].status, 'held');
  assert.deepEqual(w.listings()[0].hold.reasons, ['prefilter:anonymous-recipient']);
  assert.equal(w.listings()[0].reviewed, null);
});

test('run: with auto-publish on, a named listing still publishes by itself while an unnamed one waits', async () => {
  const named = unnamedJob({ id: 'n1', company: 'חברת דוגמה', title: 'מעצב/ת גרפי', url: `https://${HOST}/job/n1` });
  const w = world({ source: { unnamedEmployer: 'review' }, feed: [named, unnamedJob()] });
  // the fake model answers recipientNamed false for everything; make it truthful per listing
  w.run = () => runSource(adapter, {
    db: w.db,
    fetchJson: async () => structuredClone({ total: w.feed.length, limit: 500, offset: 0, next: null, attribution: { name: 'Test Board', url: `https://${HOST}/` }, jobs: w.feed }),
    classify: async (candidate) => ({ ok: true, classification: { kind: 'freelance', market: 'israel', workMode: 'remote', recipientNamed: candidate.organisation !== '', category: 'marketing', language: 'he', flags: [], confidence: 0.97 }, promptVersion: 'test-v1', model: 'fake-model' }),
    now: () => w.t, owner: 'run-1', log: () => {}, revalidate: () => {}, promptVersion: 'test-v1', newId: () => 'run-id',
  });
  await w.run();
  const byId = Object.fromEntries(w.listings().map((l) => [l.externalId, l]));
  assert.equal(byId.n1.status, 'active');
  assert.equal(byId.u1.status, 'held');
  assert.deepEqual(byId.u1.hold.reasons, ['unnamed-employer']);
});

// ---- a setting change re-decides stored listings with the same content ---------------------------------------------------

const placeholderJob = () => unnamedJob({ company: 'חברה חסויה' });
const patchSource = (w, patch) => w.db.collection('externalSources').doc(SRC).set(patch, { merge: true });

test('run: same content, a placeholder organisation held anonymous-recipient becomes unnamed-employer when the setting turns review, with no model call', async () => {
  const w = world({ feed: [placeholderJob()] });
  await w.run();
  assert.deepEqual(w.listings()[0].hold.reasons, ['anonymous-recipient']);
  assert.equal(w.classifyCalls, 1);
  await patchSource(w, { unnamedEmployer: 'review' });
  w.t += 61 * MIN;
  const summary = await w.run();
  assert.equal(w.classifyCalls, 1, 'no new model call');
  assert.equal(summary.modelCalls, 0);
  assert.equal(w.listings()[0].status, 'held');
  assert.deepEqual(w.listings()[0].hold.reasons, ['unnamed-employer']);
});

test('run: same content, an approved placeholder-organisation listing goes back to held anonymous-recipient, mark cleared, when the setting turns hold', async () => {
  const w = world({ source: { unnamedEmployer: 'review' }, feed: [placeholderJob()] });
  await w.run();
  assert.deepEqual(w.listings()[0].hold.reasons, ['unnamed-employer']);
  assert.equal((await approve(w.db, [`ext:${SRC}:u1`], { actor: 'or', now: w.t, commit: true }))[0].ok, true);
  assert.equal(w.listings()[0].status, 'active');
  assert.ok(w.listings()[0].reviewed);
  await patchSource(w, { unnamedEmployer: 'hold' });
  w.t += 61 * MIN;
  await w.run();
  assert.equal(w.classifyCalls, 1);
  assert.equal(w.listings()[0].status, 'held');
  assert.deepEqual(w.listings()[0].hold.reasons, ['anonymous-recipient']);
  assert.equal(w.listings()[0].reviewed, null);
});

test('run: an unchanged named active listing stays unchanged and is not rewritten', async () => {
  const w = world({ feed: [unnamedJob({ company: 'חברת דוגמה' })], recipientNamed: true });
  await w.run();
  assert.equal(w.listings()[0].status, 'active');
  const before = structuredClone(w.listings()[0]);
  w.t += 61 * MIN;
  const summary = await w.run();
  assert.equal(summary.unchanged, 1);
  assert.equal(summary.published, 0);
  assert.equal(summary.held, 0);
  assert.equal(w.classifyCalls, 1);
  assert.deepEqual({ ...w.listings()[0], lastSeenAt: 0 }, { ...before, lastSeenAt: 0 });
  assert.equal(w.listings()[0].lastSeenAt, w.t, 'only lastSeenAt moves');
});

test('source --unnamed-employer: making the source due clears the cadence anchor; a source already due keeps it', async () => {
  const db = setup({ source: due({ cadenceAnchorAt: NOW - 10 * MIN }) });
  await setSource(db, SRC, { kind: 'unnamedEmployer', value: 'review' }, ctx);
  assert.equal('cadenceAnchorAt' in sourceDoc(db), false);
  assert.equal(sourceDoc(db).nextDueAt, NOW);

  const retrying = setup({ source: due({ nextDueAt: NOW - 5 * MIN, cadenceAnchorAt: NOW - 70 * MIN }) });
  await setSource(retrying, SRC, { kind: 'unnamedEmployer', value: 'review' }, ctx);
  assert.equal(sourceDoc(retrying).cadenceAnchorAt, NOW - 70 * MIN);
});

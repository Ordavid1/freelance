import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseListing } from '../src/lib/external/normalise.ts';
import { prefilter, createSeenSet, PREFILTER_REASONS, createPrefilterReport, tallyPrefilter } from '../src/lib/external/prefilter.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 12);
const HOST = 'www.example-feed.test';
const nctx = { sourceId: 'drushimavodot', allowedHosts: [HOST], fetchedAt: NOW };
const policy = {
  kindByEmploymentType: { 'פרילנס': 'freelance', 'פרויקט': 'project', 'פרויקט זמני': 'project' },
  maxAgeDays: 90,
  maxLifetimeDays: 30,
  maxScrubRemovals: 5,
  marketHint: 'israel',
  remoteIsWorkMode: true,
  monthlyPayFloor: 3000,
};

function raw(over = {}) {
  return {
    externalId: 'job-1',
    title: 'מפתח/ת פרילנס',
    organisation: 'חברת בדיקה',
    location: 'תל אביב',
    employmentType: 'פרילנס',
    category: 'תכנות',
    remote: null,
    salaryMin: null,
    salaryMax: null,
    description: 'תיאור קצר של הפרויקט',
    url: `https://${HOST}/jobs/1?utm_source=partner`,
    publishedAt: new Date(NOW - 2 * DAY).toISOString(),
    updatedAt: null,
    expiresAt: new Date(NOW + 10 * DAY).toISOString(),
    ...over,
  };
}
function run(over = {}, seen = createSeenSet(), pol = policy) {
  const n = normaliseListing(raw(over), nctx);
  assert.equal(n.ok, true);
  return prefilter(n.listing, pol, { sourceId: 'drushimavodot', now: NOW, seen });
}
const phones = (n) => Array.from({ length: n }, (_, i) => `050-123456${i}`).join(' ו ');

test('reason list order', () => {
  assert.deepEqual([...PREFILTER_REASONS], ['expired', 'not-freelance-type', 'anonymous-recipient', 'unsafe-text', 'duplicate']);
});

test('each reason', () => {
  assert.deepEqual(run({ expiresAt: new Date(NOW).toISOString() }), { outcome: 'drop', reason: 'expired' });
  assert.deepEqual(run({ publishedAt: new Date(NOW - 91 * DAY).toISOString() }), { outcome: 'drop', reason: 'expired' });
  assert.deepEqual(run({ employmentType: 'משרה מלאה' }), { outcome: 'drop', reason: 'not-freelance-type' });
  assert.deepEqual(run({ employmentType: '' }), { outcome: 'drop', reason: 'not-freelance-type' });
  assert.deepEqual(run({ employmentType: 'toString' }), { outcome: 'drop', reason: 'not-freelance-type' });
  assert.deepEqual(run({ organisation: '' }), { outcome: 'drop', reason: 'anonymous-recipient' });
  assert.deepEqual(run({ organisation: '  dev@example.com ' }), { outcome: 'drop', reason: 'anonymous-recipient' });
  assert.deepEqual(run({ title: '' }), { outcome: 'drop', reason: 'unsafe-text' });
  assert.deepEqual(run({ title: 'a@b.co' }), { outcome: 'drop', reason: 'unsafe-text' });
  const seen = createSeenSet();
  assert.equal(run({}, seen).outcome, 'candidate');
  assert.deepEqual(run({}, seen), { outcome: 'drop', reason: 'duplicate' });
});

test('boundary: published exactly 90 days ago is not expired; expiresAt in the future is fine', () => {
  assert.equal(run({ publishedAt: new Date(NOW - 90 * DAY).toISOString() }).outcome, 'candidate');
});

test('order precedence', () => {
  assert.equal(run({ expiresAt: new Date(NOW - DAY).toISOString(), employmentType: 'משרה מלאה' }).reason, 'expired');
  assert.equal(run({ employmentType: 'משרה מלאה', organisation: '' }).reason, 'not-freelance-type');
  assert.equal(run({ organisation: '', title: '' , description: phones(6) }).reason, 'anonymous-recipient');
  const seen = createSeenSet();
  run({}, seen);
  assert.equal(run({ description: phones(6) }, seen).reason, 'unsafe-text');
  assert.equal(run({ title: '' }, seen).reason, 'unsafe-text');
});

test('excerpt scrub threshold: 6 phones drop, 5 stay', () => {
  assert.deepEqual(run({ description: 'פרטים ' + phones(6) }), { outcome: 'drop', reason: 'unsafe-text' });
  assert.equal(run({ description: 'פרטים ' + phones(5) }).outcome, 'candidate');
});

test('candidate fields', () => {
  const r = run({ remote: true, salaryMin: 8000, salaryMax: 12000 });
  assert.equal(r.outcome, 'candidate');
  const c = r.candidate;
  assert.equal(c.sourceId, 'drushimavodot');
  assert.equal(c.externalId, 'job-1');
  assert.equal(c.sourceUrl, `https://${HOST}/jobs/1?utm_source=partner`);
  assert.equal(c.employmentKind, 'freelance');
  assert.equal(c.organisation, 'חברת בדיקה');
  assert.equal(c.location, 'תל אביב');
  assert.equal(c.workMode, 'remote');
  assert.equal(c.applyMode, 'external-link');
  assert.deepEqual(c.pay, { currency: 'ILS', period: 'month', min: 8000, max: 12000 });
  assert.equal(c.postedAt, NOW - 2 * DAY);
  assert.equal(c.marketHint, 'israel');
  assert.equal(c.categoryHint, 'תכנות');
  assert.equal(c.excerpt, 'תיאור קצר של הפרויקט');
  assert.match(c.contentHash, /^[0-9a-f]{64}$/);
  assert.match(c.fingerprint, /^[0-9a-f]{32}$/);
  assert.equal(run({ employmentType: 'פרויקט זמני' }).candidate.employmentKind, 'project');
});

test('work mode: only true is remote', () => {
  assert.equal(run({ remote: true }).candidate.workMode, 'remote');
  assert.equal(run({ remote: false }).candidate.workMode, 'unknown');
  assert.equal(run({ remote: null }).candidate.workMode, 'unknown');
  assert.equal(run({ remote: true }, createSeenSet(), { ...policy, remoteIsWorkMode: false }).candidate.workMode, 'unknown');
});

test('pay only when published', () => {
  assert.equal('pay' in run({}).candidate, false);
  assert.deepEqual(run({ salaryMin: 9000 }).candidate.pay, { currency: 'ILS', period: 'month', min: 9000 });
  assert.deepEqual(run({ salaryMax: 15000 }).candidate.pay, { currency: 'ILS', period: 'month', max: 15000 });
});

test('pay below the source floor is dropped, counted and never shown as monthly', () => {
  const dropped = (over) => { const r = run(over); assert.equal(r.outcome, 'candidate'); return r; };
  for (const over of [{ salaryMin: 60 }, { salaryMin: 45, salaryMax: 45 }, { salaryMin: 800, salaryMax: 1000 }, { salaryMin: 2999 }, { salaryMax: 100 }, { salaryMin: 60, salaryMax: 12000 }]) {
    const r = dropped(over);
    assert.equal('pay' in r.candidate, false, JSON.stringify(over));
    assert.equal(r.payDropped, true, JSON.stringify(over));
  }
  assert.deepEqual(dropped({ salaryMin: 12000, salaryMax: 15000 }).candidate.pay, { currency: 'ILS', period: 'month', min: 12000, max: 15000 });
  assert.deepEqual(dropped({ salaryMin: 3000 }).candidate.pay, { currency: 'ILS', period: 'month', min: 3000 });
  assert.deepEqual(dropped({ salaryMax: 15000 }).candidate.pay, { currency: 'ILS', period: 'month', max: 15000 });
  assert.equal(dropped({ salaryMin: 12000 }).payDropped, undefined);
  assert.equal(dropped({}).payDropped, undefined, 'no figure, nothing dropped');
  const report = createPrefilterReport();
  for (const over of [{ salaryMin: 60 }, { salaryMin: 12000 }, {}, { salaryMax: 90 }]) tallyPrefilter(report, run(over, createSeenSet()));
  assert.equal(report.candidates, 4);
  assert.equal(report.payDropped, 2);
});

test('expiresAt is the earlier of the feed date and now + lifetime', () => {
  assert.equal(run({ expiresAt: new Date(NOW + 10 * DAY).toISOString() }).candidate.expiresAt, NOW + 10 * DAY);
  assert.equal(run({ expiresAt: new Date(NOW + 200 * DAY).toISOString() }).candidate.expiresAt, NOW + 30 * DAY);
  assert.equal(run({ expiresAt: null }).candidate.expiresAt, NOW + 30 * DAY);
});

test('duplicates by id and by fingerprint, across ids; seen is untouched by drops', () => {
  const seen = createSeenSet();
  assert.equal(run({ externalId: 'a' }, seen).outcome, 'candidate');
  assert.equal(run({ externalId: 'a', title: 'כותרת אחרת' }, seen).reason, 'duplicate');
  assert.equal(run({ externalId: 'b' }, seen).reason, 'duplicate'); // same title+organisation
  assert.equal(run({ externalId: 'c', organisation: 'חברה אחרת' }, seen).outcome, 'candidate');
  const s2 = createSeenSet();
  run({ employmentType: 'משרה מלאה' }, s2);
  assert.equal(s2.size, 0);
  assert.equal(run({}, s2).outcome, 'candidate');
});

test('exactly one outcome and a report tally', () => {
  const report = createPrefilterReport();
  const seen = createSeenSet();
  const cases = [{}, {}, { employmentType: 'x' }, { organisation: '' }, { expiresAt: new Date(NOW - 1).toISOString() }, { externalId: 'z', title: '' }];
  for (const c of cases) {
    const r = run(c, seen);
    assert.ok(r.outcome === 'candidate' ? !('reason' in r) : !('candidate' in r));
    tallyPrefilter(report, r);
  }
  assert.equal(report.candidates, 1);
  assert.deepEqual(report.dropped, { expired: 1, 'not-freelance-type': 1, 'anonymous-recipient': 1, 'unsafe-text': 1, duplicate: 1 });
});

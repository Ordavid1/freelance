import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  adapter,
  DRUSHIMAVODOT_PREFILTER_POLICY,
  FIRST_PAGE_URL,
  fetchFullPull,
  planExpiry,
  runDrushimavodotPull,
} from '../src/lib/external/sources/drushimavodot.ts';
import { ADAPTERS, validateRegistry } from '../src/lib/external/registry.ts';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const DAY = 86_400_000;
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/external/${name}`, import.meta.url), 'utf8'));
const ATTRIBUTION = { name: 'דרושים - עבודות', url: 'https://www.drushimavodot.co.il/' };
const NEXT2 = 'https://www.drushimavodot.co.il/api/jobs?limit=3&offset=3';

let counter = 0;
/** Synthetic feed job; defaults make a valid freelance candidate with a unique title. */
function job(over = {}) {
  counter += 1;
  return {
    id: `t-${counter}`,
    title: `Synthetic role ${counter}`,
    company: `Org ${counter}`,
    location: 'Tel Aviv',
    category: 'cat',
    employment_type: 'פרילנס',
    remote_work: false,
    description: 'Plain description.',
    published_at: new Date(NOW - 2 * DAY).toISOString(),
    updated_at: null,
    expires_at: new Date(NOW + 10 * DAY).toISOString(),
    url: `https://www.drushimavodot.co.il/job/t-${counter}?utm_source=partner&utm_medium=jobs_feed`,
    ...over,
  };
}
const page = (jobs, over = {}) => ({ total: jobs.length, limit: 500, offset: 0, next: null, attribution: ATTRIBUTION, jobs, ...over });
/** fetchJson over a url->body map (or function); unknown urls throw. */
function feed(map) {
  const urls = [];
  const fetchJson = async (url) => {
    urls.push(url);
    const body = typeof map === 'function' ? map(url) : map[url];
    if (body === undefined) throw new Error(`unexpected url ${url}`);
    return structuredClone(body);
  };
  return { fetchJson, urls, now: () => NOW };
}
const single = (jobs, over) => feed({ [FIRST_PAGE_URL]: page(jobs, over) });
const run = (jobs, over) => runDrushimavodotPull(single(jobs, over));
const fixtureFeed = () => feed({ [FIRST_PAGE_URL]: fixture('drushimavodot-page1.json'), [NEXT2]: fixture('drushimavodot-page2.json') });

// ------------------------------------------------------------ profile and registry

test('licence profile and adapter shape', () => {
  assert.equal(adapter.id, 'drushimavodot');
  assert.deepEqual(adapter.hosts, ['www.drushimavodot.co.il']);
  const l = adapter.licence;
  assert.equal(l.basis, 'syndication-feed');
  assert.equal(l.evidenceUrl, 'https://www.drushimavodot.co.il/api/jobs/openapi.json');
  assert.equal(l.checkedOn, '2026-12-08');
  assert.deepEqual(l.surfaces, { feed: true, mcp: false });
  assert.deepEqual(l.storage, { maxAgeHours: null, mayCacheText: true });
  assert.equal(l.display.scope, 'signed-in');
  assert.equal(l.minIntervalMinutes, 60);
  assert.deepEqual(l.fetch, { discovery: 'documented-endpoint', maxPagesPerDay: 408, minSecondsBetweenRequests: 2 });
  assert.equal(l.attribution.linkTo, 'source-listing');
  assert.equal(l.attribution.logo, false);
  assert.deepEqual(l.forbids, []);
  assert.deepEqual(DRUSHIMAVODOT_PREFILTER_POLICY.kindByEmploymentType, { 'פרילנס': 'freelance', 'פרויקט': 'project', 'פרויקט זמני': 'project' });
});

test('the registry holds the adapter and validates clean', () => {
  assert.ok(ADAPTERS.includes(adapter));
  assert.deepEqual(validateRegistry(ADAPTERS, { now: NOW }), []);
});

// ------------------------------------------------------------ prefilter reasons through the adapter

test('fixture chain: two pages, every record accounted for', async () => {
  const f = fixtureFeed();
  const r = await runDrushimavodotPull(f);
  assert.equal(r.pull.complete, true);
  assert.equal(r.pull.pages, 2);
  assert.equal(r.pull.requests, 2);
  assert.equal(r.pull.total, 5);
  assert.equal(r.pull.uniqueIds, 5);
  assert.equal(r.pull.listings, 5);
  assert.deepEqual(f.urls, [FIRST_PAGE_URL, NEXT2]);
  assert.deepEqual(r.pull.attribution, ATTRIBUTION);
  assert.deepEqual(r.outcomes, { candidate: 3, expired: 0, 'not-freelance-type': 1, 'anonymous-recipient': 1, 'unsafe-text': 0, duplicate: 0 });
  assert.equal(r.countsByEmploymentType['פרילנס'], 2);
  assert.equal(r.countsByEmploymentType['משרה מלאה'], 1);
});

test('fixture candidates: kind, work mode, pay, expiry cap, published_at fallback', async () => {
  const r = await runDrushimavodotPull(fixtureFeed());
  const by = Object.fromEntries(r.candidates.map((c) => [c.externalId, c]));
  assert.deepEqual(Object.keys(by).sort(), ['syn-100', 'syn-101', 'syn-104']);
  assert.equal(by['syn-100'].employmentKind, 'freelance');
  assert.equal(by['syn-100'].workMode, 'remote');
  assert.deepEqual(by['syn-100'].pay, { currency: 'ILS', period: 'month', min: 8000, max: 12000 });
  assert.equal(by['syn-100'].expiresAt, NOW + 30 * DAY, 'null expires_at is capped at now + 30 days');
  assert.equal(by['syn-100'].applyMode, 'external-link');
  assert.equal(by['syn-100'].marketHint, 'israel');
  assert.equal(by['syn-100'].categoryHint, 'עיצוב');
  assert.equal(by['syn-101'].employmentKind, 'project');
  assert.equal(by['syn-101'].workMode, 'unknown', 'remote_work false is not a work mode');
  assert.equal(by['syn-101'].pay, undefined);
  assert.equal(by['syn-101'].expiresAt, Date.parse('2026-12-30T08:00:00Z'));
  assert.equal(by['syn-104'].postedAt, Date.parse('2026-12-05T08:00:00Z'), 'published_at null falls back to updated_at');
  assert.equal(by['syn-104'].employmentKind, 'project');
});

test('expired by expires_at, and by an old published_at', async () => {
  const r = await run([
    job({ expires_at: new Date(NOW - 1000).toISOString() }),
    job({ expires_at: new Date(NOW).toISOString() }),
    job({ published_at: new Date(NOW - 91 * DAY).toISOString() }),
    job({ published_at: new Date(NOW - 89 * DAY).toISOString() }),
  ]);
  assert.equal(r.outcomes.expired, 3);
  assert.equal(r.outcomes.candidate, 1);
});

test('not-freelance-type', async () => {
  const r = await run(['משרה מלאה', 'משרה חלקית', 'משמרות', 'משרה זמנית', '', 'פרילנס'].map((t) => job({ employment_type: t })));
  assert.equal(r.outcomes['not-freelance-type'], 5);
  assert.equal(r.outcomes.candidate, 1);
});

test('anonymous-recipient: empty company, also when only whitespace or missing', async () => {
  const r = await run([job({ company: '' }), job({ company: '   ' }), job({ company: null }), job()]);
  assert.equal(r.outcomes['anonymous-recipient'], 3);
  assert.equal(r.outcomes.candidate, 1);
});

test('unsafe-text: six phone numbers in the description', async () => {
  const six = '050-1234567, 052-2345678, 053-3456789, 054-4567890, 055-5678901, 058-6789012';
  const r = await run([job({ description: `Call ${six} now` }), job({ description: 'Call 050-1234567 now' })]);
  assert.equal(r.outcomes['unsafe-text'], 1);
  assert.equal(r.outcomes.candidate, 1);
  assert.ok(r.scrub.phone >= 6, 'removals are counted by type');
  assert.ok(!JSON.stringify(r.candidates).includes('1234567'));
});

test('unsafe-text: title empty after scrubbing', async () => {
  const r = await run([job({ title: 'https://spam.example/x' }), job({ title: '' })]);
  assert.equal(r.outcomes['unsafe-text'], 2);
});

test('duplicate: same id, and same title and organisation under another id', async () => {
  const a = job({ id: 'dup-1', title: 'Same', company: 'Same Org' });
  const sameId = job({ id: 'dup-1', title: 'Other title', company: 'Other org' });
  const sameFp = job({ id: 'dup-2', title: 'same', company: 'SAME ORG' });
  const r = await run([a, sameId, sameFp, job()]);
  assert.equal(r.outcomes.duplicate, 2);
  assert.equal(r.outcomes.candidate, 2);
});

test('candidate: remote true and false, pay, null expires_at', async () => {
  const r = await run([
    job({ remote_work: true, salary_min: 5000, salary_max: null, expires_at: null }),
    job({ remote_work: false }),
    job({ remote_work: undefined }),
  ]);
  assert.equal(r.outcomes.candidate, 3);
  assert.deepEqual(r.candidates.map((c) => c.workMode), ['remote', 'unknown', 'unknown']);
  assert.deepEqual(r.candidates[0].pay, { currency: 'ILS', period: 'month', min: 5000 });
  assert.equal(r.candidates[0].expiresAt, NOW + 30 * DAY);
  assert.equal(r.candidates[1].expiresAt, NOW + 10 * DAY);
});

test('a record with neither published_at nor updated_at, or an unparseable date, is invalid and counted', async () => {
  const r = await run([job({ published_at: null, updated_at: null }), job({ published_at: 'not a date' }), job()]);
  assert.equal(r.pull.skippedMalformed, 2);
  assert.equal(r.pull.listings, 1);
  assert.equal(r.outcomes.candidate, 1);
});

test('malformed records are skipped and counted, valid ones kept, and their ids still count as present', async () => {
  const bad = { id: 'bad-1', title: 42, url: 'x' };
  const r = await run([bad, null, 'str', job()], { total: 2 });
  assert.equal(r.pull.skippedMalformed, 3);
  assert.equal(r.pull.complete, true, 'ids: bad-1 plus one valid job = total 2');
  assert.ok(r.idSet.has('bad-1'));
  assert.equal(r.outcomes.candidate, 1);
});

test('off-host or non-https record url is invalid at normalise', async () => {
  const r = await run([
    job({ url: 'https://www.drushim.co.il/job/1' }),
    job({ url: 'http://www.drushimavodot.co.il/job/1' }),
    job({ url: 'https://evil.example/job/1' }),
    job(),
  ]);
  assert.equal(r.invalidRecords, 3);
  assert.equal(r.outcomes.candidate, 1);
});

// ------------------------------------------------------------ text handling

test('line breaks are kept in the excerpt', async () => {
  const r = await run([job({ description: 'line one\r\nline two\n\n\n\nline three' })]);
  assert.equal(r.candidates[0].excerpt, 'line one\nline two\n\nline three');
});

test('excerpt is at most 400 characters and ends at a word boundary', async () => {
  const words = Array.from({ length: 300 }, (_, i) => `word${i}`).join(' ');
  const r = await run([job({ description: words })]);
  const e = r.candidates[0].excerpt;
  assert.ok(e.length <= 400 && e.length > 300);
  const body = e.trimEnd().replace(/\.\.\.$|…$/, '').trimEnd();
  assert.ok(words.startsWith(body), 'a prefix of the source text');
  assert.match(body.split(' ').at(-1), /^word\d+$/);
  assert.ok(words.split(' ').includes(body.split(' ').at(-1)), 'the cut is between words, no half word');
});

test('requirements, responsibilities and benefits never appear in any output', async () => {
  const pull = await fetchFullPull(fixtureFeed());
  const r = await runDrushimavodotPull(fixtureFeed());
  const dump = (v) => JSON.stringify(v, (k, x) => (x instanceof Set ? [...x] : x));
  for (const out of [dump(pull.items), dump(r)]) {
    assert.ok(!out.includes('SYNTHETIC-REQUIREMENTS-MARKER'));
    assert.ok(!out.includes('SYNTHETIC-RESPONSIBILITIES-MARKER'));
    assert.ok(!out.includes('SYNTHETIC-BENEFITS-MARKER'));
  }
  for (const item of pull.items) {
    assert.deepEqual(Object.keys(item).sort(), ['category', 'description', 'employmentType', 'expiresAt', 'externalId', 'location', 'organisation', 'publishedAt', 'remote', 'salaryMax', 'salaryMin', 'title', 'updatedAt', 'url']);
  }
});

test('the utm query of url is kept exactly', async () => {
  const r = await runDrushimavodotPull(fixtureFeed());
  const c = r.candidates.find((x) => x.externalId === 'syn-100');
  assert.equal(c.sourceUrl, 'https://www.drushimavodot.co.il/job/syn-100?utm_source=partner&utm_medium=jobs_feed');
});

test('ids, hashes and fingerprints are stable across two runs', async () => {
  const jobs = [job({ id: 'stable-1' }), job({ id: 'stable-2' }), job({ id: 'stable-3' })];
  const a = await run(jobs);
  const b = await run(jobs);
  const key = (r) => r.candidates.map((c) => [c.externalId, c.contentHash, c.fingerprint, c.sourceUrl]);
  assert.deepEqual(key(a), key(b));
  assert.equal(new Set(a.candidates.map((c) => c.externalId)).size, 3);
  assert.equal(new Set(a.candidates.map((c) => c.fingerprint)).size, 3);
});

test('hostile feed record: markup, bidi, null bytes', async () => {
  const r = await runDrushimavodotPull(feed({ [FIRST_PAGE_URL]: fixture('drushimavodot-hostile.json') }));
  assert.equal(r.pull.complete, true);
  assert.equal(r.outcomes.candidate, 1);
  const all = JSON.stringify(r.candidates).toLowerCase();
  for (const bad of ['<script', '</script', 'onerror', '<img', '<b>', '\\u202e', '\\u202c', '\\u2066', '\\u2069', '\\u0000']) {
    assert.ok(!all.includes(bad), `output must not contain ${bad}`);
  }
  assert.ok(r.scrub.bidi >= 3 && r.scrub.control >= 1);
  assert.equal(r.candidates[0].workMode, 'unknown');
});

test('hostile feed record: huge strings are bounded', async () => {
  const huge = 'x'.repeat(1_500_000);
  const words = 'מילה '.repeat(200_000);
  const r = await run([job({ title: huge, company: huge, location: huge, category: huge, description: words })]);
  assert.equal(r.outcomes.candidate, 1);
  const c = r.candidates[0];
  assert.ok(c.title.length <= 120 && c.organisation.length <= 80 && c.location.length <= 120 && c.categoryHint.length <= 80 && c.excerpt.length <= 400);
});

// ------------------------------------------------------------ pull safety

for (const [label, next] of [
  ['off-host', 'https://evil.example/api/jobs?offset=500'],
  ['the bare domain', 'https://drushimavodot.co.il/api/jobs?offset=500'],
  ['a look-alike host', 'https://www.drushimavodot.co.il.evil.example/api/jobs?offset=500'],
  ['the board that needs approval', 'https://www.drushim.co.il/api/jobs?offset=500'],
  ['another path', 'https://www.drushimavodot.co.il/api/other?offset=500'],
  ['a longer path', 'https://www.drushimavodot.co.il/api/jobs/1?offset=500'],
  ['http', 'http://www.drushimavodot.co.il/api/jobs?offset=500'],
  ['credentials', 'https://user:pw@www.drushimavodot.co.il/api/jobs?offset=500'],
  ['a port', 'https://www.drushimavodot.co.il:8443/api/jobs?offset=500'],
  ['garbage', 'not a url at all ::'],
]) {
  test(`next pointing at ${label} makes the pull incomplete and is never fetched`, async () => {
    const f = feed({ [FIRST_PAGE_URL]: page([job()], { total: 600, next }) });
    const pull = await fetchFullPull(f);
    assert.equal(pull.complete, false);
    assert.equal(pull.incompleteReason, 'next-url-rejected');
    assert.equal(pull.requests, 1);
    assert.deepEqual(f.urls, [FIRST_PAGE_URL]);
  });
}

test('a missing attribution rejects the page', async () => {
  const body = page([job()]);
  delete body.attribution;
  const pull = await fetchFullPull(feed({ [FIRST_PAGE_URL]: body }));
  assert.equal(pull.complete, false);
  assert.equal(pull.incompleteReason, 'page-attribution-missing');
  assert.equal(pull.items.length, 0);
  assert.equal(pull.attribution, null);
});

for (const url of ['https://evil.example/', 'http://www.drushimavodot.co.il/', 'https://www.drushim.co.il/', 'https://drushimavodot.co.il.evil.example/', 'nonsense']) {
  test(`an attribution url of ${url} rejects the page`, async () => {
    const pull = await fetchFullPull(feed({ [FIRST_PAGE_URL]: page([job()], { attribution: { name: 'x', url } }) }));
    assert.equal(pull.complete, false);
    assert.equal(pull.incompleteReason, 'page-attribution-host-rejected');
    assert.equal(pull.items.length, 0);
  });
}

test('attribution on the bare domain is accepted, and the latest response wins', async () => {
  const p1 = page([job({ id: 'a' })], { total: 2, next: NEXT2, attribution: { name: 'first', url: 'https://drushimavodot.co.il/' } });
  const p2 = page([job({ id: 'b' })], { total: 2, attribution: { name: 'second', url: 'https://www.drushimavodot.co.il/x' } });
  const pull = await fetchFullPull(feed({ [FIRST_PAGE_URL]: p1, [NEXT2]: p2 }));
  assert.equal(pull.complete, true);
  assert.deepEqual(pull.attribution, { name: 'second', url: 'https://www.drushimavodot.co.il/x' });
});

test('a structurally invalid page (no jobs array) rejects the page', async () => {
  const pull = await fetchFullPull(feed({ [FIRST_PAGE_URL]: { total: 1, next: null, attribution: ATTRIBUTION } }));
  assert.equal(pull.complete, false);
  assert.equal(pull.incompleteReason, 'page-invalid');
});

test('a fetch error mid-pull is incomplete and keeps what was read', async () => {
  const f = feed({ [FIRST_PAGE_URL]: page([job()], { total: 2, next: NEXT2 }) });
  const pull = await fetchFullPull(f);
  assert.equal(pull.complete, false);
  assert.match(pull.incompleteReason, /^fetch-failed: /);
  assert.equal(pull.pages, 1);
  assert.equal(pull.requests, 2);
});

test('a pull that stops early (fewer ids than total) is incomplete, and expires nothing', async () => {
  const pull = await fetchFullPull(single([job({ id: 'a' }), job({ id: 'b' })], { total: 50 }));
  assert.equal(pull.complete, false);
  assert.match(pull.incompleteReason, /^ids-mismatch/);
  const plan = planExpiry({ storedIds: ['a', 'b', 'c', 'd'], lastCompleteCount: 4, pull });
  assert.deepEqual(plan, { expireIds: [], reason: 'incomplete-pull' });
});

test('duplicate ids across pages count once towards unique ids', async () => {
  const p1 = page([job({ id: 'a' }), job({ id: 'b' })], { total: 2, next: NEXT2 });
  const p2 = page([job({ id: 'a' })], { total: 2 });
  const pull = await fetchFullPull(feed({ [FIRST_PAGE_URL]: p1, [NEXT2]: p2 }));
  assert.equal(pull.complete, true);
  assert.equal(pull.uniqueIds, 2);
  assert.equal(pull.items.length, 3);
});

function bigFeed(count, total) {
  const jobs = Array.from({ length: count }, (_, i) => job({ id: `big-${i}` }));
  const size = 500;
  return feed((url) => {
    const offset = Number(new URL(url).searchParams.get('offset') ?? 0);
    const next = offset + size < count ? `https://www.drushimavodot.co.il/api/jobs?limit=500&offset=${offset + size}` : null;
    return page(jobs.slice(offset, offset + size), { total, offset, next });
  });
}

test('tolerance: total off by 1% is still complete, beyond is not', async () => {
  assert.equal((await fetchFullPull(bigFeed(991, 1000))).complete, true);
  assert.equal((await fetchFullPull(bigFeed(1009, 1000))).complete, true);
  const short = await fetchFullPull(bigFeed(989, 1000));
  assert.equal(short.complete, false);
  assert.match(short.incompleteReason, /^ids-mismatch/);
});

test('tolerance has a minimum of one listing', async () => {
  assert.equal((await fetchFullPull(single(Array.from({ length: 9 }, () => job()), { total: 10 }))).complete, true);
  assert.equal((await fetchFullPull(single(Array.from({ length: 8 }, () => job()), { total: 10 }))).complete, false);
});

test('loop guard: a next that repeats a requested url stops the pull', async () => {
  const A = FIRST_PAGE_URL;
  const B = 'https://www.drushimavodot.co.il/api/jobs?limit=500&offset=500';
  const f = feed({ [A]: page([job()], { total: 9, next: B }), [B]: page([job()], { total: 9, next: A }) });
  const pull = await fetchFullPull(f);
  assert.equal(pull.complete, false);
  assert.equal(pull.incompleteReason, 'next-loop');
  assert.equal(pull.requests, 2);
});

test('loop guard: a page whose next is itself', async () => {
  const pull = await fetchFullPull(feed({ [FIRST_PAGE_URL]: page([job()], { total: 9, next: FIRST_PAGE_URL }) }));
  assert.equal(pull.incompleteReason, 'next-loop');
  assert.equal(pull.requests, 1);
});

test('page cap: at most 40 pages, then incomplete', async () => {
  const f = feed((url) => {
    const offset = Number(new URL(url).searchParams.get('offset') ?? 0);
    return page([job()], { total: 100000, offset, next: `https://www.drushimavodot.co.il/api/jobs?limit=500&offset=${offset + 1}` });
  });
  const pull = await fetchFullPull(f);
  assert.equal(pull.complete, false);
  assert.equal(pull.incompleteReason, 'page-cap');
  assert.equal(pull.pages, 40);
  assert.equal(pull.requests, 40);
});

test('exactly 40 pages that chain to null is still fine', async () => {
  const f = feed((url) => {
    const offset = Number(new URL(url).searchParams.get('offset') ?? 0);
    return page([job({ id: `p-${offset}` })], { total: 40, offset, next: offset === 39 ? null : `https://www.drushimavodot.co.il/api/jobs?limit=500&offset=${offset + 1}` });
  });
  const pull = await fetchFullPull(f);
  assert.equal(pull.complete, true);
  assert.equal(pull.pages, 40);
});

// ------------------------------------------------------------ expiry plan

const ids = (...x) => new Set(x);
const pullOf = (complete, set) => ({ complete, ids: set });

test('planExpiry: a complete pull missing one id expires it', () => {
  const plan = planExpiry({ storedIds: ids('a', 'b', 'c', 'd'), lastCompleteCount: 4, pull: pullOf(true, ids('a', 'b', 'c')) });
  assert.deepEqual(plan, { expireIds: ['d'], reason: 'ok' });
});

test('planExpiry: nothing missing, nothing expired; new ids are not touched', () => {
  assert.deepEqual(planExpiry({ storedIds: ids('a', 'b'), lastCompleteCount: 2, pull: pullOf(true, ids('a', 'b', 'z')) }), { expireIds: [], reason: 'ok' });
});

test('planExpiry: no previous complete pull expires nothing', () => {
  assert.deepEqual(planExpiry({ storedIds: ids('a', 'b'), lastCompleteCount: null, pull: pullOf(true, ids('a')) }), { expireIds: [], reason: 'no-previous-pull' });
});

test('planExpiry: an incomplete pull expires nothing, whatever it lacks', () => {
  assert.deepEqual(planExpiry({ storedIds: ids('a', 'b'), lastCompleteCount: 2, pull: pullOf(false, ids('a')) }), { expireIds: [], reason: 'incomplete-pull' });
});

test('planExpiry: under half of the previous ids expires nothing and reports an error', () => {
  const prev = new Set(Array.from({ length: 10 }, (_, i) => `i${i}`));
  const plan = planExpiry({ storedIds: prev, lastCompleteCount: prev.size, pull: pullOf(true, new Set(['i0', 'i1', 'i2', 'i3'])) });
  assert.deepEqual(plan.expireIds, []);
  assert.equal(plan.reason, 'suspicious-shrink');
  assert.match(plan.error, /^ERROR /);
  const atHalf = planExpiry({ storedIds: prev, lastCompleteCount: prev.size, pull: pullOf(true, new Set(['i0', 'i1', 'i2', 'i3', 'i4'])) });
  assert.equal(atHalf.reason, 'ok');
  assert.equal(atHalf.expireIds.length, 5);
});

test('planExpiry: an empty complete pull after a populated one is suspicious', () => {
  const plan = planExpiry({ storedIds: ids('a', 'b'), lastCompleteCount: 2, pull: pullOf(true, ids()) });
  assert.equal(plan.reason, 'suspicious-shrink');
  assert.deepEqual(plan.expireIds, []);
});

test('planExpiry works on real pull results', async () => {
  const prev = await fetchFullPull(single([job({ id: 'a' }), job({ id: 'b' }), job({ id: 'c' })]));
  const next = await fetchFullPull(single([job({ id: 'a' }), job({ id: 'c' })]));
  assert.deepEqual(planExpiry({ storedIds: prev.ids, lastCompleteCount: prev.ids.size, pull: next }), { expireIds: ['b'], reason: 'ok' });
});

// ------------------------------------------------------------ adapter contract

const responseOf = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const slot = async () => {};

test('fetchBatch reads one page by cursor and returns the next cursor', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    return responseOf(fixture('drushimavodot-page1.json'));
  };
  const batch = await adapter.fetchBatch({ cursor: null, deps: { userAgent: 'test', acquireSlot: slot, fetch: fetchImpl } });
  assert.deepEqual(calls, [FIRST_PAGE_URL]);
  assert.equal(batch.items.length, 3);
  assert.equal(batch.nextCursor, NEXT2);
  assert.equal(batch.meta.total, 5);
  const last = await adapter.fetchBatch({ cursor: NEXT2, deps: { userAgent: 'test', acquireSlot: slot, fetch: async () => responseOf(fixture('drushimavodot-page2.json')) } });
  assert.equal(last.nextCursor, null);
  assert.equal(last.items.length, 2);
});

test('fetchBatch refuses an off-host cursor without any request, and a page without attribution', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return responseOf(page([job()])); };
  const deps = { userAgent: 'test', acquireSlot: slot, fetch: fetchImpl };
  await assert.rejects(adapter.fetchBatch({ cursor: 'https://www.drushim.co.il/api/jobs', deps }), /cursor/);
  await assert.rejects(adapter.fetchBatch({ cursor: 'https://evil.example/api/jobs', deps }), /cursor/);
  assert.equal(calls, 0);
  const noAttr = page([job()]);
  delete noAttr.attribution;
  await assert.rejects(adapter.fetchBatch({ cursor: null, deps: { ...deps, fetch: async () => responseOf(noAttr) } }), /attribution/);
});

test('integer ids, as the live feed sends them, are accepted and stored as strings', async () => {
  const jobs = [job({ id: 39686 }), job({ id: 39687 })];
  const pull = await fetchFullPull({ fetchJson: async () => page(jobs), now: () => NOW });
  assert.equal(pull.complete, true);
  assert.equal(pull.skippedMalformed, 0);
  assert.deepEqual([...pull.ids].sort(), ['39686', '39687']);
  assert.deepEqual(pull.items.map((item) => item.externalId), ['39686', '39687']);
  // A float, a negative number and a boolean are not ids.
  const bad = await fetchFullPull({ fetchJson: async () => page([job({ id: 1.5 }), job({ id: -1 }), job({ id: true })]), now: () => NOW });
  assert.equal(bad.items.length, 0);
});

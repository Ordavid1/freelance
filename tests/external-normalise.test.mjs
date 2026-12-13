import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseListing, canonicalListingUrl } from '../src/lib/external/normalise.ts';

const HOST = 'www.example-feed.test';
const ALLOWED = [HOST];
const ctx = { sourceId: 'drushimavodot', allowedHosts: ALLOWED, fetchedAt: Date.UTC(2026, 11, 8) };
const URL_OK = `https://${HOST}/jobs/123?utm_source=partner&utm_medium=jobs_feed`;

function raw(over = {}) {
  return {
    externalId: 'job-1',
    title: 'מפתח/ת פרילנס',
    organisation: 'חברת בדיקה',
    location: 'תל אביב',
    employmentType: ' פרילנס ',
    category: 'תכנות',
    remote: true,
    salaryMin: 10000,
    salaryMax: null,
    description: 'שורה ראשונה\nשורה שנייה',
    url: URL_OK,
    publishedAt: '2026-12-01T08:00:00Z',
    updatedAt: null,
    expiresAt: '2027-01-01T00:00:00Z',
    ...over,
  };
}

test('url keeps path and query exactly, drops fragment', () => {
  assert.equal(canonicalListingUrl(URL_OK + '#x', ALLOWED), URL_OK);
  const r = normaliseListing(raw(), ctx);
  assert.equal(r.ok, true);
  assert.equal(r.listing.sourceUrl, URL_OK);
});

test('url rejections', () => {
  const bad = [
    `http://${HOST}/jobs/1`,
    `https://other.test/jobs/1`,
    `https://user:pw@${HOST}/jobs/1`,
    `https://${HOST}:8443/jobs/1`,
    `https://${HOST}.evil.test/jobs/1`,
    `https://x${HOST}/jobs/1`,
    `https://sub.${HOST}/jobs/1`,
    `https://127.0.0.1/jobs/1`,
    'not a url',
    '',
  ];
  for (const u of bad) assert.equal(canonicalListingUrl(u, ALLOWED), null, u);
  for (const u of bad) assert.deepEqual(normaliseListing(raw({ url: u }), ctx), { ok: false, reason: 'invalid-record' }, u);
});

test('policy-blocked host is refused even when the adapter lists it', () => {
  assert.equal(canonicalListingUrl('https://www.linkedin.com/jobs/1', ['www.linkedin.com']), null);
  assert.equal(canonicalListingUrl('https://www.drushim.co.il/job/1', ['www.drushim.co.il']), null);
});

test('scrub counts are reported and text is cleaned', () => {
  const r = normaliseListing(
    raw({ title: 'מעצב <b>גרפי</b>', description: 'צרו קשר: dev@example.com או 050-1234567 וגם https://x.example/a', organisation: 'חברה‮' }),
    ctx,
  );
  assert.equal(r.ok, true);
  assert.equal(r.listing.title, 'מעצב גרפי');
  assert.equal(r.listing.scrub.excerpt.email, 1);
  assert.equal(r.listing.scrub.excerpt.phone, 1);
  assert.ok(r.listing.scrub.excerpt.url >= 1);
  assert.equal(r.listing.scrub.organisation.bidi, 1);
  assert.doesNotMatch(r.listing.excerpt, /@|050/);
});

test('excerpt: at most 400, word boundary, line breaks kept', () => {
  const words = Array.from({ length: 200 }, (_, i) => `מילה${i}`);
  const description = words.slice(0, 20).join(' ') + '\n' + words.slice(20).join(' ');
  const r = normaliseListing(raw({ description }), ctx);
  assert.equal(r.ok, true);
  assert.ok(r.listing.excerpt.length <= 400);
  assert.ok(r.listing.excerpt.includes('\n'));
  const lastWord = r.listing.excerpt.replace(/[…\s.]+$/u, '').split(/\s+/).pop();
  assert.ok(words.includes(lastWord), `cut mid-word: ${lastWord}`);
  const short = normaliseListing(raw({ description }), { ...ctx, excerptMax: 100 });
  assert.ok(short.listing.excerpt.length <= 100);
});

test('field caps: title 120, organisation 80', () => {
  const r = normaliseListing(raw({ title: 'א '.repeat(200), organisation: 'ב '.repeat(200) }), ctx);
  assert.ok(r.listing.title.length <= 120);
  assert.ok(r.listing.organisation.length <= 80);
});

test('dates become epoch ms; employmentType trimmed; flags and pay carried', () => {
  const r = normaliseListing(raw({ updatedAt: '2026-12-02T00:00:00Z' }), ctx);
  assert.equal(r.listing.publishedAt, Date.UTC(2026, 11, 1, 8));
  assert.equal(r.listing.updatedAt, Date.UTC(2026, 11, 2));
  assert.equal(r.listing.expiresAt, Date.UTC(2027, 0, 1));
  assert.equal(r.listing.employmentType, 'פרילנס');
  assert.equal(r.listing.remote, true);
  assert.equal(r.listing.salaryMin, 10000);
  assert.equal(normaliseListing(raw({ expiresAt: null }), ctx).listing.expiresAt, null);
});

test('content hash is stable, ignores unknown fields and changes with the excerpt', () => {
  const a = normaliseListing(raw(), ctx).listing.contentHash;
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(normaliseListing({ ...raw(), junk: 'x' }, ctx).listing.contentHash, a);
  assert.equal(normaliseListing(raw({ updatedAt: '2026-12-05T00:00:00Z' }), ctx).listing.contentHash, a);
  assert.notEqual(normaliseListing(raw({ description: 'טקסט אחר' }), ctx).listing.contentHash, a);
  assert.notEqual(normaliseListing(raw({ salaryMax: 20000 }), ctx).listing.contentHash, a);
});

test('unknown fields are dropped', () => {
  const r = normaliseListing({ ...raw(), requirements: 'secret', tags: ['a'] }, ctx);
  assert.equal(r.ok, true);
  assert.equal('requirements' in r.listing, false);
  assert.equal('tags' in r.listing, false);
});

test('invalid records', () => {
  const invalid = [
    raw({ externalId: '' }),
    raw({ externalId: 'x'.repeat(201) }),
    raw({ externalId: 5 }),
    raw({ title: 7 }),
    raw({ description: null }),
    raw({ remote: 'yes' }),
    raw({ salaryMin: -1 }),
    raw({ salaryMax: Infinity }),
    raw({ salaryMin: NaN }),
    raw({ salaryMin: '100' }),
    raw({ publishedAt: 'yesterday' }),
    raw({ publishedAt: undefined }),
    raw({ expiresAt: 'soon' }),
    raw({ updatedAt: 12 }),
    null,
    'text',
    [],
  ];
  for (const x of invalid) assert.deepEqual(normaliseListing(x, ctx), { ok: false, reason: 'invalid-record' });
});

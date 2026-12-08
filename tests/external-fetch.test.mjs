import test from 'node:test';
import assert from 'node:assert/strict';
import { externalFetchJson, externalFetchText, externalUserAgent, createLocalHostSpacer } from '../src/lib/external/fetch.ts';

const noSlot = async () => {};
const UA = externalUserAgent('https://site.example');

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
}
function opts(hosts, fetchImpl) {
  return { adapterHosts: hosts, userAgent: UA, acquireSlot: noSlot, fetch: fetchImpl };
}

test('userAgent format', () => {
  assert.equal(externalUserAgent('https://site.example'), 'FreelancePlaceListings/1.0 (+https://site.example)');
});

test('an allowed host works and sends the agent', async () => {
  let seen;
  const f = async (url, init) => { seen = { url, ua: init.headers['User-Agent'] }; return jsonResponse({ ok: 1 }); };
  assert.deepEqual(await externalFetchJson('https://feed.example.org/api', opts(['feed.example.org'], f)), { ok: 1 });
  assert.equal(seen.ua, UA);
});

test('an adapter listing an approval-required or blocked host is refused before any request', async () => {
  let calls = 0;
  const f = async () => { calls += 1; return jsonResponse({}); };
  await assert.rejects(externalFetchJson('https://www.drushim.co.il/x', opts(['www.drushim.co.il'], f)), /not allowed/);
  await assert.rejects(externalFetchJson('https://www.xplace.com/x', opts(['www.xplace.com'], f)), /not allowed/);
  await assert.rejects(externalFetchJson('https://feed.example.org/x', opts(['feed.example.org', 'www.xplace.com'], f)), /not allowed/);
  await assert.rejects(externalFetchText('https://www.drushim.co.il/x', opts(['www.drushim.co.il'], f)), /not allowed/);
  assert.equal(calls, 0);
});

test('a redirect from an allowed host to a blocked or approval-required host is refused', async () => {
  for (const target of ['https://www.drushim.co.il/a', 'https://www.xplace.com/a']) {
    const urls = [];
    const f = async (url) => { urls.push(url); return new Response(null, { status: 302, headers: { location: target } }); };
    // Even if the adapter wrongly allow-listed the target elsewhere, it never reaches it.
    await assert.rejects(externalFetchJson('https://feed.example.org/a', opts(['feed.example.org'], f)));
    assert.deepEqual(urls, ['https://feed.example.org/a']);
  }
});

test('three redirects are refused, two are followed', async () => {
  let n = 0;
  const hop = async () => { n += 1; return n <= 2 ? new Response(null, { status: 301, headers: { location: '/next' } }) : jsonResponse({ done: true }); };
  assert.deepEqual(await externalFetchJson('https://feed.example.org/a', opts(['feed.example.org'], hop)), { done: true });
  const always = async () => new Response(null, { status: 301, headers: { location: '/next' } });
  await assert.rejects(externalFetchJson('https://feed.example.org/a', opts(['feed.example.org'], always)));
});

test('the log carries a hash, never the raw url', async () => {
  const lines = [];
  const orig = console.info;
  console.info = (l) => lines.push(String(l));
  try {
    await externalFetchJson('https://feed.example.org/api?secret=abc', opts(['feed.example.org'], async () => jsonResponse({})));
  } finally { console.info = orig; }
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes('secret=abc') && !lines[0].includes('feed.example.org'));
  assert.match(lines[0], /urlSha256/);
  assert.match(lines[0], /external_fetch/);
});

test('local spacer keeps requests at least spacingMs apart per host', async () => {
  let t = 1000;
  const slept = [];
  const acquire = createLocalHostSpacer(2000, { now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
  const starts = [];
  for (let i = 0; i < 3; i += 1) { await acquire('a.example.org'); starts.push(t); t += 100; }
  assert.equal(starts[1] - starts[0] >= 2000, true);
  assert.equal(starts[2] - starts[1] >= 2000, true);
  const before = slept.length;
  await acquire('b.example.org'); // other host: no wait
  assert.equal(slept.length, before);
});

test('local spacer queues concurrent callers', async () => {
  const slept = [];
  const acquire = createLocalHostSpacer(1000, { now: () => 0, sleep: async (ms) => { slept.push(ms); } });
  await Promise.all([1, 2, 3].map(() => acquire('h.example.org')));
  assert.deepEqual(slept, [1000, 2000]);
});

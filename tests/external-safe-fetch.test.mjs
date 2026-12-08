import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { safeFetchCore, safeFetchJsonCore } from '../src/lib/imports/safe-fetch-core.ts';

const HOST = 'feed.example.test';
const START = `https://${HOST}/api/jobs?limit=500&token=secret-raw`;
const OPTIONS = {
  allowedHosts: [HOST],
  accept: 'text/html',
  acceptedContentTypes: ['text/html'],
  userAgent: 'FreelancePlaceListings/1.0 (+https://site.test)',
  logEvent: 'external_fetch',
};
const MB = 1024 * 1024;

const reply = (body = 'ok', type = 'text/html; charset=utf-8', status = 200) =>
  new Response(body, { status, headers: type ? { 'content-type': type } : {} });
const redirect = (location, status = 302) => new Response(null, { status, headers: location === undefined ? {} : { location } });

function harness(responses) {
  const calls = [];
  const slots = [];
  const queue = [...responses];
  return {
    calls, slots,
    deps: {
      fetch: async (url, init) => { calls.push({ url, init }); return queue.shift(); },
      acquireSlot: async (host) => { slots.push(host); },
    },
  };
}

async function quiet(fn) {
  const original = console.info;
  const lines = [];
  console.info = (line) => lines.push(line);
  try { return await fn(lines); } finally { console.info = original; }
}

const refused = (run) => assert.rejects(quiet(run), { code: 'UPSTREAM_UNAVAILABLE' });

test('core: returns the body and sends the user agent and Accept header', async () => {
  const h = harness([reply('שלום')]);
  assert.equal(await quiet(() => safeFetchCore(START, { ...OPTIONS, acceptLanguage: 'he' }, h.deps)), 'שלום');
  const { init } = h.calls[0];
  assert.equal(init.headers['User-Agent'], OPTIONS.userAgent);
  assert.equal(init.headers.Accept, 'text/html');
  assert.equal(init.headers['Accept-Language'], 'he');
  assert.equal(init.redirect, 'manual');
  assert.ok(init.signal);
  const bare = harness([reply()]);
  await quiet(() => safeFetchCore(START, OPTIONS, bare.deps));
  assert.ok(!('Accept-Language' in bare.calls[0].init.headers));
});

test('core: redirect to a disallowed host is refused without a request', async () => {
  const h = harness([redirect('https://evil.test/x'), reply()]);
  await refused(() => safeFetchCore(START, OPTIONS, h.deps));
  assert.equal(h.calls.length, 1);
});

test('core: redirects with credentials, a port, http or look-alike host are refused', async () => {
  for (const location of [`https://u:p@${HOST}/`, `https://${HOST}:8443/`, `http://${HOST}/`, `https://${HOST}.evil.test/`, '//evil.test/x']) {
    const h = harness([redirect(location), reply()]);
    await refused(() => safeFetchCore(START, OPTIONS, h.deps));
    assert.equal(h.calls.length, 1, location);
  }
  const missing = harness([redirect(undefined), reply()]);
  await refused(() => safeFetchCore(START, OPTIONS, missing.deps));
});

test('core: 2 redirects are followed, the 3rd is refused, one slot per request', async () => {
  const two = harness([redirect('/a'), redirect('/b'), reply('done')]);
  assert.equal(await quiet(() => safeFetchCore(START, OPTIONS, two.deps)), 'done');
  assert.equal(two.slots.length, 3);
  assert.deepEqual(two.slots, [HOST, HOST, HOST]);

  const three = harness([redirect('/a'), redirect('/b'), redirect('/c'), reply()]);
  await refused(() => safeFetchCore(START, OPTIONS, three.deps));
  assert.equal(three.calls.length, 3);
  assert.equal(three.slots.length, 3);

  const none = harness([redirect('/a'), reply()]);
  await refused(() => safeFetchCore(START, { ...OPTIONS, maxRedirects: 0 }, none.deps));
});

test('core: initial URL outside the policy is refused before any slot or request', async () => {
  for (const bad of [`http://${HOST}/`, 'https://evil.test/', `https://u:p@${HOST}/`, `https://${HOST}:444/`, 'not a url']) {
    const h = harness([reply()]);
    await refused(() => safeFetchCore(bad, OPTIONS, h.deps));
    assert.equal(h.calls.length + h.slots.length, 0, bad);
  }
});

test('core: extraHostCheck vetoes the first URL and a redirect target', async () => {
  const first = harness([reply()]);
  await refused(() => safeFetchCore(START, { ...OPTIONS, extraHostCheck: () => false }, first.deps));
  assert.equal(first.calls.length + first.slots.length, 0);

  const other = 'other.example.test';
  const seen = [];
  const h = harness([redirect(`https://${other}/x`), reply()]);
  await refused(() => safeFetchCore(START, {
    ...OPTIONS,
    allowedHosts: [HOST, other],
    extraHostCheck: (host) => { seen.push(host); return host === HOST; },
  }, h.deps));
  assert.deepEqual(seen, [HOST, other]);
  assert.equal(h.calls.length, 1);
});

test('core: oversize bodies are refused by content-length and while streaming', async () => {
  const declared = harness([new Response('x', { status: 200, headers: { 'content-type': 'text/html', 'content-length': String(3 * MB) } })]);
  await refused(() => safeFetchCore(START, OPTIONS, declared.deps));

  let cancelled = false;
  let sent = 0;
  const stream = new ReadableStream({
    pull(controller) { sent += MB / 2; controller.enqueue(new Uint8Array(MB / 2)); },
    cancel() { cancelled = true; },
  });
  const streamed = harness([new Response(stream, { status: 200, headers: { 'content-type': 'text/html' } })]);
  await refused(() => safeFetchCore(START, OPTIONS, streamed.deps));
  assert.ok(cancelled);
  assert.ok(sent <= 4 * MB);

  const small = harness([reply('a'.repeat(1000))]);
  await refused(() => safeFetchCore(START, { ...OPTIONS, maxBodyBytes: 999 }, small.deps));
  const exact = harness([reply('a'.repeat(2 * MB))]);
  assert.equal((await quiet(() => safeFetchCore(START, OPTIONS, exact.deps))).length, 2 * MB);
});

test('core: wrong content type is refused; matching is a lower-case substring', async () => {
  for (const type of ['application/json', 'text/plain', '']) {
    const h = harness([reply('{}', type)]);
    await refused(() => safeFetchCore(START, OPTIONS, h.deps));
  }
  const upper = harness([reply('ok', 'TEXT/HTML; Charset=UTF-8')]);
  assert.equal(await quiet(() => safeFetchCore(START, OPTIONS, upper.deps)), 'ok');
});

test('core: 404 and 410 are NOT_FOUND, other non-200 and network errors are UPSTREAM_UNAVAILABLE', async () => {
  for (const status of [404, 410]) {
    const h = harness([reply('x', 'text/html', status)]);
    await assert.rejects(quiet(() => safeFetchCore(START, OPTIONS, h.deps)), { code: 'NOT_FOUND' });
  }
  for (const status of [403, 429, 500, 201]) {
    const h = harness([reply('x', 'text/html', status)]);
    await refused(() => safeFetchCore(START, OPTIONS, h.deps));
  }
  await refused(() => safeFetchCore(START, OPTIONS, { fetch: async () => { throw new TypeError('fetch failed'); }, acquireSlot: async () => {} }));
});

test('core: a throttle rejection propagates and no request is made', async () => {
  const h = harness([reply()]);
  const boom = Object.assign(new Error('RATE_LIMITED'), { code: 'RATE_LIMITED' });
  await assert.rejects(quiet(() => safeFetchCore(START, OPTIONS, { ...h.deps, acquireSlot: async () => { throw boom; } })), { code: 'RATE_LIMITED' });
  assert.equal(h.calls.length, 0);
});

test('core: JSON variant parses, and rejects invalid JSON and non-JSON types', async () => {
  const { accept, acceptedContentTypes, ...rest } = OPTIONS;
  void accept; void acceptedContentTypes;
  const ok = harness([reply('{"a":[1,2]}', 'application/json; charset=utf-8')]);
  assert.deepEqual(await quiet(() => safeFetchJsonCore(START, rest, ok.deps)), { a: [1, 2] });
  assert.equal(ok.calls[0].init.headers.Accept, 'application/json');

  const bad = harness([reply('{nope', 'application/json')]);
  await refused(() => safeFetchJsonCore(START, rest, bad.deps));
  const html = harness([reply('{}', 'text/html')]);
  await refused(() => safeFetchJsonCore(START, rest, html.deps));
});

test('core: logs one structured line with a URL hash and never the raw URL', async () => {
  const h = harness([redirect('/next?secret=also-raw'), reply()]);
  const lines = [];
  await quiet(async (captured) => { await safeFetchCore(START, OPTIONS, h.deps); lines.push(...captured); });
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes('secret') && !lines[0].includes(HOST));
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.event, 'external_fetch');
  assert.equal(entry.severity, 'INFO');
  assert.equal(entry.status, 200);
  assert.equal(entry.requests, 2);
  assert.equal(entry.urlSha256, createHash('sha256').update(START).digest('hex'));

  const failing = harness([reply('x', 'text/html', 500)]);
  const failLines = [];
  await quiet(async (captured) => { await safeFetchCore(START, { ...OPTIONS, logEvent: undefined }, failing.deps).catch(() => {}); failLines.push(...captured); });
  assert.equal(JSON.parse(failLines[0]).event, 'safe_fetch');
  assert.ok(!failLines[0].includes('secret-raw'));
});

// The two external listings routes through the real policy layer: the report route (guests, validation, limits, takedown with the
// section switched off) and the Scheduler route (503 until configured, skipped while the switch is off, counts only).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { loadModule } from './helpers/load-ts.mjs';
import { NOW, storedListing, storedSource } from './helpers/external-fixtures.mjs';
import { listingDocId } from '../src/lib/external/store.ts';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier === 'next/server' || specifier === 'next/headers' || specifier === 'next/cache') return next(specifier + '.js', context);
  return next(specifier, context);
} });

const SRC = 'drushimavodot';
const ID = listingDocId(SRC, 'ext-1');
const SCHEDULER = 'scheduler@example.com';
let db; let viewer = null; let tags = []; let runs = 0;
await mock.module('../src/lib/db/firestore.ts', { namedExports: { firestore: () => db } });
await mock.module('../src/lib/auth/session.ts', { namedExports: { getCurrentUser: async () => viewer, isSameOrigin: (r) => r.headers.get('origin') === 'https://example.com', publicAppOrigin: () => 'https://example.com' } });
await mock.module('next/cache.js', { namedExports: { revalidateTag: (...args) => { tags.push(args); } } });
await mock.module('google-auth-library', { namedExports: {
  GoogleAuth: class {},
  OAuth2Client: class { async verifyIdToken({ idToken }) { return { getPayload: () => ({ email: idToken, email_verified: true }) }; } },
} });
await mock.module('../src/lib/external/wiring.ts', { namedExports: { makeRunDeps: async () => ({ marker: 'deps' }) } });
await mock.module('../src/lib/external/run.ts', { namedExports: { runDueSources: async (deps) => { runs += 1; assert.equal(deps.marker, 'deps'); return [{ sourceId: SRC, status: 'ran', ok: true, pulled: 3 }]; } } });
const report = await import('../src/app/api/external/report/route.ts');
const ingest = await import('../src/app/api/maintenance/external-listings/route.ts');
const { resetRuntimeSwitchCache } = await import('../src/lib/security/runtime-switch.ts');

function setup({ switchOn = false } = {}) {
  db = createFakeFirestore({
    ...(switchOn ? { runtimeSwitches: { externalListings: { enabled: true } } } : {}),
    externalSources: { [SRC]: storedSource() },
    externalProjects: { [ID]: storedListing({ title: 'Secret title' }) },
  });
  viewer = null; tags = []; runs = 0; resetRuntimeSwitchCache();
  delete process.env.EXTERNAL_INGEST_SCHEDULER_EMAIL; delete process.env.RECAPTCHA_SITE_KEY;
}
const valid = (patch = {}) => ({ slug: `ext:${SRC}:ext-1`, kind: 'removal', message: 'Please remove this listing, it is ours.', ...patch });
const send = (body, headers = {}) => report.POST(new Request('https://example.com/api/external/report', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://example.com', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const schedule = (token) => ingest.POST(new Request('https://example.com/api/maintenance/external-listings', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {} }));

test('the report route answers 200 { ok: true } with the switch off, removes the listing and expires the cache tag', async () => {
  setup();
  const response = await send(valid());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(db.docs('externalProjects')[ID].status, 'removed');
  assert.deepEqual(tags, [['external-projects', { expire: 0 }]]);
});

test('an unknown slug and a known one answer identically', async () => {
  setup();
  const unknown = await send(valid({ slug: 'ext:nowhere:none' }));
  assert.equal(unknown.status, 200);
  assert.deepEqual(await unknown.json(), { ok: true });
  assert.deepEqual(db.docs('externalReports'), {});
});

test('invalid bodies are 400, a filled honeypot is 400, an oversized body is 413 and nothing is stored', async () => {
  setup();
  for (const bad of [valid({ kind: 'x' }), valid({ message: 'short' }), valid({ slug: 'plain' }), valid({ website: 'http://spam.test' }), '{not json']) {
    assert.equal((await send(bad)).status, 400, JSON.stringify(bad));
  }
  const big = await send(valid({ message: 'x'.repeat(5000) }));
  assert.equal(big.status, 413);
  assert.deepEqual(await big.json(), { error: 'ההודעה ארוכה מדי.', code: 'TOO_LARGE' });
  assert.deepEqual(db.docs('externalReports'), {});
  assert.equal(db.docs('externalProjects')[ID].status, 'active');
});

test('guests are limited per client address, 3 per 10 minutes', async () => {
  setup();
  const statuses = [];
  for (let i = 0; i < 4; i += 1) statuses.push((await send(valid({ kind: 'correction' }), { 'x-forwarded-for': '203.0.113.9' })).status);
  assert.deepEqual(statuses, [200, 200, 200, 429]);
  assert.equal((await send(valid({ kind: 'correction' }), { 'x-forwarded-for': '203.0.113.10' })).status, 200, 'another address has its own budget');
});

test('registry: report operation declares guests, both limits and a fail-closed human check; ingest is a scheduler', () => {
  const { operations } = loadModule('src/lib/security/operations.ts', { stubs: { '@/lib/headhunters/messages': { HEADHUNTER_API_ERRORS: { SIGN_IN: 'a', FORBIDDEN: 'b' } } } });
  const op = operations['externalProject.report'];
  assert.equal(op.auth.kind, 'optionalUser'); assert.equal(op.account, 'any');
  assert.equal(op.limit, 'external.report'); assert.equal(op.anonymousLimit, 'external.report'); assert.equal(op.humanCheck, 'external_report');
  const ingestOp = operations['external.ingest'];
  assert.equal(ingestOp.auth.kind, 'scheduler'); assert.equal(ingestOp.auth.emailEnv, 'EXTERNAL_INGEST_SCHEDULER_EMAIL');
  assert.equal(ingestOp.auth.audiencePath, '/api/maintenance/external-listings');
  assert.deepEqual(JSON.parse(JSON.stringify(ingestOp.errors.notConfigured)), { error: 'EXTERNAL_INGEST_NOT_CONFIGURED' });
  const source = readFileSync(new URL('../src/lib/security/rate-limit.ts', import.meta.url), 'utf8');
  const [signedIn, anonymous] = source.split('export const anonymousLimits');
  assert.match(signedIn, /'external\.report': \[\{ windowMs: 10 \* MINUTE, max: 5 \}, \{ windowMs: DAY, max: 20 \}\]/);
  assert.match(anonymous, /'external\.report': \[\{ windowMs: 10 \* MINUTE, max: 3 \}, \{ windowMs: DAY, max: 10 \}\]/);
});

test('the human check for external_report fails closed when the provider is down', async () => {
  const env = { RECAPTCHA_SITE_KEY: 'site-key', GOOGLE_CLOUD_PROJECT: 'project' };
  const check = loadModule('src/lib/security/human-check.ts', { env, globals: { fetch: async () => { throw new Error('provider down'); } } });
  const warn = console.warn; console.warn = () => {};
  try {
    const request = new Request('https://example.com/api/external/report', { method: 'POST', headers: { 'x-human-token': 'token' } });
    assert.equal((await check.verifyHumanCheck(request, 'external_report'))?.status, 503);
  } finally { console.warn = warn; }
});

test('the ingest route is 503 EXTERNAL_INGEST_NOT_CONFIGURED until the scheduler email is set, and 401 without a token', async () => {
  setup({ switchOn: true });
  const off = await schedule();
  assert.equal(off.status, 503);
  assert.deepEqual(await off.json(), { error: 'EXTERNAL_INGEST_NOT_CONFIGURED' });
  assert.equal(runs, 0);
  process.env.EXTERNAL_INGEST_SCHEDULER_EMAIL = SCHEDULER;
  assert.equal((await schedule()).status, 401);
  assert.equal((await schedule('other@example.com')).status, 401);
  assert.equal(runs, 0);
});

test('the ingest route skips with the switch off, and runs with counts only when it is on', async () => {
  setup();
  process.env.EXTERNAL_INGEST_SCHEDULER_EMAIL = SCHEDULER;
  const skipped = await schedule(SCHEDULER);
  assert.equal(skipped.status, 200);
  assert.deepEqual(await skipped.json(), { skipped: 'switch-off' });
  assert.equal(runs, 0);
  setup({ switchOn: true });
  process.env.EXTERNAL_INGEST_SCHEDULER_EMAIL = SCHEDULER;
  const ran = await schedule(SCHEDULER);
  assert.equal(ran.status, 200);
  assert.equal(ran.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ran.json(), { sources: [{ sourceId: SRC, status: 'ran', ok: true, pulled: 3 }] });
  assert.equal(runs, 1);
});

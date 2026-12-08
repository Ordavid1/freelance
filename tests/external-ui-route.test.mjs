// GET /api/external/projects through the real policy layer and the real reader: sign-in required, no-store, empty while dark, public fields only,
// and nothing about the listings in the logs.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { loadModule } from './helpers/load-ts.mjs';
import { storedListing, storedSource } from './helpers/external-fixtures.mjs';
import { listingDocId } from '../src/lib/external/store.ts';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier === 'next/server' || specifier === 'next/headers' || specifier === 'next/cache') return next(specifier + '.js', context);
  return next(specifier, context);
} });

const SRC = 'drushimavodot';
const ID = listingDocId(SRC, 'ext-1');
let db; let viewer = null;
await mock.module('../src/lib/db/firestore.ts', { namedExports: { firestore: () => db } });
await mock.module('../src/lib/auth/session.ts', { namedExports: { getCurrentUser: async () => viewer, isSameOrigin: () => true, publicAppOrigin: () => 'https://example.com' } });
await mock.module('next/cache.js', { namedExports: { revalidateTag: () => {}, unstable_cache: (fn) => fn } });
const { GET } = await import('../src/app/api/external/projects/route.ts');
const { resetRuntimeSwitchCache } = await import('../src/lib/security/runtime-switch.ts');
const { resetBurstLimits } = await import('../src/lib/security/burst-limit.ts');

function setup({ on = true, signedIn = true } = {}) {
  const now = Date.now();
  db = createFakeFirestore({
    ...(on ? { runtimeSwitches: { externalListings: { enabled: true } } } : {}),
    externalSources: { [SRC]: storedSource({ lastCompletePullAt: now - 30 * 60_000, attribution: { name: 'Example Board', url: 'https://www.drushimavodot.co.il/' } }) },
    externalProjects: { [ID]: storedListing({
      sourceUrl: 'https://www.drushimavodot.co.il/job/ext-1', postedAt: now - 1000, expiresAt: now + 86_400_000, title: 'Visible title SECRET_TEXT',
      hold: { reasons: ['SENTINEL_hold'], at: now }, contentHash: 'SENTINEL_hash', fingerprint: 'SENTINEL_fp', audit: 'SENTINEL_audit', reviewed: { by: 'SENTINEL_by', at: now },
      classification: { promptVersion: 'SENTINEL_pv', model: 'SENTINEL_model', kind: 'freelance', market: 'israel', workMode: 'remote', recipientNamed: true, category: 'design', language: 'he', flags: ['SENTINEL_flag'], confidence: 0.9, decidedAt: now },
    }) },
  });
  viewer = signedIn ? { uid: 'u1', email: 'u1@example.com', status: 'active' } : null;
  resetRuntimeSwitchCache(); resetBurstLimits();
}
const get = (headers = {}) => GET(new Request('https://example.com/api/external/projects', { headers: { origin: 'https://example.com', ...headers } }));

test('a guest and a request without a valid session get the standard 401 and nothing from the listings', async () => {
  setup({ signedIn: false });
  for (const headers of [{}, { cookie: '__session=expired-or-invalid' }]) {
    const response = await get(headers);
    assert.equal(response.status, 401);
    assert.equal(JSON.stringify(await response.json()).includes('SECRET_TEXT'), false);
  }
});

test('a signed-in user gets { items, sources } with private, no-store and only the public fields', async () => {
  setup();
  const response = await get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['items', 'sources']);
  assert.deepEqual(body.sources, [{ id: SRC, name: 'Example Board', url: 'https://www.drushimavodot.co.il/' }]);
  assert.equal(body.items.length, 1);
  assert.deepEqual(Object.keys(body.items[0]).sort(), ['applyMode', 'category', 'employmentKind', 'excerpt', 'expiresAt', 'fetchedAt', 'location', 'market', 'organisation', 'origin', 'postedAt', 'skills', 'slug', 'sourceId', 'sourceName', 'sourceUrl', 'title', 'workMode'].filter((key) => key in body.items[0]).sort());
  assert.equal(JSON.stringify(body).includes('SENTINEL'), false, 'no hold reason, hash, fingerprint, classification or audit mark');
});

test('with the switch off the answer is empty lists, not an error', async () => {
  setup({ on: false });
  const response = await get();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { items: [], sources: [] });
});

test('the burst limit answers 429 after 30 calls a minute', async () => {
  setup();
  const statuses = [];
  for (let i = 0; i < 31; i += 1) statuses.push((await get({ 'x-forwarded-for': '203.0.113.7' })).status);
  assert.equal(statuses.at(-1), 429);
  assert.ok(statuses.slice(0, 30).every((s) => s === 200));
});

test('a reader failure answers 503 and logs the event name only, never listing text', async () => {
  setup();
  const real = db;
  db = { ...real, collection: (name) => { if (name === 'externalSources') throw new Error('boom SECRET_TEXT'); return real.collection(name); } };
  const logged = []; const original = { error: console.error, log: console.log, warn: console.warn };
  console.error = (...a) => logged.push(a.join(' ')); console.log = console.error; console.warn = console.error;
  try { const response = await get(); assert.equal(response.status, 503); } finally { Object.assign(console, original); }
  assert.equal(logged.join('\n').includes('SECRET_TEXT'), false);
});

test('registry: the operation is signed-in, ungated by membership and burst limited', () => {
  const { operations } = loadModule('src/lib/security/operations.ts', { stubs: { '@/lib/headhunters/messages': { HEADHUNTER_API_ERRORS: { SIGN_IN: 'a', FORBIDDEN: 'b' } } } });
  const op = operations['externalProject.list'];
  assert.equal(op.auth.kind, 'user'); assert.equal(op.account, 'any'); assert.equal(op.burstLimit, 'external.list');
  assert.equal(op.limit, undefined); assert.equal(op.humanCheck, undefined);
  const source = readFileSync(new URL('../src/app/api/external/projects/route.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /from '[^']*(membership|trial)[^']*'/i);
});

test('dark: the workspace hook is one gated element, and the section renders nothing without data', async () => {
  const home = readFileSync(new URL('../src/components/workspace-home.tsx', import.meta.url), 'utf8');
  assert.equal((home.match(/<ExternalOpportunities\/>/g) ?? []).length, 1);
  assert.match(home, /\{signedIn&&!viewingOwn&&<ExternalOpportunities\/>\}/);
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const section = loadModule('src/components/external-opportunities.tsx', { stubs: { '@/components/external-project-card': { ExternalProjectCard: () => null }, '@/components/external-report-dialog': { ExternalReportDialog: () => null }, './external-opportunities.module.css': {} } });
  assert.equal(renderToStaticMarkup(createElement(section.default, {})), '');
  assert.equal(renderToStaticMarkup(createElement(section.default, { initialData: { items: [], sources: [] } })), '');
});

// Slice 2 ships dark in four ways, and each guard is proved here on its own: (1) the runtime switch is opt-in, (2) nothing is fetched
// unless externalSources/<id> exists and is enabled, (3) the ingest route answers 503 until the scheduler email is set, (4) no page,
// component or tool imports the reader or anything under src/lib/external/ (the isolation test).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { NOW, storedListing, storedSource } from './helpers/external-fixtures.mjs';
import { runDueSources } from '../src/lib/external/run.ts';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier === 'next/server' || specifier === 'next/headers' || specifier === 'next/cache') return next(specifier + '.js', context);
  return next(specifier, context);
} });

const SRC = 'drushimavodot';
const SCHEDULER = 'scheduler@example.com';
let db; let ingestRuns = 0;
await mock.module('../src/lib/db/firestore.ts', { namedExports: { firestore: () => db } });
await mock.module('../src/lib/auth/session.ts', { namedExports: { getCurrentUser: async () => null, isSameOrigin: () => true, publicAppOrigin: () => 'https://example.com' } });
await mock.module('next/cache.js', { namedExports: { revalidateTag: () => {}, unstable_cache: (fn) => fn } });
await mock.module('google-auth-library', { namedExports: {
  GoogleAuth: class {},
  OAuth2Client: class { async verifyIdToken({ idToken }) { return { getPayload: () => ({ email: idToken, email_verified: true }) }; } },
} });
await mock.module('../src/lib/external/wiring.ts', { namedExports: { makeRunDeps: async () => ({ marker: 'deps' }) } });
const realRun = await import('../src/lib/external/run.ts');
await mock.module('../src/lib/external/run.ts', { namedExports: { ...realRun, runDueSources: async () => { ingestRuns += 1; return []; } } });
const { featureEnabled, resetRuntimeSwitchCache } = await import('../src/lib/security/runtime-switch.ts');
const { listExternalProjects } = await import('../src/lib/db/external-projects.ts');
const ingest = await import('../src/app/api/maintenance/external-listings/route.ts');

function fresh({ switchDoc, source, listings = {} } = {}) {
  db = createFakeFirestore({
    ...(switchDoc ? { runtimeSwitches: { externalListings: switchDoc } } : {}),
    ...(source ? { externalSources: { [SRC]: source } } : {}),
    externalProjects: listings,
  });
  resetRuntimeSwitchCache();
  ingestRuns = 0;
  delete process.env.EXTERNAL_INGEST_SCHEDULER_EMAIL;
}

// ---------------------------------------------------------------- guard 1: the switch
test('dark guard 1: a missing Firestore switch document means externalListings is off and the reader returns nothing', async () => {
  fresh({ source: storedSource(), listings: { x: storedListing({ sourceUrl: 'https://www.drushimavodot.co.il/job/1' }) } });
  assert.equal(await featureEnabled('externalListings'), false);
  const result = await listExternalProjects();
  assert.equal(result.enabled, false);
  assert.deepEqual([...result.items], []);
  assert.deepEqual(db.queries.filter((q) => q.collection === 'externalProjects'), [], 'the listings are not even read');
});

test('dark guard 1: only a document with enabled: true turns it on; anything else stays off', async () => {
  for (const switchDoc of [{ enabled: false }, { enabled: 'true' }, {}]) {
    fresh({ switchDoc });
    assert.equal(await featureEnabled('externalListings'), false, JSON.stringify(switchDoc));
  }
  fresh({ switchDoc: { enabled: true } });
  assert.equal(await featureEnabled('externalListings'), true);
  assert.equal((await listExternalProjects()).enabled, true);
});

// ---------------------------------------------------------------- guard 2: no source document, no fetch
function runDeps(database) {
  const w = { fetchCalls: 0, classifyCalls: 0 };
  w.deps = {
    db: database,
    fetchJson: async () => { w.fetchCalls += 1; throw new Error('the feed must not be touched'); },
    classify: async () => { w.classifyCalls += 1; return { ok: false, reason: 'unavailable' }; },
    now: () => NOW, owner: 'dark-test', log: () => {}, revalidate: () => {}, promptVersion: 'test', newId: () => 'run-1',
  };
  return w;
}

test('dark guard 2: with the switch on but externalSources/<id> missing, no fetch is made and nothing is written', async () => {
  fresh({ switchDoc: { enabled: true } });
  const w = runDeps(db);
  const summaries = await runDueSources(w.deps);
  assert.deepEqual(summaries.map((s) => [s.status, s.skipReason]), [['skipped', 'source-missing']]);
  assert.equal(w.fetchCalls, 0);
  assert.equal(w.classifyCalls, 0);
  assert.deepEqual(db.docs('externalProjects'), {});
  assert.deepEqual(db.docs('externalSources'), {});
});

test('dark guard 2: with the switch on but the source document enabled: false, no fetch is made and no listing is written', async () => {
  fresh({ switchDoc: { enabled: true }, source: { enabled: false, lease: null, failures: 0 } });
  const w = runDeps(db);
  const summaries = await runDueSources(w.deps);
  assert.deepEqual(summaries.map((s) => [s.status, s.skipReason]), [['skipped', 'disabled']]);
  assert.equal(w.fetchCalls, 0);
  assert.deepEqual(db.docs('externalProjects'), {});
});

// ---------------------------------------------------------------- guard 3: the scheduler route
test('dark guard 3: the ingest route answers 503 EXTERNAL_INGEST_NOT_CONFIGURED while EXTERNAL_INGEST_SCHEDULER_EMAIL is unset, and runs nothing', async () => {
  fresh({ switchDoc: { enabled: true }, source: storedSource() });
  for (const headers of [{}, { authorization: `Bearer ${SCHEDULER}` }]) {
    const response = await ingest.POST(new Request('https://example.com/api/maintenance/external-listings', { method: 'POST', headers }));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'EXTERNAL_INGEST_NOT_CONFIGURED' });
  }
  assert.equal(ingestRuns, 0);
});

// ---------------------------------------------------------------- guard 4: isolation
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Allowed importers, as paths under src/ (a trailing slash is a folder). Slice 3 adds the section, the card, the dialog and the copy
// module here (they import only types and the pure section and report helpers) and nowhere else; the READER has its own, narrower rule below.
const ALLOWED_AREAS = ['lib/external/', 'lib/db/external-projects.ts', 'app/api/external/', 'app/api/maintenance/external-listings/'];
const ALLOW_LIST = ['components/external-opportunities.tsx', 'components/external-project-card.tsx', 'components/external-report-dialog.tsx', 'components/external-opportunities-copy.ts', 'lib/mcp/tools/external.ts'];

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(['"`])([^'"`\n]+)\1/gm;

function resolveSpecifier(specifier, fromPath) {
  if (specifier.startsWith('@/')) return specifier.slice(2);
  if (specifier.startsWith('.')) return path.posix.normalize(path.posix.join(path.posix.dirname(fromPath), specifier));
  return null;
}
const isExternalTarget = (target) => target !== null && /^(lib\/external(\/|$)|lib\/db\/external-projects(\.[a-z]+)?$)/.test(target);
const isAllowedImporter = (file) => [...ALLOWED_AREAS, ...ALLOW_LIST].some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry));

/** files: [{ path: 'lib/x.ts' (under src/), content }]. Returns the offending 'path -> specifier' lines. */
function importersOfExternal(files, { only = () => true } = {}) {
  const found = [];
  for (const { path: file, content } of files) {
    if (!only(file)) continue;
    for (const match of content.matchAll(SPECIFIER)) {
      if (isExternalTarget(resolveSpecifier(match[2], file))) found.push(`${file} -> ${match[2]}`);
    }
  }
  return found;
}

function readSrc(dir = path.join(ROOT, 'src'), base = path.join(ROOT, 'src')) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...readSrc(full, base));
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) out.push({ path: path.relative(base, full).split(path.sep).join('/'), content: readFileSync(full, 'utf8') });
  }
  return out;
}

test('dark guard 4 (isolation): nothing outside the external areas and the allow-list imports the reader or src/lib/external/', () => {
  const files = readSrc();
  assert.ok(files.length > 100, 'the walk found the source tree');
  assert.ok(files.some((f) => f.path === 'lib/external/run.ts'), 'the walk sees the external library itself');
  assert.deepEqual(importersOfExternal(files, { only: (file) => !isAllowedImporter(file) }), []);
});

test('dark guard 4 (isolation): the allow-list is exactly the four slice 3 UI files and the MCP tool; workspace-home imports only the section', () => {
  assert.deepEqual([...ALLOW_LIST].sort(), ['components/external-opportunities-copy.ts', 'components/external-opportunities.tsx', 'components/external-project-card.tsx', 'components/external-report-dialog.tsx', 'lib/mcp/tools/external.ts']);
  const home = readFileSync(path.join(ROOT, 'src/components/workspace-home.tsx'), 'utf8');
  assert.deepEqual([...home.matchAll(/from '([^']*external[^']*)'/g)].map((m) => m[1]), ['./external-opportunities']);
});

test('dark guard 4 (isolation): the reader is imported by the report-free list route and the MCP tool only', () => {
  const importers = readSrc().filter(({ path: file, content }) => file !== 'lib/db/external-projects.ts' && [...content.matchAll(SPECIFIER)].some((m) => /(^|\/)db\/external-projects$/.test(m[2]) || /^lib\/db\/external-projects/.test(resolveSpecifier(m[2], file) ?? ''))).map((f) => f.path);
  assert.deepEqual(importers.sort(), ['app/api/external/projects/route.ts', 'lib/mcp/tools/external.ts']);
});

test('dark guard 4 (isolation): the safe fetch core and everything in src/lib/security stay free of src/lib/external', () => {
  const files = readSrc();
  const guarded = (file) => file === 'lib/imports/safe-fetch-core.ts' || file.startsWith('lib/security/');
  assert.ok(files.some((f) => f.path === 'lib/imports/safe-fetch-core.ts'));
  assert.ok(files.some((f) => f.path.startsWith('lib/security/')));
  assert.deepEqual(importersOfExternal(files, { only: guarded }), []);
});

test('the isolation scanner catches every import form, on fake file contents (it is not vacuous)', () => {
  const files = [
    { path: 'app/page.tsx', content: "import { listExternalProjects } from '@/lib/db/external-projects';" },
    { path: 'app/a/page.tsx', content: "import x from '@/lib/external/public';" },
    { path: 'components/Card.tsx', content: "import type { ExternalProject } from '../lib/external/types';" },
    { path: 'lib/seo/sitemap.ts', content: "import { r } from '../db/external-projects.ts';" },
    { path: 'lib/mcp/tools.ts', content: "const m = await import('@/lib/external/registry');" },
    { path: 'lib/mcp/other.ts', content: 'const m = require("../external/store");' },
    { path: 'lib/security/ops.ts', content: "export { x } from '../external/policy';\nimport '@/lib/external/server';" },
    { path: 'lib/clean.ts', content: "import { a } from '@/lib/db/projects';\nimport { b } from './externalish';\nconst s = '/api/external/report';" },
    { path: 'lib/external/run.ts', content: "import { a } from './policy.ts';" },
  ];
  const hits = importersOfExternal(files, { only: (file) => !isAllowedImporter(file) });
  assert.deepEqual(hits.map((h) => h.split(' -> ')[0]).sort(), ['app/a/page.tsx', 'app/page.tsx', 'components/Card.tsx', 'lib/mcp/other.ts', 'lib/mcp/tools.ts', 'lib/security/ops.ts', 'lib/security/ops.ts', 'lib/seo/sitemap.ts']);
  assert.equal(hits.some((h) => h.startsWith('lib/clean.ts')), false, 'a route path in a string, or a similarly named file, is not an import');
  assert.equal(importersOfExternal(files, { only: (file) => file.startsWith('lib/security/') }).length, 2);
});

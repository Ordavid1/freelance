import test from 'node:test';
import assert from 'node:assert/strict';
import { NextResponse } from 'next/server.js';
import { loadModule } from './helpers/load-ts.mjs';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { noHeadhunters } from './helpers/headhunter-stubs.mjs';

// `PUT /api/marketplace/projects` edits a published project: owner only, open only, same validation as create,
// and only the composer's fields change (never status, owner, counters, showcase markers or import provenance).

const owner = { uid: 'owner-1', name: 'Owner', email: 'owner@example.test' };
const base = { ownerUid: 'owner-1', status: 'open', title: 'Old title here', description: 'Old description that is long enough to pass.', category: 'כללי', budget: '₪1,000', deadline: 'גמיש', skills: ['Figma'], employmentType: 'freelance', proposals: 3, importSource: { provider: 'xplace', key: 'k' } };

function setup(user = owner) {
  const db = createFakeFirestore({ projects: {
    'p-open': { ...base },
    'p-closed': { ...base, status: 'closed' },
    'p-other': { ...base, ownerUid: 'owner-2' },
    'p-showcase': { ...base, sample: true, owner: { kind: 'ai-agent' } },
  } });
  const changed = [];
  const route = loadModule('src/app/api/marketplace/projects/route.ts', {
    stubs: {
      'next/server': { NextResponse },
      'node:crypto': { randomUUID: () => 'unused' },
      'firebase-admin/firestore': { FieldValue: { serverTimestamp: () => 'SERVER_TS' }, FieldPath: {} },
      'next/cache': { unstable_cache: (fn) => fn },
      '@/lib/auth/session': { getCurrentUser: async () => user, isSameOrigin: () => true },
      '@/lib/db/firestore': { firestore: () => db },
      '@/lib/security/rate-limit': { enforceActionLimit: async () => null },
      '@/lib/security/marketplace-policy': { accountWriteDenied: async () => null, assertContactAllowed: async () => {}, ContactUnavailable: class extends Error {} },
      '@/lib/imports/errors': loadModule('src/lib/imports/errors.ts'),
      '@/lib/projects/events': { onProjectPublished: () => {}, onProjectClosed: () => {}, onProjectChanged: (slug, record) => changed.push([slug, record.category]) },
      '@/lib/db/headhunters': noHeadhunters,
      '@/lib/db/projects': { listFeedProjects: async () => [], getOpenProject: async () => null, toPublicProject: (slug, record) => ({ slug, title: record.title, status: record.status }) },
    },
  });
  return { route, db, changed };
}
const edit = (route, body) => route.PUT(new Request('https://example.test/api/marketplace/projects', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'Content-Length': String(JSON.stringify(body).length) }, body: JSON.stringify(body) }));
const fields = { title: 'New and better title', description: 'A new description of the project, long enough to be valid.', category: 'פיתוח אתרים', budget: '₪2,000', deadline: 'חודש', skills: ['React'], employmentType: 'freelance' };

test('the owner edits an open project; only the composer fields change', async () => {
  const { route, db, changed } = setup();
  const response = await edit(route, { slug: 'p-open', ...fields, status: 'closed', ownerUid: 'attacker', sample: true, proposals: 0 });
  assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
  const stored = (await db.collection('projects').doc('p-open').get()).data();
  assert.equal(stored.title, fields.title);
  assert.equal(stored.category, fields.category);
  assert.equal(stored.status, 'open');
  assert.equal(stored.ownerUid, 'owner-1');
  assert.equal(stored.proposals, 3);
  assert.equal(stored.sample, undefined);
  assert.deepEqual(stored.importSource, base.importSource);
  // The category moved, so the old category page is announced as well as the new one.
  assert.deepEqual(changed, [['p-open', 'כללי'], ['p-open', 'פיתוח אתרים']]);
});

test('another account, a closed project and a showcase card cannot be edited', async () => {
  const { route, db } = setup();
  assert.equal((await edit(route, { slug: 'p-other', ...fields })).status, 404);
  assert.equal((await edit(route, { slug: 'p-showcase', ...fields })).status, 404);
  assert.equal((await edit(route, { slug: 'p-closed', ...fields })).status, 409);
  assert.equal((await edit(route, { slug: 'missing', ...fields })).status, 404);
  for (const slug of ['p-other', 'p-showcase', 'p-closed']) assert.equal((await db.collection('projects').doc(slug).get()).data().title, base.title);
});

test('an edit is validated like a new project', async () => {
  const { route } = setup();
  assert.equal((await edit(route, { slug: 'p-open', ...fields, title: '' })).status, 400);
  assert.equal((await edit(route, { slug: '../x', ...fields })).status, 400);
});

test('a signed-out caller is refused', async () => {
  const { route } = setup(null);
  assert.equal((await edit(route, { slug: 'p-open', ...fields })).status, 401);
});

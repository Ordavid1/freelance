// Ideas screen and votes (.claude/plans/04-12-26-Feature-Suggestions-Community-Votes.md): GET /api/feedback/ideas and
// PUT /api/feedback/ideas/{id}/vote end to end through the real policy layer, the two switches, the list and the vote transaction.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { Timestamp } from 'firebase-admin/firestore';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier === 'next/server' || specifier === 'next/headers') return next(specifier + '.js', context);
  return next(specifier, context);
} });

let db; let viewer = null;
const firestore = () => db;
await mock.module('../src/lib/db/firestore.ts', { namedExports: { firestore } });
await mock.module('../src/lib/auth/session.ts', { namedExports: { getCurrentUser: async () => viewer, isSameOrigin: (request) => request.headers.get('origin') === 'https://example.com' } });
await mock.module('next/headers.js', { namedExports: { cookies: async () => ({ get: () => undefined }) } });
const { GET } = await import('../src/app/api/feedback/ideas/route.ts');
const { PUT } = await import('../src/app/api/feedback/ideas/[id]/vote/route.ts');
const { GET: supportGet } = await import('../src/app/api/support/route.ts');
const votes = await import('../src/lib/feedback/votes.ts');
const service = await import('../src/lib/feedback/service.ts');
const { resetRuntimeSwitchCache } = await import('../src/lib/security/runtime-switch.ts');
const { resetBurstLimits } = await import('../src/lib/security/burst-limit.ts');

const ITEM = 'itemAAAAAAAAAAAAAAAA';
const item = (patch = {}) => ({
  title: { he: 'סינון לפי תקציב', en: 'Filter by budget' }, summary: { he: 'לסנן פרויקטים לפי טווח תקציב.', en: 'Filter projects by budget range.' },
  category: 'search', status: 'proposed', effort: { size: 'M', rationale: 'private', areas: ['search'], estimatedBy: 'claude', at: 1 },
  demand: { total: 2, members: 1, lastAt: 1 }, risk: ['legal'], createdAt: 1000, updatedAt: 5000, ...patch,
});
function setup({ feedback = true, votesOn = true, backlog = { [ITEM]: item() }, seed = {} } = {}) {
  db = createFakeFirestore({
    runtimeSwitches: { ...(feedback ? { feedback: { enabled: true } } : {}), ...(votesOn ? { feedbackVotes: { enabled: true } } : {}) },
    productBacklog: backlog, ...seed,
  });
  viewer = null; resetRuntimeSwitchCache(); resetBurstLimits(); votes.resetIdeasCache();
}
const user = (uid = 'user-a') => { viewer = { uid, email: `${uid}@example.net`, name: uid }; };
const freshBudgets = async () => { for (const id of Object.keys(db.docs('securityRateLimits'))) await db.collection('securityRateLimits').doc(id).delete(); };
const list = async () => { await freshBudgets(); return GET(new Request('https://example.com/api/feedback/ideas', { headers: { origin: 'https://example.com' } })); };
const vote = async (id, body, { raw } = {}) => {
  await freshBudgets();
  return PUT(new Request(`https://example.com/api/feedback/ideas/${id}/vote`, { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'https://example.com' }, body: raw ?? JSON.stringify(body) }));
};
const backlog = () => db.docs('productBacklog');
const voteDocs = () => db.docs('productBacklogVotes');

test('both switches gate both endpoints: either one off answers 503 FEATURE_OFF and nothing is read or written', async () => {
  for (const flags of [{ feedback: false }, { votesOn: false }, { feedback: false, votesOn: false }]) {
    setup(flags); user();
    for (const response of [await list(), await vote(ITEM, { supported: true })]) {
      assert.equal(response.status, 503);
      assert.equal((await response.json()).code, 'FEATURE_OFF');
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
    }
    assert.deepEqual(voteDocs(), {});
  }
});

test('GET /api/support reports feedbackVotes only when both switches are on', async () => {
  const flag = async (flags) => { setup(flags); return (await (await supportGet(new Request('https://example.com/api/support'))).json()); };
  assert.equal((await flag({})).feedbackVotes, true);
  assert.equal((await flag({ votesOn: false })).feedbackVotes, false);
  const noFeedback = await flag({ feedback: false });
  assert.equal(noFeedback.feedbackVotes, false); assert.equal(noFeedback.feedback, false);
});

test('the list keeps only open, sized, visible items with Hebrew text', async () => {
  const backlog = {
    ok1: item({ status: 'candidate' }), ok2: item({ status: 'approved' }), ok3: item({ status: 'building' }),
    shipped: item({ status: 'shipped' }), declined: item({ status: 'declined' }), parked: item({ status: 'parked' }),
    unsized: item({ effort: undefined }), blankSize: item({ effort: { size: '  ' } }),
    hidden: item({ hidden: true }), hiddenFalse: item({ hidden: false }),
    noHeTitle: item({ title: { he: '  ', en: 'x' } }), noHeSummary: item({ summary: { en: 'x' } }), noStatus: item({ status: undefined }),
  };
  setup({ backlog });
  const body = await (await list()).json();
  assert.deepEqual(body.ideas.map((idea) => idea.id).sort(), ['hiddenFalse', 'ok1', 'ok2', 'ok3']);
  assert.equal(body.ideas.find((idea) => idea.id === 'ok1').stage, 'open');
  assert.equal(body.ideas.find((idea) => idea.id === 'ok2').stage, 'approved');
  assert.equal(body.ideas.find((idea) => idea.id === 'ok3').stage, 'building');
});

test('order: votes, then demand, then newest (Timestamp or number); capped at 30; counts are clean integers', async () => {
  setup({ backlog: {
    few: item({ votes: { total: 1 } }), many: item({ votes: { total: 5 } }), none: item({ demand: { total: 0 }, createdAt: 10 }),
    demandHigh: item({ demand: { total: 9 }, createdAt: 1 }),
    newTs: item({ demand: { total: 4 }, createdAt: Timestamp.fromMillis(9000) }), oldNum: item({ demand: { total: 4 }, createdAt: 2000 }),
    bad: item({ votes: { total: -3 }, demand: { total: 0 }, createdAt: 5 }),
  } });
  const ideas = (await (await list()).json()).ideas;
  assert.deepEqual(ideas.map((idea) => idea.id), ['many', 'few', 'demandHigh', 'newTs', 'oldNum', 'none', 'bad']);
  assert.equal(ideas.find((idea) => idea.id === 'bad').votes, 0);
  const crowd = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`c${i}`, item({ votes: { total: i } })]));
  setup({ backlog: crowd });
  const capped = (await (await list()).json()).ideas;
  assert.equal(capped.length, 30);
  assert.equal(capped[0].id, 'c39'); assert.equal(capped.at(-1).id, 'c10');
});

test('each idea has exactly the public keys: no effort, risk, demand, category, English text or timestamps', async () => {
  setup({ backlog: { a: item({ votes: { total: 3, members: 1, lastAt: 1 }, hidden: false, pr: 'x', approval: 'y' }) } });
  const body = await (await list()).json();
  assert.deepEqual(Object.keys(body).sort(), ['ideas', 'signedIn']);
  assert.deepEqual(Object.keys(body.ideas[0]).sort(), ['id', 'stage', 'summary', 'supported', 'title', 'votes']);
  assert.deepEqual(body.ideas[0], { id: 'a', title: 'סינון לפי תקציב', summary: 'לסנן פרויקטים לפי טווח תקציב.', votes: 3, supported: false, stage: 'open' });
  const text = JSON.stringify(body);
  for (const secret of ['Filter by budget', 'effort', 'legal', 'rationale', 'demand']) assert.equal(text.includes(secret), false, secret);
});

test('a guest sees the list with signedIn false and no supported flag', async () => {
  setup({ seed: { productBacklogVotes: { whatever: { itemId: ITEM, kind: 'account', at: 1 } } } });
  const body = await (await list()).json();
  assert.equal(body.signedIn, false);
  assert.deepEqual(body.ideas.map((idea) => idea.supported), [false]);
});

test('a signed-in viewer gets their own supported flags with one getAll, and other accounts\' votes do not count', async () => {
  setup({ backlog: { a: item({ votes: { total: 2 } }), b: item({ votes: { total: 1 } }) } });
  user('user-a');
  assert.equal((await vote('a', { supported: true })).status, 200);
  user('user-b');
  assert.equal((await vote('b', { supported: true })).status, 200);
  const getAll = mock.method(db, 'getAll');
  user('user-a');
  const body = await (await list()).json();
  assert.equal(body.signedIn, true);
  assert.deepEqual(Object.fromEntries(body.ideas.map((idea) => [idea.id, idea.supported])), { a: true, b: false });
  assert.equal(getAll.mock.calls.length, 1);
  assert.equal(getAll.mock.calls[0].arguments.length, 2);
  setup({ backlog: {} }); user();
  const empty = mock.method(db, 'getAll');
  assert.deepEqual(await (await list()).json(), { ideas: [], signedIn: true });
  assert.equal(empty.mock.calls.length, 0, 'no vote read for an empty list');
});

test('the shared list is cached for 30 seconds and a vote refreshes it', async () => {
  setup(); user();
  assert.equal((await (await list()).json()).ideas[0].votes, 0);
  await db.collection('productBacklog').doc(ITEM).update({ hidden: true });
  assert.equal((await (await list()).json()).ideas.length, 1, 'served from the cache');
  votes.resetIdeasCache();
  assert.equal((await (await list()).json()).ideas.length, 0);
  await db.collection('productBacklog').doc(ITEM).update({ hidden: false });
  assert.equal((await (await list()).json()).ideas.length, 0, 'the empty list is cached too');
  votes.resetIdeasCache();
  assert.equal((await (await list()).json()).ideas[0].votes, 0);
  assert.equal((await vote(ITEM, { supported: true })).status, 200);
  assert.equal((await (await list()).json()).ideas[0].votes, 1, 'the write invalidated the cache');
});

test('a guest vote is refused with 401 and the sign-in copy', async () => {
  setup();
  const response = await vote(ITEM, { supported: true });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, 'יש להתחבר כדי לתמוך ברעיון.');
  assert.deepEqual(voteDocs(), {});
});

test('a restricted or suspended account cannot vote; an active one can', async () => {
  for (const state of ['restricted', 'suspended']) {
    setup({ seed: { accountSecurity: { 'user-x': { state } } } }); user('user-x');
    const response = await vote(ITEM, { supported: true });
    assert.equal(response.status, 403, state);
    assert.equal((await response.json()).code, 'ACCOUNT_RESTRICTED');
    assert.deepEqual(voteDocs(), {});
  }
  setup({ seed: { accountSecurity: { 'user-ok': { state: 'active' } } } }); user('user-ok');
  assert.equal((await vote(ITEM, { supported: true })).status, 200);
});

test('a wrong origin is refused', async () => {
  setup(); user();
  const response = await PUT(new Request(`https://example.com/api/feedback/ideas/${ITEM}/vote`, { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{"supported":true}' }));
  assert.equal(response.status, 403);
  assert.deepEqual(voteDocs(), {});
});

test('the body must be exactly { supported: boolean }: anything else is 400 INVALID and writes nothing', async () => {
  setup(); user();
  const bodies = [{}, { supported: 'true' }, { supported: 1 }, { supported: null }, { supported: true, extra: 1 }, { support: true }, [true]];
  for (const body of bodies) {
    const response = await vote(ITEM, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).code, 'INVALID');
  }
  for (const raw of ['not json', '', 'null', '"x"']) assert.equal((await vote(ITEM, null, { raw })).status, 400, raw);
  assert.deepEqual(voteDocs(), {});
  assert.equal(backlog()[ITEM].votes, undefined);
});

test('a bad id, an unknown item and a hidden, unsized or closed item are all 404 NOT_FOUND', async () => {
  setup({ backlog: { hid: item({ hidden: true }), uns: item({ effort: undefined }), done: item({ status: 'shipped' }), park: item({ status: 'parked' }), [ITEM]: item() } }); user();
  for (const id of ['missing000000000000', 'hid', 'uns', 'done', 'park', 'bad-id', 'a.b', 'x'.repeat(65), '%E0%A4%A']) {
    const response = await vote(id, { supported: true });
    assert.equal(response.status, 404, id);
    assert.equal((await response.json()).code, 'NOT_FOUND');
  }
  assert.deepEqual(voteDocs(), {});
  assert.equal(backlog().hid.votes, undefined);
});

test('vote, repeat, unvote and unvote when absent: counters move once and never go below zero', async () => {
  setup(); user();
  const ok = async (supported) => { const response = await vote(ITEM, { supported }); assert.equal(response.status, 200); return response.json(); };
  assert.deepEqual(await ok(false), { id: ITEM, supported: false, votes: 0 });
  assert.equal(db.writes.filter((write) => write.collection === 'productBacklogVotes').length, 0, 'unvote when absent writes nothing');
  assert.deepEqual(await ok(true), { id: ITEM, supported: true, votes: 1 });
  const backlogWrites = () => db.writes.filter((write) => write.collection.startsWith('productBacklog')).length;
  const writes = backlogWrites();
  assert.deepEqual(await ok(true), { id: ITEM, supported: true, votes: 1 });
  assert.equal(backlogWrites(), writes, 'repeat is a no-op');
  assert.equal(backlog()[ITEM].votes.total, 1);
  assert.deepEqual(await ok(false), { id: ITEM, supported: false, votes: 0 });
  assert.deepEqual(voteDocs(), {});
  assert.equal(backlog()[ITEM].votes.total, 0);
  assert.equal(backlog()[ITEM].votes.members, 0);
});

test('two accounts add up; one account counts once; demand and updatedAt are untouched', async () => {
  setup();
  const before = structuredClone({ demand: backlog()[ITEM].demand, updatedAt: backlog()[ITEM].updatedAt, createdAt: backlog()[ITEM].createdAt });
  user('user-a'); await vote(ITEM, { supported: true }); await vote(ITEM, { supported: true });
  user('user-b'); await vote(ITEM, { supported: true });
  assert.equal(backlog()[ITEM].votes.total, 2);
  assert.equal(Object.keys(voteDocs()).length, 2);
  user('user-a'); await vote(ITEM, { supported: false });
  assert.equal(backlog()[ITEM].votes.total, 1);
  assert.deepEqual({ demand: backlog()[ITEM].demand, updatedAt: backlog()[ITEM].updatedAt, createdAt: backlog()[ITEM].createdAt }, before);
  const updates = db.writes.filter((write) => write.collection === 'productBacklog');
  for (const write of updates) assert.deepEqual(Object.keys(write.data), ['votes'], 'only the votes map is written on the item');
});

test('the vote document has the plan fields and no account identity', async () => {
  setup(); user('user-secret-uid');
  await vote(ITEM, { supported: true });
  const [[id, doc]] = Object.entries(voteDocs());
  assert.deepEqual(Object.keys(doc).sort(), ['at', 'itemId', 'kind']);
  assert.equal(doc.itemId, ITEM); assert.equal(doc.kind, 'account'); assert.ok(doc.at && typeof doc.at === 'object', 'a Firestore Timestamp, like votes.lastAt (the fake store clones it to a plain object)');
  assert.equal(id, votes.voteId(ITEM, 'user-secret-uid'));
  assert.match(id, /^[a-f0-9]{64}$/);
  const text = JSON.stringify([id, doc, backlog()[ITEM].votes]);
  assert.equal(text.includes('user-secret-uid'), false);
  assert.equal(text.includes('@'), false, 'no email address');
  assert.notEqual(votes.voteId('other', 'user-secret-uid'), id, 'the id is per item');
});

test('members are counted apart: active trial, paid and legacy are members; preview, expired and no record are accounts', async () => {
  const now = Date.now();
  const memberships = {
    // Stored dates are Timestamps, as the membership code writes them.
    trial: { state: 'trial', trialStartedAt: Timestamp.fromMillis(now - 1000), trialEndsAt: Timestamp.fromMillis(now + 86_400_000) }, paid: { state: 'preview', paidUntil: Timestamp.fromMillis(now + 86_400_000) },
    legacy: { state: 'legacy' }, preview: { state: 'preview' }, expired: { state: 'trial', trialStartedAt: Timestamp.fromMillis(now - 9000), trialEndsAt: Timestamp.fromMillis(now - 1000) },
  };
  setup({ seed: { memberships } });
  for (const uid of [...Object.keys(memberships), 'norecord']) { user(uid); assert.equal((await vote(ITEM, { supported: true })).status, 200); }
  assert.equal(backlog()[ITEM].votes.total, 6);
  assert.equal(backlog()[ITEM].votes.members, 3);
  const kinds = Object.fromEntries(Object.keys(memberships).concat('norecord').map((uid) => [uid, voteDocs()[votes.voteId(ITEM, uid)].kind]));
  assert.deepEqual(kinds, { trial: 'member', paid: 'member', legacy: 'member', preview: 'account', expired: 'account', norecord: 'account' });
  assert.equal(db.docs('memberships').norecord, undefined, 'classifying never writes a membership');
});

test('an unvote uses the stored kind, whatever the membership is now', async () => {
  const now = Date.now();
  setup({ seed: { memberships: { m: { state: 'legacy' }, a: { state: 'preview' } } } });
  user('m'); await vote(ITEM, { supported: true });
  user('a'); await vote(ITEM, { supported: true });
  assert.deepEqual([backlog()[ITEM].votes.total, backlog()[ITEM].votes.members], [2, 1]);
  // The member's membership ended and the other account became a member in the meantime.
  await db.collection('memberships').doc('m').set({ state: 'preview' });
  await db.collection('memberships').doc('a').set({ state: 'trial', trialStartedAt: now - 1000, trialEndsAt: now + 86_400_000 });
  user('a'); await vote(ITEM, { supported: false });
  assert.deepEqual([backlog()[ITEM].votes.total, backlog()[ITEM].votes.members], [1, 1], 'a stored account vote leaves members alone');
  user('m'); await vote(ITEM, { supported: false });
  assert.deepEqual([backlog()[ITEM].votes.total, backlog()[ITEM].votes.members], [0, 0], 'a stored member vote decrements members');
});

test('a corrupt counter never goes negative', async () => {
  setup({ backlog: { [ITEM]: item({ votes: { total: 0, members: 0 } }) }, seed: { productBacklogVotes: { [votes.voteId(ITEM, 'user-a')]: { itemId: ITEM, kind: 'member', at: 1 } } } });
  user('user-a');
  assert.equal((await (await vote(ITEM, { supported: false })).json()).votes, 0);
  assert.deepEqual([backlog()[ITEM].votes.total, backlog()[ITEM].votes.members], [0, 0]);
});

test('erasure deletes the account\'s vote documents only, keeps counters, and still returns { suggestions }', async () => {
  setup({ backlog: { a: item(), b: item({ status: 'approved' }) } });
  user('user-gone'); await vote('a', { supported: true }); await vote('b', { supported: true });
  user('user-stays'); await vote('a', { supported: true });
  assert.equal(Object.keys(voteDocs()).length, 3);
  assert.deepEqual(await service.eraseAccountFeedback('user-gone'), { suggestions: 0 });
  assert.deepEqual(Object.keys(voteDocs()), [votes.voteId('a', 'user-stays')]);
  assert.equal(backlog().a.votes.total, 2, 'counters stay, like demand');
  user('user-gone');
  assert.equal((await (await list()).json()).ideas.every((idea) => !idea.supported), true);
});

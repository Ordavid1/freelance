import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/load-ts.mjs';
import { createFakeFirestore, DELETE_FIELD } from './helpers/fake-firestore.mjs';

// The operator's review notice: queued in the transaction of every write that requests a page, sent by the headhunter outbox.

const plain = (value) => JSON.parse(JSON.stringify(value));
const COLLECTION = 'headhunterMailOutbox';
const FIRESTORE = { FieldValue: { serverTimestamp: () => 'SERVER_TS', delete: () => DELETE_FIELD }, FieldPath: {} };
const baseEnv = { SITE_INDEXABLE: 'true', NEXT_PUBLIC_SITE_URL: 'https://freelance-place.com', RESEND_API_KEY: 're_x', SUPPORT_FROM_EMAIL: 'Freelance Place <support@freelance-place.com>' };

const record = (extra = {}) => ({ ownerUid: 'u1', status: 'approved', displayName: 'אופק גיוס', handle: 'ofek-hr', kind: 'agency', contact: { email: 'jobs@ofek.example' }, counters: { published: 12 }, eligibleAt: 1, version: 1, ...extra });
const input = (extra = {}) => ({ displayName: 'אופק גיוס', kind: 'agency', contact: { email: 'jobs@ofek.example' }, ...extra });
const project = (index) => ({ ownerUid: 'u1', status: 'open', title: `Project number ${index}`, description: `A long enough description for project ${index}. `.repeat(3) });

function loadStore(seed = {}) {
  const db = createFakeFirestore(seed);
  const store = loadModule('src/lib/headhunters/store.ts', { env: baseEnv, stubs: { 'firebase-admin/firestore': FIRESTORE } });
  return { db, store };
}
const handles = () => ({ 'ofek-hr': { handle: 'ofek-hr', ownerUid: 'u1', state: 'active', skeleton: 'ofekhr' } });
const jobs = (db) => Object.entries(db.docs(COLLECTION));
const notice = (job) => ({ kind: job.kind, uid: job.uid, handle: job.handle, displayName: job.displayName, status: job.status, reason: job.reason, fastTrack: job.fastTrack, state: job.state, attempts: job.attempts, leaseUntil: job.leaseUntil });
const expected = (extra) => ({ kind: 'review-request', uid: 'u1', handle: 'ofek-hr', displayName: 'אופק גיוס', status: 'pending', reason: undefined, fastTrack: false, state: 'pending', attempts: 0, leaseUntil: 0, ...extra });
function onlyJob(w, id) {
  assert.equal(jobs(w.db).length, 1);
  const [jobId, job] = jobs(w.db)[0];
  assert.equal(id, jobId);
  assert.equal(typeof job.nextAt, 'number');
  return job;
}

test('apply: a new application queues one notice, for a draft and for a fast-track review request', async () => {
  for (const [fastTrack, status] of [[false, 'draft'], [true, 'pending']]) {
    const w = loadStore();
    const result = await w.store.applyAsHeadhunter(w.db, 'u1', input(fastTrack ? { fastTrack } : {}), 'ofek-hr', []);
    assert.deepEqual(plain(notice(onlyJob(w, result.reviewJobId))), plain(expected({ status, reason: 'new', fastTrack })));
    assert.equal(onlyJob(w, result.reviewJobId).contact, undefined);
  }
});

test('apply: a refused application queues nothing', async () => {
  const w = loadStore({ headhunters: { u1: record() } });
  assert.equal((await w.store.applyAsHeadhunter(w.db, 'u1', input(), 'other-name', [])).ok, false);
  assert.equal(jobs(w.db).length, 0);
});

test('update: an eligible draft saved again and an approved name change queue a notice; other saves do not', async () => {
  const draft = loadStore({ headhunters: { u1: record({ status: 'draft' }) } });
  const resubmitted = await draft.store.updateHeadhunter(draft.db, 'u1', input());
  assert.deepEqual(plain(notice(onlyJob(draft, resubmitted.reviewJobId))), plain(expected({})));

  const renamed = loadStore({ headhunters: { u1: record() } });
  const changed = await renamed.store.updateHeadhunter(renamed.db, 'u1', input({ displayName: 'שם חדש' }));
  assert.deepEqual(plain(notice(onlyJob(renamed, changed.reviewJobId))), plain(expected({ displayName: 'שם חדש', reason: 'display-name-changed' })));

  for (const [seed, next] of [[{ status: 'pending' }, input({ displayName: 'שם חדש' })], [{ status: 'approved' }, input({ city: 'חיפה' })], [{ status: 'draft', eligibleAt: undefined }, input()]]) {
    const w = loadStore({ headhunters: { u1: record(seed) } });
    const result = await w.store.updateHeadhunter(w.db, 'u1', next);
    assert.equal(result.ok, true);
    assert.equal(result.reviewJobId, undefined);
    assert.equal(jobs(w.db).length, 0, JSON.stringify(seed));
  }
});

test('counter: reaching the threshold queues one notice and the next project none', async () => {
  const w = loadStore({ headhunters: { u1: record({ status: 'draft', eligibleAt: undefined, counters: { published: 9 } }) } });
  const create = (index) => w.db.runTransaction(async (tx) => w.store.applyProjectCreated(tx, await w.store.readHeadhunterForCounter(tx, w.db, 'u1'), project(index)));
  const first = await create(10);
  assert.deepEqual(plain(notice(onlyJob(w, first.reviewJobId))), plain(expected({})));
  const second = await create(11);
  assert.equal(second.reviewJobId, undefined);
  assert.equal(jobs(w.db).length, 1);
});

test('rename: a flagged handle on an approved record queues a notice; otherwise nothing', async () => {
  const flagged = loadStore({ headhunters: { u1: record() }, handles: handles() });
  const result = await flagged.store.renameHandle(flagged.db, 'u1', 'new-name', ['lookalike:brand']);
  assert.deepEqual(plain(notice(onlyJob(flagged, result.reviewJobId))), plain(expected({ handle: 'new-name', reason: 'flagged-handle' })));
  for (const [status, flags] of [['approved', []], ['pending', ['lookalike:brand']]]) {
    const w = loadStore({ headhunters: { u1: record({ status }) }, handles: handles() });
    assert.equal((await w.store.renameHandle(w.db, 'u1', 'new-name', flags)).ok, true);
    assert.equal(jobs(w.db).length, 0);
  }
});

// ---- outbox ---------------------------------------------------------------------------------

function loadOutbox({ env = {}, send } = {}) {
  const db = createFakeFirestore();
  const sent = [];
  const log = [];
  const module = loadModule('src/lib/notifications/headhunter-outbox.ts', {
    env: { ...baseEnv, ...env },
    globals: { console: { ...console, info: (line) => log.push(line), error: (line) => log.push(line) } },
    stubs: {
      'firebase-admin/firestore': FIRESTORE,
      'next/server': { after() {} },
      '@/lib/db/firestore': { firestore: () => db },
      '@/lib/auth/firebase-admin': { adminAuth: () => ({ getUser: async () => { throw new Error('the owner is never looked up'); } }) },
      resend: { Resend: class { emails = { send: async (payload, options) => { sent.push({ payload, options }); return send ? send() : { data: { id: 'm1' } }; } }; } },
    },
  });
  return { db, module, sent, log };
}
const seed = (w, extra = {}) => w.db.collection(COLLECTION).doc('job-1').set({ kind: 'review-request', uid: 'u1', handle: 'ofek-hr', displayName: 'אופק <b>גיוס</b>', status: 'pending', reason: 'new', fastTrack: true, state: 'pending', attempts: 0, nextAt: 0, leaseUntil: 0, ...extra });

test('notice mail: recipients from the environment, normalised and deduplicated, invalid ones dropped without logging them', async () => {
  const w = loadOutbox({ env: { HEADHUNTER_REVIEW_NOTIFY_EMAILS: ' Ops@Example.com, bad-address,ops@example.com,two@example.com,' } });
  await seed(w);
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'done');
  const { payload, options } = w.sent[0];
  assert.deepEqual(plain(payload.to), ['ops@example.com', 'two@example.com']);
  assert.equal(options.idempotencyKey, 'headhunter-review/job-1');
  assert.ok(w.log.some((line) => /headhunter_review_recipients_invalid/.test(line)));
  assert.ok(w.log.some((line) => /headhunter_review_mail_sent/.test(line)));
  assert.doesNotMatch(w.log.join(''), /@|bad-address|ofek|גיוס/);
});

test('notice mail: falls back to the support inbox when nothing valid is listed', async () => {
  for (const [env, to] of [[{}, 'customer@freelance-place.com'], [{ SUPPORT_INBOX_EMAIL: 'Owner@Example.com' }, 'owner@example.com'], [{ HEADHUNTER_REVIEW_NOTIFY_EMAILS: 'nope' }, 'customer@freelance-place.com']]) {
    const w = loadOutbox({ env });
    await seed(w);
    await w.module.processHeadhunterMailJob('job-1');
    assert.deepEqual(plain(w.sent[0].payload.to), [to]);
  }
});

test('notice mail: a failure is retried under the same key to the same recipients, with its own log event', async () => {
  let fail = true;
  const w = loadOutbox({ send: () => (fail ? { error: { message: 'rate' } } : { data: { id: 'm1' } }) });
  await seed(w);
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'retry');
  assert.ok(w.log.some((line) => /headhunter_review_mail_failed/.test(line)));
  w.db.docs(COLLECTION)['job-1'].nextAt = 0;
  fail = false;
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'done');
  assert.deepEqual(plain(w.sent[1].payload.to), plain(w.sent[0].payload.to));
  assert.equal(w.sent[1].options.idempotencyKey, w.sent[0].options.idempotencyKey);
});

test('notice mail: content by status, escaped, with the review commands and no owner contact details', () => {
  const mail = loadModule('src/lib/headhunters/mail.ts', { env: baseEnv });
  const base = { uid: 'u1', handle: 'ofek-hr', displayName: 'אופק <b>גיוס</b>', fastTrack: false, reason: 'new' };
  const pending = mail.buildReviewRequestMail({ ...base, status: 'pending' });
  assert.match(pending.subject, /^בקשה חדשה לעמוד סוכנות: /);
  assert.match(pending.text, /scripts\/headhunters\/review\.ts --project <gcp-project-id> --uid u1 --action approve/);
  assert.match(pending.text, /--commit --actor <name>/);
  assert.match(pending.text, /https:\/\/freelance-place\.com\/ofek-hr/);
  assert.match(pending.html, /dir="rtl"/);
  assert.doesNotMatch(pending.html, /<b>/);
  const draft = mail.buildReviewRequestMail({ ...base, status: 'draft', reason: 'something-else' });
  assert.match(draft.subject, /טיוטה/);
  assert.match(draft.text, /ל־10 פרויקטים/);
  assert.doesNotMatch(draft.text, /סיבה:|freelance-place\.com\/ofek-hr|--action approve/);
});

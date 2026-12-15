import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/load-ts.mjs';
import { createFakeFirestore, DELETE_FIELD } from './helpers/fake-firestore.mjs';

// The headhunter decision-mail outbox: decideHeadhunter queues the job in its own transaction, the outbox sends it
// (account + minisite address, idempotent, retried with backoff), and the notifications dispatcher drains it.

const plain = (value) => JSON.parse(JSON.stringify(value));
const COLLECTION = 'headhunterMailOutbox';
const FIRESTORE = { FieldValue: { serverTimestamp: () => 'SERVER_TS', delete: () => DELETE_FIELD }, FieldPath: {} };
const baseEnv = { SITE_INDEXABLE: 'true', NEXT_PUBLIC_SITE_URL: 'https://freelance-place.com', RESEND_API_KEY: 're_x', SUPPORT_FROM_EMAIL: 'Freelance Place <support@freelance-place.com>' };
const record = (extra = {}) => ({ ownerUid: 'u1', status: 'pending', fastTrack: true, displayName: 'אופק גיוס', handle: 'ofek-hr', kind: 'agency', contact: { email: 'Jobs@Ofek.example' }, counters: { published: 3 }, version: 1, ...extra });

// ---- store: the job is queued in the decision's transaction ----------------------------------

function loadStore(seed) {
  const db = createFakeFirestore(seed);
  const store = loadModule('src/lib/headhunters/store.ts', { env: baseEnv, stubs: { 'firebase-admin/firestore': FIRESTORE } });
  return { db, store };
}
const decide = ({ db, store }, action, reason) => store.decideHeadhunter(db, { uid: 'u1', action, ...(reason ? { reason } : {}), actor: 'script:test', via: 'script' });
const jobs = (db) => db.docs(COLLECTION);

test('store: approve, reject and request-changes queue one job keyed by the audit entry, in the same transaction', async () => {
  for (const [action, status, reason] of [['approve', 'pending'], ['reject', 'pending', 'no good'], ['request-changes', 'pending', 'fix it']]) {
    const w = loadStore({ headhunters: { u1: record({ status }) } });
    const result = await decide(w, action, reason);
    assert.equal(result.ok, true, action);
    const [id, job] = Object.entries(jobs(w.db))[0];
    assert.equal(result.mailJobId, id);
    assert.ok(id in w.db.docs('securityAuditEvents'), 'job id = audit entry id');
    assert.deepEqual({ uid: job.uid, action: job.action, handle: job.handle, displayName: job.displayName, state: job.state, attempts: job.attempts, leaseUntil: job.leaseUntil }, { uid: 'u1', action, handle: 'ofek-hr', displayName: 'אופק גיוס', state: 'pending', attempts: 0, leaseUntil: 0 });
    assert.equal(typeof job.nextAt, 'number');
    assert.equal(job.reason, reason);
    assert.equal(job.contact, undefined, 'addresses are read at send time, not copied');
    const commit = w.db.writes.filter((write) => write.collection === COLLECTION || write.collection === 'securityAuditEvents');
    assert.equal(commit.length, 2);
  }
});

test('store: trial flag follows fast-track and eligibility; suspend and reinstate queue nothing', async () => {
  const trial = loadStore({ headhunters: { u1: record() } });
  await decide(trial, 'approve');
  assert.equal(Object.values(jobs(trial.db))[0].trial, true);
  const eligible = loadStore({ headhunters: { u1: record({ eligibleAt: 1 }) } });
  await decide(eligible, 'approve');
  assert.equal('trial' in Object.values(jobs(eligible.db))[0], false);
  const suspend = loadStore({ headhunters: { u1: record({ status: 'approved', approvedAt: 1 }) } });
  const suspended = await decide(suspend, 'suspend', 'abuse');
  assert.equal(suspended.ok, true);
  assert.equal(suspended.mailJobId, undefined);
  const reinstate = loadStore({ headhunters: { u1: record({ status: 'suspended', approvedAt: 1 }) } });
  assert.equal((await decide(reinstate, 'reinstate')).ok, true);
  assert.equal(Object.keys(jobs(suspend.db)).length + Object.keys(jobs(reinstate.db)).length, 0);
});

test('store: a refused decision queues nothing', async () => {
  const w = loadStore({ headhunters: { u1: record({ status: 'rejected' }) } });
  assert.equal((await decide(w, 'approve')).ok, false);
  assert.equal(Object.keys(jobs(w.db)).length, 0);
});

// ---- outbox ---------------------------------------------------------------------------------

function loadOutbox({ identity = { email: 'Owner@Example.com', emailVerified: true, disabled: false }, authError = null, contact = 'jobs@ofek.example', env = {}, send } = {}) {
  const db = createFakeFirestore({ headhunters: { u1: record({ contact: contact === null ? {} : { email: contact } }) } });
  const sent = [];
  const kicks = [];
  const log = { info: [], error: [] };
  const module = loadModule('src/lib/notifications/headhunter-outbox.ts', {
    env: { ...baseEnv, ...env },
    globals: { console: { ...console, info: (line) => log.info.push(line), error: (line) => log.error.push(line) } },
    stubs: {
      'firebase-admin/firestore': FIRESTORE,
      'next/server': { after: (task) => { kicks.push(task); } },
      '@/lib/db/firestore': { firestore: () => db },
      '@/lib/auth/firebase-admin': { adminAuth: () => ({ getUser: async () => { if (authError) throw authError; return identity; } }) },
      '@/lib/support/config': { mailbox: (value) => (/@/.test(value) ? value : null) },
      resend: { Resend: class { emails = { send: async (payload, options) => { if (send) return send(payload, options); sent.push({ payload, options }); return { data: { id: 'm1' } }; } }; } },
    },
  });
  return { db, module, sent, kicks, log };
}
function seedJob(w, id = 'job-1', extra = {}) {
  w.db.docs(COLLECTION)[id] = undefined;
  return w.db.collection(COLLECTION).doc(id).set({ uid: 'u1', action: 'approve', handle: 'ofek-hr', displayName: 'אופק גיוס', state: 'pending', attempts: 0, nextAt: 0, leaseUntil: 0, ...extra });
}

test('outbox: one mail to the account and the minisite address, deduplicated, with an idempotency key', async () => {
  const w = loadOutbox();
  await seedJob(w);
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'done');
  assert.equal(w.sent.length, 1);
  assert.deepEqual(plain(w.sent[0].payload.to), ['owner@example.com', 'jobs@ofek.example']);
  assert.equal(w.sent[0].payload.from, 'Freelance Place <support@freelance-place.com>');
  assert.match(w.sent[0].payload.text, /https:\/\/freelance-place\.com\/ofek-hr/);
  assert.equal(w.sent[0].options.idempotencyKey, 'headhunter-decision/job-1');
  const job = w.db.docs(COLLECTION)['job-1'];
  assert.equal(job.state, 'done');
  assert.equal('nextAt' in job, false);
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'skipped', 'a done job is never sent again');
  assert.equal(w.sent.length, 1);
  assert.doesNotMatch(w.log.info.join(''), /@/, 'no addresses in logs');
});

test('outbox: the same address on the account and the minisite is mailed once; shape and case are normalised', async () => {
  const same = loadOutbox({ contact: ' OWNER@example.com ' });
  await seedJob(same);
  await same.module.processHeadhunterMailJob('job-1');
  assert.deepEqual(plain(same.sent[0].payload.to), ['owner@example.com']);
  const bad = loadOutbox({ contact: 'not an email' });
  await seedJob(bad);
  await bad.module.processHeadhunterMailJob('job-1');
  assert.deepEqual(plain(bad.sent[0].payload.to), ['owner@example.com']);
});

test('outbox: an unverified account address is not used; the minisite address still is', async () => {
  const w = loadOutbox({ identity: { email: 'owner@example.com', emailVerified: false, disabled: false } });
  await seedJob(w);
  await w.module.processHeadhunterMailJob('job-1');
  assert.deepEqual(plain(w.sent[0].payload.to), ['jobs@ofek.example']);
});

test('outbox: a disabled account gets nothing, even at the minisite address', async () => {
  const w = loadOutbox({ identity: { email: 'owner@example.com', emailVerified: true, disabled: true } });
  await seedJob(w);
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'skipped');
  assert.equal(w.sent.length, 0);
  assert.equal(w.db.docs(COLLECTION)['job-1'].state, 'skipped');
  assert.equal(w.db.docs(COLLECTION)['job-1'].skipReason, 'account_disabled');
});

test('outbox: no address at all marks the job skipped; a deleted account falls back to the minisite address', async () => {
  const none = loadOutbox({ identity: { email: undefined, emailVerified: false }, contact: null });
  await seedJob(none);
  assert.equal(await none.module.processHeadhunterMailJob('job-1'), 'skipped');
  assert.equal(none.db.docs(COLLECTION)['job-1'].skipReason, 'no_address');
  const gone = loadOutbox({ authError: Object.assign(new Error('x'), { code: 'auth/user-not-found' }) });
  await seedJob(gone);
  assert.equal(await gone.module.processHeadhunterMailJob('job-1'), 'done');
  assert.deepEqual(plain(gone.sent[0].payload.to), ['jobs@ofek.example']);
});

test('outbox: a silent action is skipped without sending', async () => {
  const w = loadOutbox();
  await seedJob(w, 'job-1', { action: 'suspend' });
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'skipped');
  assert.equal(w.sent.length, 0);
});

test('outbox: a provider failure backs off exponentially and is retried with the same idempotency key', async () => {
  const keys = [];
  let fail = true;
  const w = loadOutbox({ send: async (payload, options) => { keys.push(options.idempotencyKey); return fail ? { error: { message: 'rate' } } : { data: { id: 'm1' } }; } });
  await seedJob(w);
  const before = Date.now();
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'retry');
  let job = w.db.docs(COLLECTION)['job-1'];
  assert.equal(job.state, 'pending');
  assert.equal(job.attempts, 1);
  assert.ok(job.nextAt >= before + 60_000 - 1000 && job.nextAt <= Date.now() + 60_000, 'first backoff is 60 s');
  assert.equal(job.lastError, 'delivery_failed');
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'skipped', 'not due yet');
  job.nextAt = 0;
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'retry');
  job = w.db.docs(COLLECTION)['job-1'];
  assert.equal(job.attempts, 2);
  assert.ok(job.nextAt >= Date.now() + 120_000 - 2000, 'second backoff doubles');
  job.nextAt = 0;
  fail = false;
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'done');
  assert.deepEqual(plain(keys), Array(3).fill('headhunter-decision/job-1'));
});

test('outbox: the job fails for good after the maximum number of attempts', async () => {
  const w = loadOutbox({ send: async () => { throw new Error('network'); } });
  await seedJob(w, 'job-1', { attempts: 7 });
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'failed');
  const job = w.db.docs(COLLECTION)['job-1'];
  assert.equal(job.state, 'failed');
  assert.equal(job.attempts, 8);
  assert.equal('nextAt' in job, false);
  assert.equal(w.log.error.some((line) => /headhunter_mail_failed/.test(line)), true);
});

test('outbox: with mail not configured the job is deferred and no attempt is used', async () => {
  const w = loadOutbox({ env: { RESEND_API_KEY: '' } });
  await seedJob(w);
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'deferred');
  const job = w.db.docs(COLLECTION)['job-1'];
  assert.equal(job.state, 'pending');
  assert.equal(job.attempts, 0);
  assert.ok(job.nextAt > Date.now() + 10 * 60_000);
  assert.equal(w.sent.length, 0);
});

test('outbox: the digest switch does not gate decision mail', async () => {
  const w = loadOutbox({ env: { PROJECT_NOTIFICATIONS_ENABLED: 'false' } });
  await seedJob(w);
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'done');
});

test('outbox: an expired lease is re-claimed, a live one is not', async () => {
  const w = loadOutbox();
  await seedJob(w, 'live', { state: 'running', attempts: 1, leaseUntil: Date.now() + 60_000, nextAt: Date.now() + 60_000 });
  await seedJob(w, 'stale', { state: 'running', attempts: 1, leaseUntil: Date.now() - 1, nextAt: Date.now() - 1 });
  assert.equal(await w.module.processHeadhunterMailJob('live'), 'skipped');
  assert.equal(await w.module.processHeadhunterMailJob('stale'), 'done');
  assert.equal(w.sent.length, 1);
});

test('outbox: recipients are pinned on the job at the first attempt, so a retry resends the same payload under the same key', async () => {
  const payloads = [];
  let fail = true;
  const w = loadOutbox({ send: async (payload) => { payloads.push(plain(payload.to)); return fail ? { error: { message: 'rate' } } : { data: { id: 'm1' } }; } });
  await seedJob(w);
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'retry');
  assert.deepEqual(plain(w.db.docs(COLLECTION)['job-1'].to), ['owner@example.com', 'jobs@ofek.example']);
  w.db.docs('headhunters').u1.contact = { email: 'changed@ofek.example' };
  w.db.docs(COLLECTION)['job-1'].nextAt = 0;
  fail = false;
  assert.equal(await w.module.processHeadhunterMailJob('job-1'), 'done');
  assert.deepEqual(payloads[1], payloads[0], 'the retry does not pick up the edited address');
});

test('sweep: stops starting jobs once its time budget is spent; the rest stay due', async () => {
  const w = loadOutbox();
  await seedJob(w, 'a');
  await seedJob(w, 'b');
  const counts = await w.module.processDueHeadhunterMailJobs(25, -1);
  assert.equal(counts.due, 2);
  assert.equal(counts.sent, 0);
  assert.equal(w.db.docs(COLLECTION).a.state, 'pending');
});

test('sweep: sends only due jobs; kick schedules the job after the response and never throws outside a request', async () => {
  const w = loadOutbox();
  await seedJob(w, 'due');
  await seedJob(w, 'later', { nextAt: Date.now() + 3_600_000 });
  await seedJob(w, 'finished', { state: 'done', nextAt: undefined });
  const counts = await w.module.processDueHeadhunterMailJobs(25);
  assert.deepEqual(plain(counts), { due: 1, sent: 1, retry: 0, failed: 0, skipped: 0, deferred: 0 });
  w.module.kickHeadhunterMailJob(undefined);
  assert.equal(w.kicks.length, 0);
  w.module.kickHeadhunterMailJob('later');
  assert.equal(w.kicks.length, 1);
});

// ---- dispatcher -----------------------------------------------------------------------------

function loadDispatch({ digest, drain }) {
  const infos = [];
  const route = loadModule('src/app/api/notifications/dispatch/route.ts', {
    globals: { console: { ...console, info: (line) => infos.push(line), error() {} } },
    stubs: {
      '@/lib/security/policy': { route: (_id, _options, handler) => handler },
      '@/lib/notifications/delivery': { dispatchNotifications: digest },
      '@/lib/notifications/headhunter-outbox': { processDueHeadhunterMailJobs: drain },
    },
  });
  return { route, infos };
}

test('dispatch: drains headhunter mail when the digest is switched off, and answers 200 (off is a normal state)', async () => {
  const calls = [];
  const { route, infos } = loadDispatch({ digest: async () => { throw new Error('NOTIFICATIONS_NOT_CONFIGURED'); }, drain: async (limit) => { calls.push(limit); return { due: 2, sent: 2 }; } });
  const response = await route.POST();
  assert.deepEqual(plain(calls), [25]);
  assert.equal(response.status, 200);
  assert.deepEqual(plain(await response.json()), { digest: 'off' });
  assert.match(infos[0], /"sent":2/);
});

test('dispatch: a real digest failure still answers 503 after the headhunter drain', async () => {
  const calls = [];
  const { route } = loadDispatch({ digest: async () => { throw new Error('firestore down'); }, drain: async () => { calls.push(1); return { due: 0, sent: 0 }; } });
  const response = await route.POST();
  assert.equal(calls.length, 1);
  assert.equal(response.status, 503);
  assert.deepEqual(plain(await response.json()), { error: 'DELIVERY_UNAVAILABLE' });
});

test('dispatch: a headhunter failure does not change the digest result; counts are logged', async () => {
  const failing = loadDispatch({ digest: async () => ({ sent: 3, failed: 0 }), drain: async () => { throw new Error('firestore down'); } });
  const response = await failing.route.POST();
  assert.equal(response.status, 200);
  assert.deepEqual(plain(await response.json()), { sent: 3, failed: 0 });
  const ok = loadDispatch({ digest: async () => ({ sent: 1, failed: 0 }), drain: async () => ({ due: 1, sent: 1 }) });
  await ok.route.POST();
  const logged = JSON.parse(ok.infos[0]);
  assert.equal(logged.event, 'project_mail_dispatch');
  assert.deepEqual(plain(logged.headhunters), { due: 1, sent: 1 });
});

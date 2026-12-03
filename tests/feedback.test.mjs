// Feature suggestion intake (Phase 2 of .claude/plans/25-11-26-Feature-Suggestions-Backlog-Changelog.md):
// POST /api/feedback end to end through the real policy layer, the kill switch, the service and the Slack card.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { randomUUID } from 'node:crypto';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';
import { loadModule } from './helpers/load-ts.mjs';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../src/' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier === 'next/server' || specifier === 'next/headers') return next(specifier + '.js', context);
  return next(specifier, context);
} });

let db; let viewer = null; let readsFail = false;
// The switch document is read through the same fake; `readsFail` simulates a Firestore outage for it only.
const firestore = () => ({
  ...db,
  collection: (name) => {
    const collection = db.collection(name);
    if (name !== 'runtimeSwitches') return collection;
    return { ...collection, doc: (id) => { const ref = collection.doc(id); return { ...ref, get: async () => { if (readsFail) throw new Error('firestore down'); return ref.get(); } }; } };
  },
});
await mock.module('../src/lib/db/firestore.ts', { namedExports: { firestore } });
await mock.module('../src/lib/auth/session.ts', { namedExports: { getCurrentUser: async () => viewer, isSameOrigin: (request) => request.headers.get('origin') === 'https://example.com' } });
await mock.module('next/headers.js', { namedExports: { cookies: async () => ({ get: () => undefined }) } });
const { POST } = await import('../src/app/api/feedback/route.ts');
const service = await import('../src/lib/feedback/service.ts');
const shared = await import('../src/lib/feedback/shared.ts');
const { processSlackJob } = await import('../src/lib/support/slack/outbox.ts');
const { feedbackCard } = await import('../src/lib/support/slack/blocks.ts');
const { resetRuntimeSwitchCache } = await import('../src/lib/security/runtime-switch.ts');

const SLACK_ENV = { SLACK_BOT_TOKEN: 'xoxb-test-only', SLACK_SIGNING_SECRET: 'test-only', SUPPORT_SLACK_CHANNEL_ID: 'C0123456789', SUPPORT_SLACK_AGENT_IDS: 'U0123456789' };
function setup({ on = true, slack = false, seed = {} } = {}) {
  db = createFakeFirestore({ ...(on ? { runtimeSwitches: { feedback: { enabled: true } } } : {}), ...seed });
  viewer = null; readsFail = false; resetRuntimeSwitchCache();
  for (const key of Object.keys(SLACK_ENV)) delete process.env[key];
  delete process.env.RECAPTCHA_SITE_KEY;
  if (slack) Object.assign(process.env, SLACK_ENV);
}
const payload = (patch = {}) => ({ id: randomUUID(), text: 'הייתי רוצה לסנן פרויקטים לפי תקציב ולשמור חיפושים.', page: '/projects', notify: false, email: '', consentVersion: shared.FEEDBACK_CONSENT_VERSION, website: '', ...patch });
// The real limiter runs in every request; tests that are not about limits start each request with a fresh budget.
const freshBudgets = async () => { for (const id of Object.keys(db.docs('securityRateLimits'))) await db.collection('securityRateLimits').doc(id).delete(); };
const post = async (body, headers = {}, { limited = false } = {}) => { if (!limited) await freshBudgets(); return send(body, headers); };
const send = (body, headers = {}) => POST(new Request('https://example.com/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://example.com', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const stored = () => db.docs('productFeedback');

test('a guest suggestion is stored with the plan fields and a retention deadline, and the response carries only its id', async () => {
  setup();
  const body = payload();
  const response = await post(body);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { id: body.id, received: true });
  const row = stored()[body.id];
  assert.equal(row.kind, 'feature'); assert.equal(row.status, 'new'); assert.equal(row.language, 'he'); assert.equal(row.page, '/projects');
  assert.deepEqual(row.author, { uid: null, kind: 'guest' });
  assert.equal(row.consent.version, shared.FEEDBACK_CONSENT_VERSION);
  const months = (row.expiresAt._seconds - row.createdAt._seconds) / (30.44 * 86_400);
  assert.ok(months > 17.9 && months < 18.1, `raw text kept about 18 months, got ${months.toFixed(2)}`);
});

test('guest without an email is accepted when notify is off, and no email field is stored even if one was sent', async () => {
  setup();
  const plain = payload();
  assert.equal((await post(plain)).status, 201);
  assert.equal('notify' in stored()[plain.id], false);
  const stray = payload({ text: 'הצעה אחרת לגמרי לגבי התראות במייל', email: 'ignored@example.net' });
  assert.equal((await post(stray)).status, 201);
  assert.equal(JSON.stringify(stored()[stray.id]).includes('ignored@example.net'), false);
});

test('notify needs a valid email, and then the email is stored under notify only', async () => {
  setup();
  const bad = await post(payload({ notify: true, email: 'not-an-email' }));
  assert.equal(bad.status, 400);
  assert.equal(Object.keys(stored()).length, 0);
  const ok = payload({ notify: true, email: 'Person@Example.NET' });
  assert.equal((await post(ok)).status, 201);
  assert.deepEqual(stored()[ok.id].notify, { optedIn: true, email: 'person@example.net' });
});

test('idempotent retry: the same id and text is stored once, counted once and announced once', async () => {
  setup({ slack: true });
  const body = payload();
  assert.equal((await post(body)).status, 201);
  const again = await post(body);
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { id: body.id, received: true });
  assert.equal(Object.keys(stored()).length, 1);
  assert.equal(db.docs('productFeedbackLimits')['site-hour'].count, 1);
  assert.equal(Object.keys(db.docs('supportSlackOutbox')).length, 2, 'one Slack card job and one triage job');
  // The same id with another text is a conflict, never an overwrite.
  const changed = await post({ ...body, text: 'טקסט אחר לגמרי שנשלח באותו מזהה' });
  assert.equal(changed.status, 409);
  assert.equal((await changed.json()).code, 'CONFLICT');
  assert.equal(stored()[body.id].text, body.text);
});

test('retries of an accepted suggestion keep confirming receipt and never spend the guest allowance', async () => {
  setup();
  const body = payload();
  assert.equal((await post(body)).status, 201);
  // Budgets are NOT reset between these requests: well past the guest limit, the stored suggestion is still confirmed.
  for (let i = 0; i < 4; i++) {
    const again = await post(body, {}, { limited: true });
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { id: body.id, received: true });
  }
  // The allowance the first request left is still there for a new suggestion.
  assert.equal((await post(payload({ text: 'הצעה חדשה אחרי ניסיונות חוזרים' }), {}, { limited: true })).status, 201);
});

test('duplicate text from the same author is rejected, whatever the spacing or case; another author may send it', async () => {
  setup();
  const first = payload({ text: 'Please add dark mode to the workspace' });
  assert.equal((await post(first)).status, 201);
  const repeat = await post(payload({ text: '  please   ADD dark mode\nto the workspace ' }));
  assert.equal(repeat.status, 409);
  assert.equal((await repeat.json()).code, 'DUPLICATE');
  assert.equal(Object.keys(stored()).length, 1);
  viewer = { uid: 'user-a', email: 'a@example.net', name: 'A' };
  assert.equal((await post(payload({ text: 'Please add dark mode to the workspace' }))).status, 201);
  assert.equal(Object.keys(stored()).length, 2);
});

test('the honeypot, bad ids, short, long and control-character text are rejected without storing anything', async () => {
  setup();
  for (const patch of [{ website: 'http://spam.example' }, { id: 'not-a-uuid' }, { text: 'קצר' }, { text: 'x'.repeat(shared.FEEDBACK_MAX_TEXT + 1) }, { text: 'הצעה עם תו בקרה\u0000 בתוכה' }, { consentVersion: 'old' }]) {
    const response = await post(payload(patch));
    assert.equal(response.status, 400, JSON.stringify(patch).slice(0, 60));
  }
  assert.equal((await post('not json')).status, 400);
  assert.equal(Object.keys(stored()).length, 0);
  assert.equal((await post(payload({ text: 'x'.repeat(shared.FEEDBACK_MAX_TEXT) }))).status, 201);
  const url = payload({ page: 'https://attacker.test/?private=1', text: 'הצעה עם כתובת עמוד חיצונית שצריכה להתנקות' });
  await post(url);
  assert.equal(stored()[url.id].page, '/');
});

test('a suspended or restricted account is denied before anything is stored or counted', async () => {
  for (const state of ['suspended', 'restricted']) {
    setup({ seed: { accountSecurity: { 'user-x': { state } } } });
    viewer = { uid: 'user-x', email: 'x@example.net', name: 'X' };
    const response = await post(payload());
    assert.equal(response.status, 403, state);
    assert.equal((await response.json()).code, 'ACCOUNT_RESTRICTED');
    assert.equal(Object.keys(stored()).length, 0);
    assert.deepEqual(db.docs('securityRateLimits'), {});
  }
  setup({ seed: { accountSecurity: { 'user-ok': { state: 'active' } } } });
  viewer = { uid: 'user-ok', email: 'ok@example.net', name: 'Ok' };
  assert.equal((await post(payload())).status, 201);
  assert.equal(Object.values(stored())[0].author.uid, 'user-ok');
});

test('the switch is off by default: no document, enabled false, no flag or an unreadable document all refuse, with nothing stored', async () => {
  for (const seed of [{}, { runtimeSwitches: { feedback: { enabled: false } } }, { runtimeSwitches: { feedback: { reason: 'no flag' } } }, { runtimeSwitches: { feedback: { enabled: 'true' } } }]) {
    setup({ on: false, seed });
    const response = await post(payload());
    assert.equal(response.status, 503, JSON.stringify(seed));
    assert.equal((await response.json()).code, 'FEATURE_OFF');
    assert.equal(Object.keys(stored()).length, 0);
    assert.deepEqual(db.docs('securityRateLimits'), {}, 'a refused request spends no budget');
  }
  setup(); readsFail = true;
  const warn = console.warn; console.warn = () => {};
  try { assert.equal((await post(payload())).status, 503, 'a read failure means off'); } finally { console.warn = warn; }
  setup(); delete process.env.FEEDBACK_ENABLED;
  assert.equal((await post(payload())).status, 201, 'only the document turns it on: no environment variable is involved');
});

test('limits: guests get 2 per 10 minutes, signed-in accounts 3, and the site ceiling stops the rest', async () => {
  setup();
  const send = (n) => post(payload({ text: `הצעה מספר ${n} עם תוכן שונה לגמרי מהאחרות` }), {}, { limited: true });
  assert.equal((await send(1)).status, 201); assert.equal((await send(2)).status, 201);
  const limited = await send(3);
  assert.equal(limited.status, 429); assert.ok(limited.headers.get('retry-after'));
  setup();
  viewer = { uid: 'user-l', email: 'l@example.net', name: 'L' };
  for (const n of [1, 2, 3]) assert.equal((await send(n)).status, 201);
  assert.equal((await send(4)).status, 429);
  setup({ seed: { productFeedbackLimits: { 'site-hour': { window: Math.floor(Date.now() / 3_600_000), count: service.FEEDBACK_SITE_HOURLY_LIMIT } } } });
  const full = await send(9);
  assert.equal(full.status, 429); assert.equal((await full.json()).code, 'RATE_LIMIT');
  assert.equal(Object.keys(stored()).length, 0);
});

test('the Slack card carries the suggestion text but no email, name or account id', async () => {
  setup({ slack: true, seed: { runtimeSwitches: { feedback: { enabled: true, slackChannelId: 'C0FEEDBACK1' } } } });
  viewer = { uid: 'user-secret-uid-123', email: 'private.person@example.net', name: 'Private Person' };
  const secretText = 'הרעיון הסודי שלי: להוסיף כפתור ייצוא ל-PDF, תתקשרו אליי 050-1234567';
  const body = payload({ text: secretText, notify: true, email: 'private.person@example.net' });
  assert.equal((await post(body)).status, 201);
  const jobs = Object.entries(db.docs('supportSlackOutbox')).filter(([, job]) => job.type === 'feedback');
  assert.equal(jobs.length, 1);
  const sent = [];
  const fetch = mock.method(globalThis, 'fetch', async (url, options) => { sent.push({ url: String(url), body: String(options.body) }); return Response.json({ ok: true, ts: '1.1' }); });
  try { assert.equal(await processSlackJob(jobs[0][0]), 'done'); } finally { fetch.mock.restore(); }
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /chat\.postMessage$/);
  assert.equal(JSON.parse(sent[0].body).channel, 'C0FEEDBACK1', 'cards go to the feedback channel, not support');
  assert.ok(sent[0].body.includes('הרעיון הסודי'), 'the text is on the card');
  for (const forbidden of ['private.person', 'Private Person', 'user-secret-uid-123', 'example.net']) assert.equal(sent[0].body.includes(forbidden), false, `the card leaks ${forbidden}`);
  assert.ok(sent[0].body.includes(body.id.slice(0, 8)), 'the short id is on the card');
  assert.ok(sent[0].body.includes('signed in'));
  assert.equal((await processSlackJob(jobs[0][0])), 'skipped', 'a finished job is not posted again');
});

test('without a valid feedback channel the card is skipped and never posted to the support channel', async () => {
  for (const slackChannelId of [undefined, 'not-a-channel']) {
    setup({ slack: true, seed: { runtimeSwitches: { feedback: { enabled: true, ...(slackChannelId ? { slackChannelId } : {}) } } } });
    assert.equal((await post(payload())).status, 201);
    const jobs = Object.entries(db.docs('supportSlackOutbox')).filter(([, job]) => job.type === 'feedback');
    const sent = [];
    const fetch = mock.method(globalThis, 'fetch', async (url, options) => { sent.push(String(options.body)); return Response.json({ ok: true, ts: '1.1' }); });
    try { await processSlackJob(jobs[0][0]); } finally { fetch.mock.restore(); }
    assert.equal(sent.length, 0, String(slackChannelId));
  }
});

test('the card builder is pure and escapes what it prints', () => {
  const card = feedbackCard({ id: 'abcd1234-0000-4000-8000-000000000000', kind: 'feature', author: 'guest', language: 'en', length: 42, text: 'a <b> & c' });
  const text = JSON.stringify(card);
  assert.ok(text.includes('guest') && text.includes('42 chars') && text.includes('abcd1234'));
  assert.equal(/@|mailto|uid/i.test(text), false);
  assert.ok(text.includes('&lt;b&gt; &amp; c'), 'the suggestion text is escaped');
  assert.ok(feedbackCard({ id: '<@U1>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', kind: '<b>', author: 'account', language: 'he', length: 1, text: '<@U1> hi' }).blocks.filter((block) => block.type !== 'header').every((block) => !JSON.stringify(block).includes('<@U1>')), 'mrkdwn parts are escaped (the header is plain_text, which Slack never parses)');
});

test('without Slack configured the suggestion is still stored and only the triage job is queued', async () => {
  setup();
  assert.equal((await post(payload())).status, 201);
  assert.deepEqual(Object.values(db.docs('supportSlackOutbox')).map((job) => job.type), ['feedbackTriage']);
});

test('the operation is registered like support.message: optional user, active accounts, both limits, a fail-closed human check', () => {
  const { operations } = loadModule('src/lib/security/operations.ts', { stubs: { '@/lib/headhunters/messages': { HEADHUNTER_API_ERRORS: { SIGN_IN: 'a', FORBIDDEN: 'b' } } } });
  const operation = operations['feedback.submit'];
  assert.equal(operation.auth.kind, 'optionalUser'); assert.equal(operation.account, 'active');
  assert.equal(operation.limit, 'feedback.submit'); assert.equal(operation.anonymousLimit, 'feedback.submit'); assert.equal(operation.humanCheck, 'feedback_submit');
});

test('the human check for feedback_submit fails closed when the provider is down, like support_message', async () => {
  const env = { RECAPTCHA_SITE_KEY: 'site-key', GOOGLE_CLOUD_PROJECT: 'project' };
  const load = () => loadModule('src/lib/security/human-check.ts', { env, globals: { fetch: async () => { throw new Error('provider down'); } } });
  const warn = console.warn; console.warn = () => {};
  try {
    const check = load();
    const request = new Request('https://example.com/api/feedback', { method: 'POST', headers: { 'x-human-token': 'token' } });
    assert.equal((await check.verifyHumanCheck(request, 'feedback_submit'))?.status, 503);
    assert.equal(await check.verifyHumanCheck(request, 'ai_profile'), null, 'the signed-in AI actions still fail open');
  } finally { console.warn = warn; }
});

test('the support read reports whether the form may be offered', async () => {
  const route = await import('../src/app/api/support/route.ts');
  for (const [on, expected] of [[true, true], [false, false]]) {
    setup({ on });
    const response = await route.GET(new Request('https://example.com/api/support'));
    assert.equal((await response.json()).feedback, expected);
  }
});

test('the privacy policy discloses feature suggestions, their 18-month retention and the Slack notice with the text', async () => {
  const { readFileSync } = await import('node:fs');
  const privacy = readFileSync(new URL('../src/app/privacy/page.tsx', import.meta.url), 'utf8');
  assert.equal(privacy.split('<strong>הצעות לשיפור האתר.</strong>').length - 1, 1);
  assert.ok(privacy.includes('עד 18 חודשים'));
  assert.ok(privacy.includes('וכוללת את תוכן ההצעה כפי שנכתב, בלי שם, כתובת מייל או מזהה חשבון'));
});

// Email-and-password sign-in: provider allow-list, password policy, action-link rewrite, mail templates, the register / reset / session routes
// with a fake Firebase Admin, and the operation registry entries. Spec: .claude/plans/14-12-26-Email-Password-Sign-In.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { NextResponse } from 'next/server.js';
import { loadModule } from './helpers/load-ts.mjs';
import { loadPolicy } from './helpers/policy.mjs';
import { createFakeFirestore } from './helpers/fake-firestore.mjs';

const providers = loadModule('src/lib/auth/providers.ts');
const policy = loadModule('src/lib/auth/password-policy.ts');
const links = loadModule('src/lib/auth/action-links.ts');
const mail = loadModule('src/lib/auth/auth-mail.ts');
const copyModule = loadModule('src/lib/auth/password-copy.ts');
const ORIGIN = 'https://freelance-place.com';
// Objects built inside the vm context have another Object prototype; compare them as plain JSON.
const plain = (value) => JSON.parse(JSON.stringify(value));
// The links of a mail's HTML as parsed URLs (the attribute value is HTML-escaped, so `&amp;` is decoded first).
const mailLinks = (html) => [...html.matchAll(/href="([^"]+)"/g)].map((match) => new URL(match[1].replaceAll('&amp;', '&')));

// ---------- provider allow-list ----------
const token = (provider, email_verified = true) => ({ email_verified, firebase: { sign_in_provider: provider } });

test('the allow-list is google.com and password, nothing else', () => {
  assert.deepEqual([...providers.SESSION_SIGN_IN_PROVIDERS], ['google.com', 'password']);
  for (const provider of ['google.com', 'password']) assert.equal(providers.acceptedSignIn(token(provider)), true, provider);
  for (const provider of ['phone', 'anonymous', 'custom', 'github.com', 'facebook.com', '', undefined, null]) assert.equal(providers.acceptedSignIn(token(provider)), false, String(provider));
  assert.equal(providers.acceptedSignIn(null), false);
  assert.equal(providers.acceptedSignIn({}), false);
});

test('an unverified address is rejected for every provider, the password provider included', () => {
  for (const provider of ['google.com', 'password']) {
    assert.equal(providers.acceptedSignIn(token(provider, false)), false, provider);
    assert.equal(providers.acceptedSignIn({ firebase: { sign_in_provider: provider } }), false, `${provider} without the claim`);
    assert.equal(providers.acceptedSignIn(token(provider, 'true')), false, `${provider} with a truthy string`);
  }
  assert.equal(providers.sessionSignInProvider(token('password')), 'password');
});

// ---------- password policy ----------
test('the password policy: 10+ characters with lowercase, uppercase, digit and symbol', () => {
  assert.equal(policy.PASSWORD_MIN_LENGTH, 10);
  for (const good of ['Abcdefgh1!', 'correct-Horse-9-battery', 'Aa1!Aa1!Aa1!', 'סיסמהAa1!xyz']) assert.equal(policy.isValidPassword(good), true, good);
  const bad = { 'Abcdefg1!': 'length', 'ABCDEFGHI1!': 'lowercase', 'abcdefghi1!': 'uppercase', 'Abcdefghij!': 'digit', 'Abcdefghij1': 'symbol' };
  for (const [password, rule] of Object.entries(bad)) {
    const check = policy.checkPassword(password);
    assert.equal(check.valid, false, password);
    assert.equal(check.rules[rule], false, `${password} fails ${rule}`);
    assert.equal(Object.values(check.rules).filter((met) => !met).length, 1, `${password} fails only ${rule}`);
  }
  for (const notAPassword of [undefined, null, 12345678901, {}, ['Abcdefgh1!']]) assert.equal(policy.isValidPassword(notAPassword), false);
  assert.equal(policy.isValidPassword(`Aa1!${'x'.repeat(200)}`), false, 'an absurd length is refused');
  assert.equal(policy.checkPassword(`Aa1!${'x'.repeat(200)}`).tooLong, true);
});

test('every rule has Hebrew copy and the heading is the owner-approved line', () => {
  assert.equal(copyModule.passwordCopy.rulesHeading, 'אכפת לנו מהמידע שלך ברשת');
  for (const rule of policy.PASSWORD_RULES) assert.match(copyModule.passwordCopy.rules[rule.id], /[א-ת]/, rule.id);
});

// ---------- action links ----------
const firebaseLink = (mode, code = 'AbC123_-xyZ987') => `https://project.firebaseapp.com/__/auth/action?mode=${mode}&oobCode=${code}&apiKey=KEY&lang=en`;

test('a Firebase action link is rewritten onto our own origin and page', () => {
  const reset = links.ourActionLink(firebaseLink('resetPassword'), ORIGIN);
  const url = new URL(reset);
  assert.equal(url.origin, ORIGIN);
  assert.equal(url.pathname, '/auth/action');
  assert.deepEqual([...url.searchParams.keys()].sort(), ['mode', 'oobCode']);
  assert.equal(url.searchParams.get('mode'), 'resetPassword');
  assert.equal(url.searchParams.get('oobCode'), 'AbC123_-xyZ987');
  assert.equal(url.hostname, new URL(ORIGIN).hostname);
  assert.equal(url.searchParams.has('apiKey'), false);
  assert.equal(new URL(links.ourActionLink(firebaseLink('resetPassword'), ORIGIN, { flow: 'merge' })).searchParams.get('flow'), 'merge');
});

test('a sign-up link is a password-reset code rewritten with flow=signup, never a verification code', () => {
  const url = new URL(links.ourActionLink(firebaseLink('resetPassword'), ORIGIN, { expectedMode: 'resetPassword', flow: 'signup' }));
  assert.equal(url.origin, ORIGIN);
  assert.equal(url.pathname, '/auth/action');
  assert.equal(url.searchParams.get('mode'), 'resetPassword');
  assert.equal(url.searchParams.get('flow'), 'signup');
  assert.equal(url.searchParams.get('oobCode'), 'AbC123_-xyZ987');
  assert.deepEqual([...url.searchParams.keys()].sort(), ['flow', 'mode', 'oobCode']);
  assert.equal(links.isActionFlow('signup') && links.isActionFlow('merge'), true);
  assert.equal(links.isActionFlow('other'), false);
  assert.throws(() => links.ourActionLink(firebaseLink('verifyEmail'), ORIGIN), /ACTION_LINK_UNUSABLE/, 'a verification link is not an action we handle');
});

test('a generated link with an unknown mode, no code, a hostile code or the wrong mode is refused', () => {
  for (const link of [firebaseLink('recoverEmail'), firebaseLink('signIn'), 'https://x.example/a?mode=resetPassword', firebaseLink('resetPassword', 'short'), firebaseLink('resetPassword', 'a b<script>alert(1)</script>')]) {
    assert.throws(() => links.ourActionLink(link, ORIGIN), /ACTION_LINK/, link);
  }
  assert.equal(links.isOobCode('AbC123_-xyZ987'), true);
  assert.equal(links.isOobCode('x'), false);
  assert.equal(links.isActionMode('resetPassword'), true);
  assert.equal(links.isActionMode('verifyEmail'), false);
  assert.equal(links.isActionMode('signIn'), false);
});

// ---------- mail templates ----------
test('the emails are Hebrew, right-to-left inline, escape their input and carry the link', () => {
  const link = `${ORIGIN}/auth/action?mode=resetPassword&oobCode=AbC123_-xyZ987`;
  for (const kind of ['signUp', 'resetPassword', 'googleMerge']) {
    const built = mail.buildAuthMail(kind, link, '<b>Dana</b>');
    assert.match(built.subject, /[א-ת]/, kind);
    assert.match(built.html, /dir="rtl"/);
    assert.ok((built.html.match(/direction:rtl/g) ?? []).length >= 4, 'inline direction on every block');
    assert.ok(built.html.includes('&amp;oobCode='), 'the link is HTML-escaped');
    assert.ok(built.text.includes(link));
    assert.ok(!built.html.includes('<b>Dana'), 'the name is escaped');
  }
  assert.match(mail.buildAuthMail('googleMerge', link).html, /חשבון Google/);
  const signUp = mail.buildAuthMail('signUp', link);
  assert.match(signUp.subject, /השלמת ההרשמה/);
  assert.match(signUp.html, /בחרו סיסמה/);
  assert.equal(signUp.html.includes('אימות'), false, 'no verification wording: the link chooses the password');
});

// ---------- fake Firebase Admin, Resend and Firestore ----------
function world({ users = [], switchOn = true, env = {}, resendFails = false } = {}) {
  const records = new Map(users.map((user, index) => [user.email, { uid: `uid-${index + 1}`, emailVerified: true, disabled: false, displayName: '', providerData: [], ...user }]));
  const calls = { created: [], updated: [], revoked: [], links: [], sent: [], seeded: [], fetches: [] };
  const notFound = () => Object.assign(new Error('not found'), { code: 'auth/user-not-found' });
  const admin = {
    getUserByEmail: async (email) => { const record = records.get(email); if (!record) throw notFound(); return record; },
    getUser: async (uid) => [...records.values()].find((record) => record.uid === uid),
    // Like Firebase: an account created without a password has no password provider (providerData stays empty).
    createUser: async (input) => { const record = { uid: `new-${records.size + 1}`, providerData: input.password ? [{ providerId: 'password' }] : [], disabled: false, ...input }; records.set(input.email, record); calls.created.push(input); return record; },
    updateUser: async (uid, patch) => { calls.updated.push([uid, patch]); const record = [...records.values()].find((candidate) => candidate.uid === uid); Object.assign(record, patch); return record; },
    revokeRefreshTokens: async (uid) => { calls.revoked.push(uid); },
    generatePasswordResetLink: async (email) => { calls.links.push(['resetPassword', email]); return firebaseLink('resetPassword'); },
    verifyIdToken: async () => { throw new Error('not used'); },
  };
  const db = createFakeFirestore();
  const stubs = {
    'firebase-admin/firestore': { FieldValue: { serverTimestamp: () => 'now' }, Timestamp: { now: () => 1, fromMillis: (ms) => ms } },
    '@/lib/db/firestore': { firestore: () => db },
    '@/lib/auth/firebase-admin': { adminAuth: () => admin },
    '@/lib/security/runtime-switch': { featureEnabled: async (feature) => feature === 'passwordSignIn' && switchOn },
    // The routes use the REAL limiter on the fake Firestore (the policy adapter gets its own recording stub below).
    '@/lib/security/rate-limit': loadModule('src/lib/security/rate-limit.ts', { stubs: { 'node:crypto': { createHash }, 'firebase-admin/firestore': { Timestamp: { fromMillis: (ms) => ms } }, '@/lib/db/firestore': { firestore: () => db } } }),
    '@/lib/audience/signin-sync': { seedContactName: async (uid, name) => { calls.seeded.push([uid, name]); }, recordSignInContact: async () => {} },
    resend: { Resend: class { emails = { send: async (message) => { if (resendFails) return { data: null, error: { name: 'x' } }; calls.sent.push(message); return { data: { id: 'm1' }, error: null }; } }; } },
  };
  const environment = { NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: ORIGIN, RESEND_API_KEY: 'key', SUPPORT_FROM_EMAIL: 'Freelance Place <no-reply@freelance-place.com>', FIREBASE_WEB_API_KEY: 'web-key', ...env };
  const session = { publicAppOrigin: () => ORIGIN, isSameOrigin: () => true, getCurrentUser: async () => world.signedIn ?? null };
  const limited = [];
  const policyModule = loadPolicy({
    '@/lib/auth/session': session,
    '@/lib/security/rate-limit': { enforceActionLimit: async () => null, enforceAnonymousLimit: async (ip, action) => { limited.push(action); return null; }, enforceGlobalBudget: async () => null },
    '@/lib/security/human-check': { humanCheckEnabled: () => false, verifyHumanCheck: async () => null },
  }, environment);
  const globals = { fetch: async (url, init) => { calls.fetches.push([String(url), JSON.parse(init.body)]); return world.fetchAnswer(); } };
  const load = (file) => loadModule(file, { env: environment, globals, stubs: { ...stubs, '@/lib/security/policy': policyModule, '@/lib/auth/session': session, 'next/server': { NextResponse, after: (fn) => fn() } } });
  return { records, calls, admin, load, limited, db };
}
world.fetchAnswer = () => Response.json({ email: 'person@example.com' });

const post = (path, body, headers = {}) => new Request(`${ORIGIN}${path}`, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const registerBody = (email) => ({ email, firstName: 'Dana', lastName: 'Levi' });
const GOOGLE_USER = { email: 'google@example.com', displayName: 'G User', providerData: [{ providerId: 'google.com' }] };
const PASSWORD_USER = { email: 'pass@example.com', providerData: [{ providerId: 'password' }] };

// ---------- register ----------
test('register: a new address gets an account WITHOUT a password and one set-your-password link from our domain', async () => {
  const w = world();
  const { POST } = w.load('src/app/api/auth/password/register/route.ts');
  const response = await POST(post('/api/auth/password/register', registerBody('New@Example.com')));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, result: 'check-email' });
  assert.equal(w.calls.created.length, 1);
  assert.equal(w.calls.created[0].email, 'new@example.com');
  assert.equal(w.calls.created[0].emailVerified, false);
  assert.equal(w.calls.created[0].displayName, 'Dana Levi');
  assert.equal(Object.hasOwn(w.calls.created[0], 'password'), false, 'nobody but the mailbox owner ever chooses the password');
  assert.deepEqual(w.records.get('new@example.com').providerData, [], 'no sign-in method until the link is used');
  assert.deepEqual(plain(w.calls.seeded[0][1]), { firstName: 'Dana', lastName: 'Levi' }, 'names reach the audience sync');
  assert.deepEqual(w.calls.links, [['resetPassword', 'new@example.com']], 'one link, a password-reset code (no verification mail)');
  assert.equal(w.calls.sent.length, 1);
  assert.equal(w.calls.sent[0].to, 'new@example.com');
  assert.match(w.calls.sent[0].subject, /השלמת ההרשמה/);
  const actionLinks = mailLinks(w.calls.sent[0].html).filter((link) => link.pathname === '/auth/action');
  assert.equal(actionLinks.length, 1);
  assert.equal(actionLinks[0].origin, ORIGIN);
  assert.equal(actionLinks[0].searchParams.get('mode'), 'resetPassword');
  assert.equal(actionLinks[0].searchParams.get('flow'), 'signup');
  assert.ok(mailLinks(w.calls.sent[0].html).every((link) => link.hostname === new URL(ORIGIN).hostname), 'never Firebase\'s own handler');
  assert.equal(w.calls.updated.length, 0);
  assert.deepEqual(w.limited, ['auth.register']);
});

test('register: a caller-supplied password is refused, never set, and spends no budget', async () => {
  const w = world({ users: [GOOGLE_USER] });
  const { POST } = w.load('src/app/api/auth/password/register/route.ts');
  for (const email of ['new@example.com', 'google@example.com']) {
    for (const password of ['Abcdefgh1!', 'weak', '', null]) {
      const response = await POST(post('/api/auth/password/register', { ...registerBody(email), password }));
      assert.equal(response.status, 400, `${email} ${password}`);
      assert.equal((await response.json()).code, 'PASSWORD_NOT_ACCEPTED');
    }
  }
  assert.equal(w.calls.created.length + w.calls.sent.length + w.calls.links.length + w.calls.updated.length, 0);
  assert.deepEqual(w.limited, []);
  assert.equal(w.records.get('google@example.com').password, undefined);
});

test('register: an unfinished sign-up (account without a password) gets the sign-up link again, with the same answer', async () => {
  const fresh = world();
  const baseline = await (await fresh.load('src/app/api/auth/password/register/route.ts').POST(post('/api/auth/password/register', registerBody('pending@example.com')))).text();
  const w = world({ users: [{ email: 'pending@example.com', emailVerified: false, providerData: [] }] });
  const response = await w.load('src/app/api/auth/password/register/route.ts').POST(post('/api/auth/password/register', registerBody('pending@example.com')));
  assert.equal(await response.text(), baseline);
  assert.equal(w.calls.created.length, 0, 'never a second account');
  assert.deepEqual(w.calls.links, [['resetPassword', 'pending@example.com']]);
  assert.equal(w.calls.sent.length, 1);
  assert.equal(mailLinks(w.calls.sent[0].html).find((link) => link.pathname === '/auth/action').searchParams.get('flow'), 'signup');
  assert.equal(w.calls.updated.length, 0);
  // "Forgot password" on the same unfinished account sends the sign-up link too.
  await w.load('src/app/api/auth/password/reset-request/route.ts').POST(post('/api/auth/password/reset-request', { email: 'pending@example.com' }));
  assert.equal(w.calls.sent.length, 2);
  assert.equal(mailLinks(w.calls.sent[1].html).find((link) => link.pathname === '/auth/action').searchParams.get('flow'), 'signup');
});

test('register: an existing password account (verified or not) is answered exactly like a new address', async () => {
  const fresh = world();
  const baseline = await (await fresh.load('src/app/api/auth/password/register/route.ts').POST(post('/api/auth/password/register', registerBody('nobody@example.com')))).text();
  for (const emailVerified of [true, false]) {
    const w = world({ users: [{ ...PASSWORD_USER, emailVerified }] });
    const response = await w.load('src/app/api/auth/password/register/route.ts').POST(post('/api/auth/password/register', registerBody('pass@example.com')));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), baseline, `verified=${emailVerified}`);
    assert.equal(w.calls.created.length, 0, 'never a second account');
    assert.equal(w.calls.sent.length, 1);
    assert.match(w.calls.sent[0].subject, /איפוס/);
    // Credentials of an existing account are never touched by a sign-up, verified or not: the owner gets a reset link instead.
    assert.equal(w.calls.updated.length, 0);
    assert.deepEqual(w.calls.links, [['resetPassword', 'pass@example.com']]);
    assert.equal(w.records.get('pass@example.com').password, undefined);
  }
  const disabled = world({ users: [{ ...PASSWORD_USER, disabled: true }] });
  assert.equal(await (await disabled.load('src/app/api/auth/password/register/route.ts').POST(post('/api/auth/password/register', registerBody('pass@example.com')))).text(), baseline);
  assert.equal(disabled.calls.sent.length, 0);
});

test('register: an existing Google-only account gets the owner-approved distinct answer and the merge email on the SAME uid', async () => {
  const w = world({ users: [GOOGLE_USER] });
  const response = await w.load('src/app/api/auth/password/register/route.ts').POST(post('/api/auth/password/register', registerBody('google@example.com')));
  assert.deepEqual(await response.json(), { ok: true, result: 'google-merge' });
  assert.equal(w.calls.created.length, 0, 'no standalone account');
  assert.deepEqual(w.calls.links, [['resetPassword', 'google@example.com']]);
  assert.equal(w.calls.sent.length, 1);
  assert.match(w.calls.sent[0].html, /flow=merge/);
  assert.match(w.calls.sent[0].subject, /חיבור סיסמה/);
  assert.equal(w.calls.updated.length, 0, 'the password is never attached before the link is used');
});

test('register: invalid input is refused before any account lookup and spends no budget', async () => {
  const w = world({ users: [GOOGLE_USER] });
  const { POST } = w.load('src/app/api/auth/password/register/route.ts');
  for (const body of [registerBody('not-an-email'), { ...registerBody('a@b.co'), firstName: '' }, { ...registerBody('a@b.co'), lastName: '   ' }, {}]) {
    const response = await POST(post('/api/auth/password/register', body));
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  assert.equal(w.calls.created.length + w.calls.sent.length + w.calls.links.length, 0);
  assert.deepEqual(w.limited, []);
  assert.equal((await (await POST(post('/api/auth/password/register', { ...registerBody('google@example.com'), firstName: '' }))).json()).code, 'INVALID_NAME');
});

test('register: a mail outage changes nothing about the answer; the routes answer 404 while the switch is off', async () => {
  const down = world({ resendFails: true });
  const warn = console.warn; console.warn = () => {};
  try {
    const response = await down.load('src/app/api/auth/password/register/route.ts').POST(post('/api/auth/password/register', registerBody('new@example.com')));
    assert.deepEqual(await response.json(), { ok: true, result: 'check-email' });
  } finally { console.warn = warn; }
  const off = world({ switchOn: false });
  for (const [file, path, body] of [
    ['register', '/api/auth/password/register', registerBody('new@example.com')],
    ['reset-request', '/api/auth/password/reset-request', { email: 'a@b.co' }],
    ['reset', '/api/auth/password/reset', { oobCode: 'AbC123_-xyZ987', password: 'Abcdefgh1!' }],
    ['updated', '/api/auth/password/updated', { change: 'added', idToken: 'x' }],
  ]) {
    const response = await off.load(`src/app/api/auth/password/${file}/route.ts`).POST(post(path, body));
    assert.equal(response.status, 404, file);
  }
  assert.equal((await off.load('src/app/api/auth/password/methods/route.ts').GET(new Request(`${ORIGIN}/api/auth/password/methods`))).status, 404);
  assert.equal(off.calls.created.length + off.calls.sent.length, 0);
});

// ---------- per-mailbox limit ----------
const mailboxDocument = (action, email) => createHash('sha256').update(JSON.stringify(['mailbox', action, email])).digest('hex');

test('per-mailbox limit: sign-up and reset have separate buckets (3 and 5 an hour); an exhausted one answers like success, sends nothing, and never blocks the other', async () => {
  const w = world({ users: [{ ...PASSWORD_USER, emailVerified: false }] });
  const register = w.load('src/app/api/auth/password/register/route.ts').POST;
  const reset = w.load('src/app/api/auth/password/reset-request/route.ts').POST;
  const signUp = (email) => register(post('/api/auth/password/register', registerBody(email)));
  const forgot = (email) => reset(post('/api/auth/password/reset-request', { email }));
  const answers = [await (await signUp('pass@example.com')).text(), await (await signUp('PASS@example.com')).text(), await (await signUp(' pass@example.com ')).text()];
  assert.equal(w.calls.sent.length, 3);
  const blocked = await signUp('pass@example.com');
  assert.equal(blocked.status, 200);
  assert.equal(await blocked.text(), answers[0], 'register answers as before');
  assert.equal(w.calls.sent.length, 3, 'no mail past the sign-up limit');
  assert.equal(w.calls.links.length, 3, 'no link is generated either');
  // The exhausted sign-up bucket does not lock the owner out of "forgot password": its own bucket still has 5.
  const resetAnswers = [];
  for (let i = 0; i < 5; i += 1) resetAnswers.push(await (await forgot('pass@example.com')).text());
  assert.equal(w.calls.sent.length, 8);
  const resetBlocked = await forgot('pass@example.com');
  assert.equal(resetBlocked.status, 200);
  assert.equal(await resetBlocked.text(), resetAnswers[0]);
  assert.equal(w.calls.sent.length, 8, 'no mail past the reset limit');
  // Another address is unaffected, and the buckets are keyed on a hash of action and address, never on the address.
  await forgot('pass2@example.com');
  assert.equal(w.calls.sent.length, 8, 'pass2 has no account: no mail, but its own bucket was spent');
  const bucket = async (action) => (await w.db.collection('securityRateLimits').doc(mailboxDocument(action, 'pass@example.com')).get()).get('windows')[0].count;
  assert.equal(await bucket('signup'), 3);
  assert.equal(await bucket('reset'), 5);
});

test('per-mailbox limit: an unknown address spends the same budget (no enumeration); invalid input spends none; the windows are 3 an hour / 10 a day (sign-up) and 5 / 15 (reset)', async () => {
  const w = world();
  const reset = w.load('src/app/api/auth/password/reset-request/route.ts').POST;
  await reset(post('/api/auth/password/reset-request', { email: 'not-an-email' }));
  assert.equal((await w.db.collection('securityRateLimits').doc(mailboxDocument('reset', 'not-an-email')).get()).exists, false);
  for (let i = 0; i < 7; i += 1) assert.equal((await reset(post('/api/auth/password/reset-request', { email: 'nobody@example.com' }))).status, 200);
  assert.equal((await w.db.collection('securityRateLimits').doc(mailboxDocument('reset', 'nobody@example.com')).get()).get('windows')[0].count, 5);
  const limits = loadModule('src/lib/security/rate-limit.ts', { stubs: { 'node:crypto': { createHash }, 'firebase-admin/firestore': {}, '@/lib/db/firestore': {} } });
  assert.deepEqual(plain(limits.addressMailLimits), { signup: [{ windowMs: 3_600_000, max: 3 }, { windowMs: 86_400_000, max: 10 }], reset: [{ windowMs: 3_600_000, max: 5 }, { windowMs: 86_400_000, max: 15 }] });
});

test('per-mailbox limit: when the counter cannot be read the route fails closed with 503 and sends no mail', async () => {
  const w = world({ users: [PASSWORD_USER] });
  const broken = loadModule('src/lib/security/rate-limit.ts', { stubs: { 'node:crypto': { createHash }, 'firebase-admin/firestore': {}, '@/lib/db/firestore': { firestore: () => ({ runTransaction: async () => { throw new Error('down'); } }) } } });
  assert.equal((await broken.consumeAddressMailLimit('reset', 'a@b.co')).status, 'unavailable');
  const warn = console.warn; console.warn = () => {};
  try {
    const { response } = await broken.consumeAddressMailLimit('signup', 'a@b.co');
    assert.equal(response.status, 503);
  } finally { console.warn = warn; }
  assert.equal(w.calls.sent.length, 0);
});

// ---------- forgot password / resend ----------
test('forgot password: the same answer for every address; mail only to an account; a Google-only account gets the merge email', async () => {
  const w = world({ users: [PASSWORD_USER, GOOGLE_USER] });
  const { POST } = w.load('src/app/api/auth/password/reset-request/route.ts');
  const answers = [];
  for (const email of ['pass@example.com', 'google@example.com', 'nobody@example.com']) answers.push(await (await POST(post('/api/auth/password/reset-request', { email }))).text());
  assert.equal(new Set(answers).size, 1);
  assert.equal(w.calls.sent.length, 2);
  assert.ok(!w.calls.sent.some((message) => message.to === 'nobody@example.com'));
  assert.match(w.calls.sent[1].html, /flow=merge/);
  assert.doesNotMatch(w.calls.sent[0].html, /flow=merge/);
});

// ---------- reset (redeem the code on the server) ----------
test('reset: the policy is enforced on the server, the code is redeemed there and every other sign-in ends', async () => {
  const w = world({ users: [{ ...GOOGLE_USER, email: 'person@example.com', emailVerified: false }] });
  const { POST } = w.load('src/app/api/auth/password/reset/route.ts');
  const weak = await POST(post('/api/auth/password/reset', { oobCode: 'AbC123_-xyZ987', password: 'short' }));
  assert.equal(weak.status, 400);
  assert.equal(w.calls.fetches.length, 0, 'a weak password never reaches Identity Platform');
  assert.equal((await POST(post('/api/auth/password/reset', { oobCode: 'bad code!', password: 'Abcdefgh1!' }))).status, 400);
  const ok = await POST(post('/api/auth/password/reset', { oobCode: 'AbC123_-xyZ987', password: 'Abcdefgh1!' }));
  assert.equal(ok.status, 200);
  assert.match(w.calls.fetches[0][0], /accounts:resetPassword\?key=web-key$/);
  assert.deepEqual(w.calls.fetches[0][1], { oobCode: 'AbC123_-xyZ987' }, 'the code is looked up first, spending nothing');
  assert.deepEqual(w.calls.fetches[1][1], { oobCode: 'AbC123_-xyZ987', newPassword: 'Abcdefgh1!' });
  const answer = await ok.json();
  assert.equal(answer.firstSignUp, false, 'a Google-only account gaining a password is a merge, not a first sign-up');
  assert.deepEqual(w.calls.revoked, ['uid-1']);
  assert.deepEqual(plain(w.calls.updated), [['uid-1', { emailVerified: true }]], 'redeeming the code proves the mailbox');
  assert.deepEqual(plain(answer), { ok: true, firstSignUp: false, verified: true, sessionsEnded: true, message: copyModule.passwordCopy.action.savedSignIn });
});

const resetBody = { oobCode: 'AbC123_-xyZ987', password: 'Abcdefgh1!' };
const quietly = async (fn) => { const original = console.error; const lines = []; console.error = (line) => lines.push(JSON.parse(line)); try { return { result: await fn(), lines }; } finally { console.error = original; } };

test('reset: the server reports a first sign-up only for an account that had no sign-in method before', async () => {
  const pending = world({ users: [{ email: 'person@example.com', emailVerified: false, providerData: [] }] });
  const first = await (await pending.load('src/app/api/auth/password/reset/route.ts').POST(post('/api/auth/password/reset', resetBody))).json();
  assert.equal(first.firstSignUp, true);
  const existing = world({ users: [{ ...PASSWORD_USER, email: 'person@example.com' }] });
  assert.equal((await (await existing.load('src/app/api/auth/password/reset/route.ts').POST(post('/api/auth/password/reset', resetBody))).json()).firstSignUp, false);
  // A tampered flow=signup query cannot matter: the client has no say in the answer, and an unknown account is never a first sign-up.
  const unknown = world();
  assert.equal((await (await unknown.load('src/app/api/auth/password/reset/route.ts').POST(post('/api/auth/password/reset', { ...resetBody, flow: 'signup' }))).json()).firstSignUp, false);
});

test('reset: a failed verification update is retried once, then logged and answered with the clear "use forgot password" message', async () => {
  const flaky = world({ users: [{ email: 'person@example.com', emailVerified: false, providerData: [] }] });
  let attempts = 0;
  const update = flaky.admin.updateUser;
  flaky.admin.updateUser = async (uid, patch) => { attempts += 1; if (attempts === 1) throw new Error('blip'); return update(uid, patch); };
  const { result, lines } = await quietly(() => flaky.load('src/app/api/auth/password/reset/route.ts').POST(post('/api/auth/password/reset', resetBody)));
  assert.equal(result.status, 200);
  assert.equal(attempts, 2, 'one retry');
  assert.deepEqual(lines.map((line) => line.stage), ['verify_email']);
  assert.equal((await result.json()).verified, true);
  assert.deepEqual(flaky.calls.revoked, ['uid-1']);

  const broken = world({ users: [{ email: 'person@example.com', emailVerified: false, providerData: [] }] });
  broken.admin.updateUser = async () => { throw new Error('down'); };
  broken.admin.revokeRefreshTokens = async () => { throw new Error('revoke down'); };
  const out = await quietly(() => broken.load('src/app/api/auth/password/reset/route.ts').POST(post('/api/auth/password/reset', resetBody)));
  assert.equal(out.result.status, 200, 'the password is saved, so never a 500');
  const answer = await out.result.json();
  assert.equal(answer.verified, false);
  assert.equal(answer.sessionsEnded, false);
  assert.equal(answer.message, copyModule.passwordCopy.action.savedVerifyPending);
  assert.ok(out.lines.every((line) => line.event === 'password_reset_tail_failed' && line.severity === 'ERROR'));
  assert.deepEqual(out.lines.map((line) => line.stage), ['verify_email', 'verify_email_retry', 'end_sessions']);
});

test('reset: a failing account lookup after the code is spent is logged and answered as saved, not a 500', async () => {
  const w = world({ users: [{ ...PASSWORD_USER, email: 'person@example.com' }] });
  w.admin.getUserByEmail = async () => { throw new Error('lookup down'); };
  const out = await quietly(() => w.load('src/app/api/auth/password/reset/route.ts').POST(post('/api/auth/password/reset', resetBody)));
  assert.equal(out.result.status, 200);
  const answer = await out.result.json();
  assert.deepEqual([answer.verified, answer.firstSignUp, answer.message], [false, false, copyModule.passwordCopy.action.savedVerifyPending]);
  assert.deepEqual(out.lines.map((line) => line.stage), ['find_user_before', 'find_user']);
});

test('reset: an expired or used code is reported as an invalid link, an outage as unavailable', async () => {
  const w = world();
  const { POST } = w.load('src/app/api/auth/password/reset/route.ts');
  world.fetchAnswer = () => Response.json({ error: { message: 'EXPIRED_OOB_CODE' } }, { status: 400 });
  assert.equal((await (await POST(post('/api/auth/password/reset', { oobCode: 'AbC123_-xyZ987', password: 'Abcdefgh1!' }))).json()).code, 'INVALID_CODE');
  world.fetchAnswer = () => Response.json({ error: { message: 'INTERNAL' } }, { status: 500 });
  assert.equal((await POST(post('/api/auth/password/reset', { oobCode: 'AbC123_-xyZ987', password: 'Abcdefgh1!' }))).status, 503);
  assert.equal(w.calls.revoked.length, 0);
  world.fetchAnswer = () => Response.json({ email: 'person@example.com' });
});

// ---------- updated route: token problems are 401, our own failures are logged 503 ----------
async function callUpdated(w, body, { user = { uid: 'uid-1' } } = {}) {
  world.signedIn = user;
  const errors = [];
  // The policy adapter also logs every 5xx (`server_error`); only this route's own failure lines are collected.
  const original = console.error; console.error = (line) => { const entry = JSON.parse(line); if (entry.event === 'password_updated_failed') errors.push(entry); };
  try {
    const response = await w.load('src/app/api/auth/password/updated/route.ts').POST(post('/api/auth/password/updated', body));
    return { response, errors };
  } finally { console.error = original; world.signedIn = undefined; }
}
const fresh = () => ({ uid: 'uid-1', auth_time: Math.floor(Date.now() / 1000) });

test('updated: a rejected ID token is 401 and is not logged as a failure', async () => {
  for (const code of ['auth/id-token-expired', 'auth/id-token-revoked', 'auth/argument-error', 'auth/invalid-id-token']) {
    const w = world({ users: [PASSWORD_USER] });
    w.admin.verifyIdToken = async () => { throw Object.assign(new Error('bad'), { code }); };
    const { response, errors } = await callUpdated(w, { change: 'changed', idToken: 'x' });
    assert.equal(response.status, 401, code);
    assert.deepEqual(errors, [], code);
    assert.equal(w.calls.revoked.length, 0);
  }
  const other = world({ users: [PASSWORD_USER] });
  other.admin.verifyIdToken = async () => ({ uid: 'someone-else', auth_time: Math.floor(Date.now() / 1000) });
  assert.equal((await callUpdated(other, { change: 'changed', idToken: 'x' })).response.status, 401);
});

test('updated: an unexpected Admin SDK failure is logged and answered 503, at every stage', async () => {
  const stages = [
    ['verify_token', (w) => { w.admin.verifyIdToken = async () => { throw Object.assign(new Error('network down'), { code: 'auth/internal-error' }); }; }, 'changed'],
    ['end_other_sessions', (w) => { w.admin.verifyIdToken = async () => fresh(); w.admin.revokeRefreshTokens = async () => { throw new Error('revoke failed'); }; }, 'changed'],
    ['record', (w) => { w.admin.verifyIdToken = async () => fresh(); w.admin.getUser = async () => { throw new Error('lookup failed'); }; }, 'added'],
  ];
  for (const [stage, arrange, change] of stages) {
    const w = world({ users: [PASSWORD_USER] });
    arrange(w);
    const { response, errors } = await callUpdated(w, { change, idToken: 'x' });
    assert.equal(response.status, 503, stage);
    assert.equal((await response.json()).code, 'UNAVAILABLE');
    assert.equal(errors.length, 1, stage);
    assert.equal(errors[0].event, 'password_updated_failed');
    assert.equal(errors[0].severity, 'ERROR');
    assert.equal(errors[0].stage, stage);
  }
});

test('updated: a fresh token of the signed-in account ends the other sign-ins', async () => {
  const w = world({ users: [PASSWORD_USER] });
  w.admin.verifyIdToken = async () => fresh();
  const { response, errors } = await callUpdated(w, { change: 'changed', idToken: 'x' });
  assert.equal(response.status, 200);
  assert.deepEqual(w.calls.revoked, ['uid-1']);
  assert.deepEqual(errors, []);
});

// ---------- session route ----------
function sessionRoute({ decoded, switchOn = true }) {
  const w = world({ switchOn });
  const created = [];
  const sessionStub = { FIVE_DAYS_MS: 1, SESSION_COOKIE: 'fz_session', sessionCookieOptions: () => ({ path: '/' }), isSameOrigin: () => true, readSessionCookie: async () => undefined, verifySession: async () => decoded, publicAppOrigin: () => ORIGIN, getCurrentUser: async () => null };
  const policyModule = loadPolicy({ '@/lib/auth/session': sessionStub }, { NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: ORIGIN });
  const module = loadModule('src/app/api/auth/session/route.ts', { env: { NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: ORIGIN }, stubs: {
    'next/headers': { cookies: async () => ({ get: (name) => (name === 'fz_csrf' ? { value: 'csrf' } : undefined) }) },
    'next/server': { NextResponse, after: () => {} },
    '@/lib/auth/session': sessionStub,
    '@/lib/auth/session-revocation': { revokeSessionCookie: async () => true },
    '@/lib/audience/signin-sync': { recordSignInContact: async () => {} },
    '@/lib/security/runtime-switch': { featureEnabled: async () => switchOn },
    '@/lib/security/policy': policyModule,
    'node:crypto': { timingSafeEqual },
    '@/lib/security/request-body': loadModule('src/lib/security/request-body.ts'),
    '@/lib/support/shared': loadModule('src/lib/support/shared.ts'),
    '@/lib/auth/session-cookie': loadModule('src/lib/auth/session-cookie.ts', { env: { NODE_ENV: 'production' } }),
    '@/lib/auth/firebase-admin': { adminAuth: () => ({ verifyIdToken: async () => decoded, createSessionCookie: async (value) => { created.push(value); return 'cookie'; } }) },
  } });
  return { module, created };
}
const sessionPost = (module) => module.POST(post('/api/auth/session', { idToken: 'id-token', csrfToken: 'csrf' }));
const nowSeconds = () => Math.floor(Date.now() / 1000);

test('POST /api/auth/session: a verified password sign-in opens a session only while the switch is on', async () => {
  const decoded = { uid: 'u', email: 'a@b.co', email_verified: true, auth_time: nowSeconds(), firebase: { sign_in_provider: 'password' } };
  const on = sessionRoute({ decoded });
  assert.equal((await sessionPost(on.module)).status, 200);
  assert.equal(on.created.length, 1);
  const off = sessionRoute({ decoded, switchOn: false });
  assert.equal((await sessionPost(off.module)).status, 401);
  assert.equal(off.created.length, 0);
});

test('POST /api/auth/session: unverified password, stale sign-in and unknown providers are rejected; Google still works', async () => {
  const fresh = nowSeconds();
  const cases = [
    [{ email_verified: false, auth_time: fresh, firebase: { sign_in_provider: 'password' } }, 401],
    [{ email_verified: false, auth_time: fresh, firebase: { sign_in_provider: 'google.com' } }, 401],
    [{ email_verified: true, auth_time: fresh - 600, firebase: { sign_in_provider: 'password' } }, 401],
    [{ email_verified: true, auth_time: fresh, firebase: { sign_in_provider: 'anonymous' } }, 401],
    [{ email_verified: true, auth_time: fresh, firebase: { sign_in_provider: 'google.com' } }, 200],
  ];
  for (const [claims, status] of cases) {
    const { module, created } = sessionRoute({ decoded: { uid: 'u', email: 'a@b.co', ...claims } });
    assert.equal((await sessionPost(module)).status, status, JSON.stringify(claims));
    assert.equal(created.length, status === 200 ? 1 : 0);
  }
});

// The real acceptedSession of src/lib/auth/session.ts, with a switch the test controls and a read counter.
function realAcceptedSession({ passwordSignIn }) {
  const reads = [];
  const module = loadModule('src/lib/auth/session.ts', { env: { NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: ORIGIN }, stubs: {
    'next/headers': { cookies: async () => ({ get: () => undefined }) },
    '@/lib/security/runtime-switch': { featureEnabled: async (feature) => { reads.push(feature); return feature === 'passwordSignIn' && passwordSignIn; } },
    './firebase-admin': { adminAuth: () => ({}) }, './session-revocation': { isSessionRevoked: async () => false },
  } });
  return { acceptedSession: module.acceptedSession, reads };
}

function sessionGet(claims, { passwordSignIn = true } = {}) {
  const { acceptedSession, reads } = realAcceptedSession({ passwordSignIn });
  const route = loadModule('src/app/api/auth/session/route.ts', { env: { NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: ORIGIN }, stubs: {
    'next/headers': { cookies: async () => ({ get: () => undefined }) }, 'next/server': { NextResponse, after: () => {} },
    '@/lib/auth/session': { readSessionCookie: async () => 'cookie', verifySession: async () => ({ uid: 'u', email: 'a@b.co', ...claims }), acceptedSession, isSameOrigin: () => true, FIVE_DAYS_MS: 1, SESSION_COOKIE: 'fz_session', sessionCookieOptions: () => ({}) },
    '@/lib/auth/session-revocation': {}, '@/lib/audience/signin-sync': {}, '@/lib/security/runtime-switch': {}, '@/lib/auth/firebase-admin': {}, 'node:crypto': { timingSafeEqual },
    '@/lib/security/request-body': {}, '@/lib/support/shared': {}, '@/lib/auth/session-cookie': { LEGACY_SESSION_COOKIE: 'fz_session', SESSION_COOKIE_NAMES: [], allSessionCookies: () => [] },
    '@/lib/security/policy': loadPolicy({ '@/lib/auth/session': { isSameOrigin: () => true, getCurrentUser: async () => null } }, {}),
  } });
  return { read: async () => (await (await route.GET(new Request(`${ORIGIN}/api/auth/session`))).json()).user, reads };
}

test('GET /api/auth/session reports a password session only when its address is verified', async () => {
  for (const [claims, signedIn] of [[{ email_verified: true, firebase: { sign_in_provider: 'password' } }, true], [{ email_verified: false, firebase: { sign_in_provider: 'password' } }, false], [{ email_verified: true, firebase: { sign_in_provider: 'google.com' } }, true]]) {
    assert.equal((await sessionGet(claims).read()) !== null, signedIn, JSON.stringify(claims));
  }
});

test('kill switch: with passwordSignIn off, GET /api/auth/session no longer reports a password session; Google is unaffected and never reads the switch', async () => {
  const password = { email_verified: true, firebase: { sign_in_provider: 'password' } };
  const google = { email_verified: true, firebase: { sign_in_provider: 'google.com' } };
  assert.equal(await sessionGet(password, { passwordSignIn: false }).read(), null);
  assert.notEqual(await sessionGet(password, { passwordSignIn: true }).read(), null);
  const g = sessionGet(google, { passwordSignIn: false });
  assert.notEqual(await g.read(), null);
  assert.deepEqual(g.reads, [], 'no switch read for Google sessions');
});

test('the provider-to-switch map names the password switch only', () => {
  assert.deepEqual(plain(providers.PROVIDER_SWITCH), { password: 'passwordSignIn' });
});

// ---------- operation registry ----------
test('the password operations are registered with per-client-address limits, bot checks and reasons', () => {
  const { operations } = loadModule('src/lib/security/operations.ts', { stubs: { '@/lib/headhunters/messages': { HEADHUNTER_API_ERRORS: { SIGN_IN: 'a', FORBIDDEN: 'b' } } } });
  const limits = loadModule('src/lib/security/rate-limit.ts', { stubs: { 'firebase-admin/firestore': {}, '@/lib/db/firestore': {}, 'node:crypto': { createHash } } });
  const expected = {
    'auth.password.register': ['auth.register', 'auth_register'],
    'auth.password.resetRequest': ['auth.resetRequest', 'auth_password_reset'],
    'auth.password.reset': ['auth.resetConfirm', undefined],
  };
  for (const [id, [anonymousLimit, humanCheck]] of Object.entries(expected)) {
    const operation = operations[id];
    assert.equal(operation.auth.kind, 'public', id);
    assert.ok(operation.auth.reason.length >= 20, id);
    assert.equal(operation.anonymousLimit, anonymousLimit, id);
    assert.equal(operation.humanCheck, humanCheck, id);
    assert.ok(Object.hasOwn(limits.anonymousLimits, anonymousLimit), `${anonymousLimit} has a limit`);
  }
  assert.equal(Object.hasOwn(operations, 'auth.password.resendVerification'), false, 'the resend route is gone: a repeated sign-up resends the link');
  assert.equal(Object.hasOwn(limits.anonymousLimits, 'auth.resendVerification'), false);
  for (const id of ['auth.password.updated', 'auth.password.methods']) { assert.equal(operations[id].auth.kind, 'user', id); assert.equal(operations[id].account, 'any', id); }
  assert.equal(operations['auth.password.updated'].limit, 'auth.passwordUpdate');
  assert.ok(Object.hasOwn(limits.actionLimits, 'auth.passwordUpdate'));
});

// ---------- browser components (source checks: the pages need a browser to run) ----------
test('sign-in | sign-up is an equal-width segmented tablist with keyboard arrows, and the small switch links are gone', () => {
  const form = readFileSync('src/components/password-auth.tsx', 'utf8');
  const css = readFileSync('src/components/password-auth.module.css', 'utf8');
  assert.match(form, /role="tablist"/);
  assert.match(form, /role="tab"/);
  assert.match(form, /aria-selected=\{mode === id\}/);
  assert.match(form, /tabIndex=\{mode === id \? 0 : -1\}/, 'roving tabindex');
  assert.match(form, /'ArrowLeft', 'ArrowRight', 'Home', 'End'/);
  assert.match(form, /role="tabpanel"/);
  assert.equal(form.split('{tabs}').length - 1, 2, 'the toggle sits above both the sign-in and the sign-up form');
  assert.match(form, /copy\.modeSignIn/);
  assert.match(form, /copy\.modeSignUp/);
  assert.doesNotMatch(form, /switchMode\('signup'\)\}>\{copy\.tabSignUp/, 'no small create-account link');
  assert.equal(form.split('copy.backToSignIn').length - 1, 1, 'only the forgot-password form keeps a back link');
  assert.match(form, /switchMode\('forgot'\)/, 'forgot password stays a small link');
  assert.match(copyFile(), /modeSignIn: 'התחברות'/);
  assert.match(copyFile(), /modeSignUp: 'הרשמה'/);
  assert.match(css, /grid-template-columns: 1fr 1fr/, 'equal width');
  assert.match(css, /\.tabs \.tab\.tabOn \{[^}]*background: #7558bd/, 'filled selected state');
  assert.match(css, /\.tabs \.tab \{[^}]*border: 0; border-radius: 9px; background: transparent/, 'scoped with two classes against .personal button');
});
function copyFile() { return readFileSync('src/lib/auth/password-copy.ts', 'utf8'); }

test('the sign-up form has no password field; the set-password step shows the rules, signs in and reports sign_up', () => {
  const form = readFileSync('src/components/password-auth.tsx', 'utf8');
  const signUp = form.slice(form.indexOf("if (mode === 'signup')"), form.indexOf('return <div>\n    {tabs}\n    {pendingGoogle'));
  assert.doesNotMatch(signUp, /type="password"|PasswordRules/);
  assert.doesNotMatch(form, /trackPasswordSignUp|resend-verification/);
  assert.match(form, /\{ email, firstName, lastName \}/);
  const action = readFileSync('src/components/auth-action.tsx', 'utf8');
  assert.match(action, /flow === 'signup'/);
  assert.match(action, /<PasswordRules/);
  assert.match(action, /signInWithEmailAndPassword/);
  assert.match(action, /createSiteSession/);
  assert.match(action, /trackPasswordSignUp\(\)/);
  assert.match(action, /if \(firstSignUp\) trackPasswordSignUp\(\); else await trackPasswordLogin\(\)/, 'sign_up only when the server says so');
  assert.match(action, /data\.firstSignUp === true/);
  assert.doesNotMatch(action, /applyActionCode|verifyEmail/);
});

// ---------- legal wording (Or, 14-12-26): new text only while the switch is on ----------
test('the approved email-and-password legal wording is shown only while the switch is on, the old wording otherwise', () => {
  const privacy = readFileSync('src/app/privacy/page.tsx', 'utf8');
  const terms = readFileSync('src/app/terms/page.tsx', 'utf8');
  const form = readFileSync('src/components/sign-in-options.tsx', 'utf8');
  for (const [source, pairs] of [
    [privacy, [
      ['הסיסמה נשמרת בשירות האימות של Google (Identity Platform) בצורה מגובבת (hash) ואינה נשמרת אצלנו. בקביעת סיסמה דרך קישור איפוס היא עוברת דרך שרתי השירות רק לבדיקת כללי הסיסמה.', 'סיסמה נמסרת ישירות לשירות האימות של Google.'],
      ['אימיילים לאימות כתובת, לאיפוס סיסמה ולחיבור חשבון Google קיים נשלחים על ידינו באמצעות Resend.', 'Google עשויה לשלוח אימייל אימות או איפוס סיסמה לבקשתכם.'],
      ['בהתחברות עם Google או בהרשמה עם אימייל וסיסמה מסונכרנים כתובת האימייל ושם פרטי ומשפחה (מחשבון Google או מטופס ההרשמה)', 'בהתחברות עם Google מסונכרנים כתובת האימייל ושם פרטי ומשפחה'],
      ['בצ׳אט התמיכה, בפעולות יצירה באמצעות AI (טיוטת פרופיל וטיוטת פרויקט), בהרשמה ובהתחברות עם סיסמה ובבקשות לאיפוס סיסמה', 'בצ׳אט התמיכה ובפעולות יצירה באמצעות AI (טיוטת פרופיל וטיוטת פרויקט)'],
    ]],
    [terms, [['אפשר להתחבר עם Google או עם אימייל וסיסמה. בחרו סיסמה ייחודית שאינה משמשת אתכם באתרים אחרים. התחברות עם Google וחיבור לרשת חברתית כפופים גם לתנאי הספק ולזמינותו.', 'התחברות עם Google, אם מוצעת, וחיבור לרשת חברתית כפופים גם לתנאי הספק ולזמינותו.']]],
    [form, [['הכניסה לחשבון מתבצעת באמצעות חשבון Google או באמצעות אימייל וסיסמה.', 'הכניסה והשימוש בחשבון מתבצעים באמצעות חשבון Google בלבד.']]],
  ]) {
    for (const [added, kept] of pairs) {
      const at = source.indexOf(added);
      assert.ok(at > 0 && source.indexOf(added, at + 1) < 0, added);
      assert.match(source.slice(Math.max(0, at - 40), at), /(passwordOn|passwordSignInEnabled) \? '$/, 'the new text is the on-branch');
      assert.match(source.slice(at + added.length, at + added.length + 6), /^' : '/, 'followed by the off-branch');
      assert.ok(source.indexOf(kept) > at, 'the old text stays as the off-branch');
    }
  }
  for (const source of [privacy, terms]) {
    assert.match(source, /passwordOn = await featureEnabled\('passwordSignIn'\)/);
    assert.match(source, /export const dynamic = 'force-dynamic'/);
  }
});

// ---------- in-page sign-in dialog (Or, 14-12-26): no redirect; the switch decides dialog or direct Google ----------
test('/signin and the dialog share one sign-in options component', () => {
  const read = (path) => readFileSync(path, 'utf8');
  const page = read('src/components/sign-in-form.tsx');
  const dialog = read('src/components/sign-in-dialog.tsx');
  assert.match(page, /<SignInOptions onSignedIn=\{goNext\}/);
  assert.match(page, /window\.location\.assign\(safeNextPath\(next\)\)/, 'the page still follows next=');
  assert.match(dialog, /<SignInOptions onSignedIn=\{\(\) => window\.location\.reload\(\)\}/, 'the dialog stays on the page and reloads it');
  assert.doesNotMatch(dialog, /location\.(assign|href)|router\.push/);
  const options = read('src/components/sign-in-options.tsx');
  assert.match(options, /המשך עם Google/);
  assert.ok(options.indexOf('המשך עם Google') < options.indexOf('<PasswordAuth'), 'Google first, then email');
  assert.match(options, /dynamic\(\(\) => import\('\.\/password-auth'\)/, 'the email form is lazy-loaded');
  assert.match(options, /legal-inline-notice/, 'the legal note is part of the shared content');
});

test('the dialog is a native modal <dialog> with label, backdrop close, portal and mobile sheet', () => {
  const dialog = readFileSync('src/components/sign-in-dialog.tsx', 'utf8');
  assert.match(dialog, /<dialog /);
  assert.match(dialog, /showModal\(\)/);
  assert.match(dialog, /aria-labelledby=\{titleId\}/);
  assert.match(dialog, /dir="rtl"/);
  assert.match(dialog, /event\.target === event\.currentTarget\) onClose\(\)/, 'backdrop click closes');
  assert.match(dialog, /onClose=\{onClose\}/, 'Esc (the native close event) closes');
  assert.match(dialog, /createPortal\(/, 'rendered on <body>, clear of page-level button rules');
  assert.doesNotMatch(dialog, /style=\{/, 'no inline styles (CSP)');
  const css = readFileSync('src/components/sign-in-dialog.module.css', 'utf8');
  assert.match(css, /@media \(max-width: 600px\)[\s\S]*width: 100%;[\s\S]*margin: auto 0 0/, 'full-width bottom sheet on mobile');
  assert.match(css, /\.head \.dialogClose/, 'button rules carry a second class');
});

test('the header button opens the dialog only while the switch is on, otherwise it fires the Google popup directly', () => {
  const header = readFileSync('src/components/auth-control.tsx', 'utf8');
  assert.match(header, /onClick=\{passwordEnabled \? \(\) => \{ setError\(''\); setDialogOpen\(true\); \} : signInWithGoogle\}/);
  assert.match(header, /const passwordEnabled = authClient\?\.passwordSignInEnabled === true/);
  assert.match(header, /\{passwordEnabled && dialogOpen && <SignInDialog /);
  assert.doesNotMatch(header, /PasswordAuth|passwordStyles|role="dialog"/, 'the small header panel is gone');
  assert.match(header, /sdk\.signInWithPopup\(auth, new sdk\.GoogleAuthProvider\(\)\)/, 'the direct Google popup is unchanged');
  assert.match(header, /<GoogleMark \/>/, 'same Google logo');
});

test('in-page /signin links open the dialog only when the switch is on and fall back to the link', () => {
  const link = readFileSync('src/components/sign-in-link.tsx', 'utf8');
  assert.match(link, /if \(await passwordSignInAvailable\(\)\) setOpen\(true\);\s*else window\.location\.assign\(href\)/);
  assert.match(link, /event\.metaKey \|\| event\.ctrlKey/, 'modified clicks keep the normal link behaviour');
  for (const file of ['trial-status', 'studio-tools', 'feedback-ideas', 'workspace-home', 'discovery/public-content']) {
    const source = readFileSync(`src/components/${file}.tsx`, 'utf8');
    assert.match(source, /<SignInLink/, file);
    assert.doesNotMatch(source, /<Link[^>]*href="\/signin"/, file);
  }
  const client = readFileSync('src/lib/auth/password-switch-client.ts', 'utf8');
  assert.match(client, /passwordSignInEnabled === true/);
});

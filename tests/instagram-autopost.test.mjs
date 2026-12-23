// Instagram auto-post (src/lib/instagram): who may be posted, what the text says, that it is dark until configured,
// and that a project is posted once however often things are retried.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadModule } from './helpers/load-ts.mjs';
import { createFakeFirestore, DELETE_FIELD } from './helpers/fake-firestore.mjs';

const SITE = 'https://freelance-place.com';
const ON = { NEXT_PUBLIC_SITE_URL: SITE, INSTAGRAM_AUTOPOST_ENABLED: 'true', INSTAGRAM_IG_USER_ID: '17840000000000000', INSTAGRAM_ACCESS_TOKEN: 'token' };
const open = { title: 'עיצוב לוגו', description: 'תיאור הפרויקט', category: 'עיצוב וגרפיקה', skills: ['Figma'], status: 'open', ownerUid: 'owner-1', budget: '₪3,000–5,000', deadline: '2–4 שבועות' };
const project = { slug: 'p1', employmentType: 'freelance', ...open };
const plain = (value) => JSON.parse(JSON.stringify(value));
const content = loadModule('src/lib/instagram/content.ts', { env: ON });

test('eligibility: only open public projects of real members', () => {
  assert.equal(content.isInstagramEligible(open), true);
  for (const [label, patch] of Object.entries({
    closed: { status: 'closed' }, archived: { status: 'archived' }, private: { visibility: 'private' }, sample: { sample: true }, unreal: { unreal: true },
    agent: { owner: { kind: 'ai-agent' } }, untitled: { title: ' ' },
  })) assert.equal(content.isInstagramEligible({ ...open, ...patch }), false, label);
  // An external listing has its own shape and states, and is never `open`.
  assert.equal(content.isInstagramEligible({ status: 'active', title: 't', sourceId: 'drushimavodot' }), false);
  assert.equal(content.isInstagramEligible(undefined), false);
});

test('caption: Hebrew template with the facts, the share link and fixed hashtags', () => {
  const caption = content.buildCaption(project);
  for (const part of ['עיצוב לוגו', 'תחום: עיצוב וגרפיקה', 'תקציב: ₪3,000–5,000', 'לוח זמנים: 2–4 שבועות', `${SITE}/?project=p1`, '#פרילנס #פרילנסרים #עבודהמהבית #עיצובגרפי', 'הגישו הצעה']) {
    assert.ok(caption.includes(part), part);
  }
  assert.equal(content.buildFirstComment(project), `הגישו הצעה: ${SITE}/?project=p1`);
  assert.ok(content.buildCaption({ ...project, employmentType: 'employee' }).includes('הגישו מועמדות'));
});

test('caption: user text cannot mention, tag, link or overflow', () => {
  const caption = content.buildCaption({ ...project, title: `@someone ＠other #spam ##x https://evil.example www.evil.example a@b.com C# ${'א'.repeat(5000)}`, budget: '@x', deadline: 'שורה\n#tag' });
  for (const banned of ['@', '#spam', '##', 'evil.example', '#tag']) assert.ok(!caption.includes(banned), banned);
  assert.ok(caption.includes('C#'));
  assert.ok(Array.from(caption).length <= content.CAPTION_LIMIT);
  assert.ok(caption.includes(`${SITE}/?project=p1`), 'the link is never cut off');
});

test('Hebrew lines are reordered like a browser does, and wrapped in reading order', () => {
  const text = loadModule('src/lib/instagram/text.ts');
  assert.equal(text.visualLine('₪3,000–5,000'), '₪3,000–5,000');
  assert.equal(text.visualLine('2–4 שבועות'), 'תועובש 4–2');
  assert.equal(text.visualLine('עד ₪5,000'), '₪5,000 דע');
  const byLength = (value) => value.length;
  assert.deepEqual(plain(text.wrapText('אחת שתים שלוש ארבע', 9, 1, 400, 5, byLength)), ['אחת שתים', 'שלוש ארבע']);
  assert.deepEqual(plain(text.wrapText('אחת שתים שלוש ארבע', 9, 1, 400, 1, byLength)), ['אחת שתים…']);
  assert.equal(text.drawable('שָׁלוֹם 🚀 ok'), 'שלום ok');
});

test('dark switch: credentials exist only with the switch and both values', () => {
  const of = (env) => loadModule('src/lib/instagram/config.ts', { env }).instagramCredentials();
  assert.ok(of(ON));
  for (const missing of ['INSTAGRAM_AUTOPOST_ENABLED', 'INSTAGRAM_IG_USER_ID', 'INSTAGRAM_ACCESS_TOKEN']) assert.equal(of({ ...ON, [missing]: '' }), null, missing);
  assert.equal(of({ ...ON, INSTAGRAM_AUTOPOST_ENABLED: 'TRUE' }), null);
});

async function publishedHook(env, record) {
  const scheduled = []; const queued = [];
  const events = loadModule('src/lib/projects/events.ts', { env, stubs: {
    'next/cache': { revalidateTag() {} }, 'next/server': { after: (task) => scheduled.push(task) },
    '@/lib/seo/indexnow': { submitIndexNow: async () => {} }, '@/lib/seo/registry': { pageByPath: () => undefined },
    '@/lib/instagram/queue': { enqueueInstagramPost: async (slug) => { queued.push(slug); } },
  } });
  events.onProjectPublished('p1', record);
  for (const task of scheduled) await task();
  events.onProjectChanged('p2', record);
  return { scheduled: scheduled.length, queued };
}

test('publishing queues a post only when configured and eligible; dark adds no work', async () => {
  assert.deepEqual((await publishedHook(ON, open)).queued, ['p1']);
  const dark = await publishedHook({ NEXT_PUBLIC_SITE_URL: SITE }, open);
  assert.deepEqual(dark.queued, []);
  assert.equal(dark.scheduled, 2, 'only the IndexNow pings');
  assert.deepEqual((await publishedHook(ON, { ...open, sample: true })).queued, []);
});

function harness({ record = open, account = null } = {}) {
  const db = createFakeFirestore({ projects: { p1: record } });
  const logs = [];
  const stubs = {
    '@/lib/db/firestore': { firestore: () => db },
    'firebase-admin/firestore': { FieldValue: { delete: () => DELETE_FIELD } },
    '@/lib/db/projects': { toPublicProject: (slug, data) => ({ slug, employmentType: 'freelance', ...data }) },
    '@/lib/security/marketplace-policy': { accountWriteDenied: async () => account },
    '@/lib/observability/failure-log': { logFailure: (event, fields, severity) => logs.push({ event, severity, ...fields }), errorMessage: (error) => error.message },
    'node:crypto': { createHash },
  };
  const queue = loadModule('src/lib/instagram/queue.ts', { env: ON, stubs });
  const publish = loadModule('src/lib/instagram/publish.ts', { env: ON, stubs });
  const calls = []; const failures = {}; const statuses = {}; let ids = 0;
  const fail = (stage) => { if (failures[stage]?.shift()) throw new Error(`${stage} failed`); };
  const client = {
    createContainer: async (params) => { fail('create'); const id = `c${++ids}`; statuses[id] = 'FINISHED'; calls.push(['create', params.media_type || 'FEED', params.image_url]); return id; },
    containerStatus: async (id) => statuses[id],
    publish: async (id) => { fail('publish'); statuses[id] = 'PUBLISHED'; calls.push(['publish', id]); fail('publishResponse'); return `m-${id}`; },
    comment: async (mediaId, message) => { fail('comment'); calls.push(['comment', mediaId, message]); return 'x'; },
  };
  let now = 1_000_000;
  const run = () => publish.processDueInstagramPosts({ userId: '1', accessToken: 't' }, { client, sleep: async () => {}, now: () => now });
  return { db, queue, calls, failures, logs, run, tick: (ms) => { now += ms; }, enqueue: () => queue.enqueueInstagramPost('p1', now), job: () => db.docs('instagramPosts').p1, published: () => calls.filter(([name]) => name === 'publish').length };
}

test('a queued project waits ten minutes, is posted as feed image, comment and story, and only once', async () => {
  const h = harness();
  assert.equal(await h.enqueue(), true);
  assert.equal(await h.enqueue(), false);
  assert.equal((await h.run()).due, 0);
  h.tick(10 * 60_000);
  assert.equal((await h.run()).done, 1);
  assert.deepEqual(plain(h.calls), [
    ['create', 'FEED', `${SITE}/social/instagram/p1/post`], ['publish', 'c1'], ['comment', 'm-c1', `הגישו הצעה: ${SITE}/?project=p1`],
    ['create', 'STORIES', `${SITE}/social/instagram/p1/story`], ['publish', 'c2'],
  ]);
  assert.equal(h.job().state, 'done');
  assert.equal(h.job().nextAt, undefined);
  h.tick(60 * 60_000);
  assert.equal(await h.enqueue(), false, 'a finished project cannot be queued again');
  assert.equal((await h.run()).due, 0);
  assert.equal(h.calls.length, 5);
});

test('a retry repeats only what is missing, including after a publish whose answer was lost', async () => {
  const h = harness();
  h.failures.comment = [true];
  h.failures.publishResponse = [false, true]; // the story is published, the answer never arrives
  await h.enqueue(); h.tick(10 * 60_000);
  assert.equal((await h.run()).retry, 1);
  assert.equal(h.published(), 2);
  h.tick(60 * 60_000);
  assert.equal((await h.run()).done, 1);
  assert.equal(h.published(), 2, 'nothing published twice');
  assert.equal(h.calls.filter(([name]) => name === 'comment').length, 1);
});

test('retries are limited, and the last failure is an ERROR', async () => {
  const h = harness();
  h.failures.create = Array(20).fill(true);
  await h.enqueue();
  for (let i = 0; i < 8; i++) { h.tick(2 * 60 * 60_000); await h.run(); }
  assert.equal(h.job().state, 'failed');
  assert.equal(h.job().attempts, 5);
  assert.equal(h.logs.at(-1).severity, 'ERROR');
});

test('eligibility is checked again at publish time, and stale entries are dropped', async () => {
  for (const options of [{ record: { ...open, status: 'closed' } }, { record: { ...open, sample: true } }, { account: { status: 403 } }]) {
    const h = harness(options);
    await h.enqueue(); h.tick(10 * 60_000);
    assert.equal((await h.run()).skipped, 1);
    assert.equal(h.calls.length, 0);
    assert.equal(h.job().state, 'skipped');
  }
  const stale = harness();
  await stale.enqueue(); stale.tick(3 * 24 * 60 * 60_000);
  assert.equal((await stale.run()).skipped, 1);
  assert.equal(stale.calls.length, 0);
});

test('both routes are dark: 503 from the sweep, 404 for the images', async () => {
  const stubs = {
    '@/lib/security/policy': { route: (_id, _options, handler) => handler },
    '@/lib/instagram/publish': { processDueInstagramPosts: async () => assert.fail('must not run') },
    '@/lib/instagram/render': { isImageFormat: () => true, renderInstagramImage: async () => assert.fail('must not render') },
    '@/lib/db/firestore': { firestore: () => assert.fail('must not read') },
    '@/lib/db/projects': { toPublicProject: () => ({}) },
    '@/lib/security/runtime-switch': { featureEnabled: async () => false },
  };
  const env = { NEXT_PUBLIC_SITE_URL: SITE };
  const sweep = await loadModule('src/app/api/maintenance/instagram/route.ts', { env, stubs }).POST({});
  assert.equal(sweep.status, 503);
  assert.deepEqual(await sweep.json(), { error: 'INSTAGRAM_NOT_CONFIGURED' });
  const image = await loadModule('src/app/social/instagram/[slug]/[format]/route.ts', { env, stubs }).GET({ request: new Request(`${SITE}/social/instagram/p1/post`) });
  assert.equal(image.status, 404);
  // Configured, but stopped through runtimeSwitches/instagramAutopost: nothing is published.
  const stopped = await loadModule('src/app/api/maintenance/instagram/route.ts', { env: ON, stubs }).POST({});
  assert.equal(stopped.status, 503);
});

test('the image route answers 404 for a project that may not be posted', async () => {
  const stubs = {
    '@/lib/security/policy': { route: (_id, _options, handler) => handler },
    '@/lib/instagram/render': { isImageFormat: (value) => value === 'post', renderInstagramImage: async () => Buffer.from('jpeg') },
    '@/lib/db/firestore': { firestore: () => createFakeFirestore({ projects: { p1: open, s1: { ...open, sample: true }, c1: { ...open, status: 'closed' } } }) },
    '@/lib/db/projects': { toPublicProject: (slug, data) => ({ slug, ...data }) },
  };
  const { GET } = loadModule('src/app/social/instagram/[slug]/[format]/route.ts', { env: ON, stubs });
  const get = (path) => GET({ request: new Request(`${SITE}/social/instagram/${path}`) });
  const ok = await get('p1/post');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/jpeg');
  for (const path of ['s1/post', 'c1/post', 'missing/post', 'p1/reel']) assert.equal((await get(path)).status, 404, path);
});

const closed = { ...open, status: 'closed' };
const notBackfillable = {
  archived: { ...open, status: 'archived' }, private: { ...closed, visibility: 'private' }, sample: { ...closed, sample: true },
  unreal: { ...closed, unreal: true }, agent: { ...closed, owner: { kind: 'ai-agent' } }, untitled: { ...closed, title: ' ' },
  external: { ...closed, origin: 'external' }, listing: { ...closed, sourceId: 'drushimavodot' },
};

test('backfill: accepts real open and closed projects, refuses synthetic, archived, external and duplicates', async () => {
  assert.equal(content.isBackfillEligible(open), true);
  assert.equal(content.isBackfillEligible(closed), true);
  for (const [label, record] of Object.entries(notBackfillable)) assert.equal(content.isBackfillEligible(record), false, label);
  const { backfillInstagramPosts } = loadModule('src/lib/instagram/backfill.ts', { env: ON });
  const db = createFakeFirestore({ projects: { c1: closed, p1: open, done: closed, ...notBackfillable }, instagramPosts: { done: { state: 'done' } } });
  const slugs = ['c1', ...Object.keys(notBackfillable), 'missing', 'ext:drushimavodot:1', 'done', 'c1', 'p1'];
  const options = { spacingMs: 60_000, now: 5_000 };
  const dry = await backfillInstagramPosts(db, slugs, { ...options, commit: false });
  assert.equal(db.writes.length, 0);
  assert.deepEqual(plain(dry.filter((result) => result.ok).map((result) => [result.slug, result.nextAt])), [['c1', 5_000], ['p1', 65_000]]);
  assert.equal(dry.filter((result) => !result.ok).length, slugs.length - 2);
  await backfillInstagramPosts(db, slugs, { ...options, commit: true });
  assert.deepEqual(db.writes.map((write) => [write.type, write.id]), [['create', 'c1'], ['create', 'p1']]);
  assert.deepEqual(plain(db.docs('instagramPosts').c1), { state: 'pending', attempts: 0, createdAt: 5_000, scheduledAt: 5_000, nextAt: 5_000, backfill: true, steps: {} });
  const again = await backfillInstagramPosts(db, ['c1', 'p1'], { ...options, commit: true });
  assert.ok(again.every((result) => !result.ok));
  assert.equal(db.writes.length, 2);
});

test('backfill: the sweep posts in the given order, with neutral wording for a closed project', async () => {
  const h = harness({ record: closed });
  const day = 24 * 60 * 60_000;
  await h.db.collection('projects').doc('a2').set(open);
  const { backfillInstagramPosts } = loadModule('src/lib/instagram/backfill.ts', { env: ON });
  // Queued in the order p1, a2 (not the order of their ids), far enough apart to outlive the 48-hour limit from queueing.
  await backfillInstagramPosts(h.db, ['p1', 'a2'], { spacingMs: 3 * day, now: 1_000_000, commit: true });
  assert.equal((await h.run()).done, 1);
  h.tick(3 * day);
  assert.equal((await h.run()).done, 1);
  assert.deepEqual(h.calls.filter(([name, type]) => name === 'create' && type === 'FEED').map(([, , url]) => url), [`${SITE}/social/instagram/p1/post`, `${SITE}/social/instagram/a2/post`]);
  const comments = h.calls.filter(([name]) => name === 'comment').map(([, , message]) => message);
  assert.deepEqual(comments, [`לפרטי הפרויקט: ${SITE}/?project=p1`, `הגישו הצעה: ${SITE}/?project=a2`]);
  const caption = content.buildCaption({ ...project, closed: true });
  assert.ok(caption.includes('פרויקט שפורסם ב־Freelance Place'));
  for (const claim of ['פרויקט חדש', 'הגישו']) assert.ok(!caption.includes(claim), claim);
});

test('backfill: the publish-time check still refuses a synthetic or archived project', async () => {
  for (const record of [notBackfillable.sample, notBackfillable.archived]) {
    const h = harness({ record });
    await h.db.collection('instagramPosts').doc('p1').set({ state: 'pending', attempts: 0, createdAt: 0, scheduledAt: 1_000_000, nextAt: 1_000_000, backfill: true, steps: {} });
    assert.equal((await h.run()).skipped, 1);
    assert.equal(h.calls.length, 0);
  }
});

test('the image route serves a closed project only while its own backfill entry is pending', async () => {
  const entry = { state: 'pending', backfill: true };
  const db = createFakeFirestore({
    projects: { queued: closed, normal: closed, finished: closed, other: closed, ...notBackfillable },
    instagramPosts: { queued: entry, normal: { state: 'pending' }, finished: { state: 'done', backfill: true }, ...Object.fromEntries(Object.keys(notBackfillable).map((slug) => [slug, entry])) },
  });
  const rendered = [];
  const { GET } = loadModule('src/app/social/instagram/[slug]/[format]/route.ts', { env: ON, stubs: {
    '@/lib/security/policy': { route: (_id, _options, handler) => handler },
    '@/lib/instagram/render': { isImageFormat: () => true, renderInstagramImage: async (value) => { rendered.push(value.closed); return Buffer.from('jpeg'); } },
    '@/lib/db/firestore': { firestore: () => db },
    '@/lib/db/projects': { toPublicProject: (slug, data) => ({ slug, ...data }) },
  } });
  const status = async (slug) => (await GET({ request: new Request(`${SITE}/social/instagram/${slug}/post`) })).status;
  assert.equal(await status('queued'), 200);
  assert.deepEqual(rendered, [true]);
  for (const slug of ['normal', 'finished', 'other', ...Object.keys(notBackfillable)]) assert.equal(await status(slug), 404, slug);
});

test('the images carry no LIVE pill, and a closed project gets the neutral badge', async () => {
  const { renderToStaticMarkup } = (await import('react-dom/server')).default;
  const React = (await import('react')).default;
  const { InstagramCard } = loadModule('src/lib/instagram/card.tsx', { env: ON });
  const { visualLine } = loadModule('src/lib/instagram/text.ts');
  const markup = (format, value) => renderToStaticMarkup(React.createElement(InstagramCard, { project: value, format, measure: (text, size) => text.length * size / 2 }));
  for (const format of ['post', 'story']) {
    assert.ok(!markup(format, project).includes('LIVE'), format);
    assert.ok(markup(format, project).includes(visualLine('פרויקט חדש')), format);
    const neutral = markup(format, { ...project, closed: true });
    assert.ok(neutral.includes(visualLine('פרויקט מהקהילה')) && !neutral.includes('LIVE'), format);
    for (const claim of ['פרויקט חדש', 'הגישו הצעה']) assert.ok(!neutral.includes(visualLine(claim)), claim);
  }
});

test('the backfill CLI checks its arguments before touching Firestore', () => {
  const run = (...args) => spawnSync(process.execPath, ['--experimental-transform-types', 'scripts/instagram/backfill.ts', ...args], { encoding: 'utf8', env: { ...process.env, GOOGLE_CLOUD_PROJECT: '' } });
  for (const args of [[], ['--slugs', 'a', '--spacing-minutes', '0', '--project', 'x'], ['--slugs', 'a', '--spacing-minutes', '5'], ['--nope']]) {
    const result = run(...args);
    assert.equal(result.status, 2, `${args.join(' ')}\n${result.stderr}`);
    assert.match(result.stderr, /usage: backfill\.ts/);
  }
});

test('the Graph client calls the documented endpoints with the token in a header', async () => {
  const seen = [];
  const { instagramClient } = loadModule('src/lib/instagram/client.ts');
  const client = instagramClient({ userId: '1', accessToken: 'secret' }, async (url, init) => { seen.push([init.method, url, init.headers.authorization, init.body]); return Response.json({ id: '9', status_code: 'FINISHED' }); });
  await client.createContainer({ image_url: 'https://x/y', media_type: 'STORIES' });
  await client.containerStatus('9');
  await client.publish('9');
  await client.comment('9', 'hi');
  const base = 'https://graph.instagram.com/v25.0';
  assert.deepEqual(seen.map(([method, url]) => `${method} ${url}`), [`POST ${base}/1/media`, `GET ${base}/9?fields=status_code`, `POST ${base}/1/media_publish`, `POST ${base}/9/comments`]);
  assert.ok(seen.every(([, url, auth]) => auth === 'Bearer secret' && !url.includes('secret')));
  const failing = instagramClient({ userId: '1', accessToken: 'secret' }, async () => Response.json({ error: { message: 'bad token', code: 190 } }, { status: 400 }));
  await assert.rejects(() => failing.publish('9'), (error) => error.code === 190 && error.status === 400);
});

test('the token: seeded from the environment, refreshed when due, persisted and never logged', async () => {
  const db = createFakeFirestore({});
  const logs = [];
  const { currentAccessToken } = loadModule('src/lib/instagram/token.ts', { stubs: {
    '@/lib/db/firestore': { firestore: () => db }, 'node:crypto': { createHash },
    '@/lib/observability/failure-log': { logFailure: (event, fields, severity) => logs.push({ event, severity, ...fields }) },
  } });
  const urls = []; let answer = () => Response.json({ access_token: 'second' });
  const fetcher = async (url) => { urls.push(url); return answer(); };
  const DAY = 24 * 60 * 60_000;
  const at = (day) => currentAccessToken('seed', fetcher, 1_000 + day * DAY);
  assert.equal(await at(0), 'seed');
  assert.equal(await at(0.5), 'seed');
  assert.equal(urls.length, 0);
  assert.equal(await at(2), 'second');
  assert.equal(urls[0], 'https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=seed');
  assert.equal(await at(31), 'second', 'younger than 30 days');
  assert.equal(urls.length, 1);
  answer = () => Response.json({ error: { message: 'no' } }, { status: 400 });
  assert.equal(await at(33), 'second', 'a failed refresh keeps the token');
  assert.equal(await at(33.001), 'second');
  assert.equal(urls.length, 2, 'retried at most hourly');
  assert.equal(await at(53), 'second');
  assert.deepEqual(logs.map((line) => line.severity), ['WARNING', 'ERROR']);
  assert.ok(!JSON.stringify(logs).includes('second'));
  assert.equal(await currentAccessToken('new-seed', fetcher, 1_000 + 54 * DAY), 'new-seed', 'a rotated secret wins');
  assert.equal(db.docs('instagramSecrets').token.accessToken, 'new-seed');
});

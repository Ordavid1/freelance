import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadModule } from './helpers/load-ts.mjs';
import { headhunterTagsOff } from './helpers/headhunter-stubs.mjs';

// Heavy views are loaded with next/dynamic only when opened; in tests they render nothing.
// Default imports of these packages need __esModule so the transpiled `import x from` resolves to the component.
const stubs = {
  'next/dynamic': { __esModule: true, default: () => () => null },
  'next/link': { __esModule: true, default: ({ href, children, prefetch, ...rest }) => createElement('a', { href: String(href), ...rest }, children) },
  'next/image': { __esModule: true, default: ({ src, alt, width, height, priority, ...rest }) => createElement('img', { src, alt, width, height, ...rest }) },
};
const load = (entry, extra = {}) => loadModule(entry, { stubs: { ...stubs, ...extra } });

const base = { title: 'פרויקט', category: 'פיתוח אתרים', description: 'תיאור מלא של הפרויקט.', budget: '₪1,000', deadline: 'גמיש', posted: 'פרויקט חדש', client: 'לקוח/ה', clientHistory: 'פרויקט ראשון', skills: ['עברית'], fit: 'x', activity: 'y', proposals: 0, status: 'open' };
const human = { ...base, slug: 'real-human-1', title: 'אתר לסטודיו אמיתי', createdAt: Date.now() - 1000 };
const agent = { ...base, slug: 'agent project/2', title: 'פרויקט של סוכן', sample: true, ownerKind: 'ai-agent', createdAt: Date.now() - 2000 };
const html = (props = {}) => {
  const { default: WorkspaceHome } = load('src/components/workspace-home.tsx');
  return renderToStaticMarkup(createElement(WorkspaceHome, props, createElement('section', null, createElement('h2', null, 'תוכן גילוי'))));
};
const demoSlugs = () => load('src/lib/data.ts').projects.map((project) => project.slug);

test('SSR markup carries no placeholder text and no zero-value personal KPIs', () => {
  const markup = html({ initialProjects: [human, agent] });
  for (const text of ['בודקים התחברות', 'טוענים את מצב החברות', 'בודקים גישה', 'studio-kpis', 'הפעילות שלך']) assert.ok(!markup.includes(text), `unexpected ${text}`);
  assert.doesNotMatch(markup, /<b>0<\/b>/);
});

test('the h1 is the first heading in the document', () => {
  const markup = html({ initialProjects: [human] });
  const headings = [...markup.matchAll(/<h([1-6])[\s>]/g)].map((match) => match[1]);
  assert.equal(headings[0], '1');
  assert.ok(markup.indexOf('<h1>') < markup.indexOf('<h2'));
  // The personal panel precedes the feed in the DOM (focus order is unchanged) but holds no heading.
  assert.ok(markup.indexOf('class="personal"') < markup.indexOf('<h1>'));
  const personal = markup.slice(markup.indexOf('class="personal"'), markup.indexOf('<main'));
  assert.doesNotMatch(personal, /<h[1-6]/);
});

test('until the viewer is known the home panel keeps its space but is hidden from everyone', () => {
  const markup = html({ initialProjects: [] });
  assert.match(markup, /class="panel-view is-pending"[^>]*aria-hidden="true"/);
  assert.match(markup, /class="auth-entry auth-pending" aria-hidden="true"/);
});

test('anonymous welcome copy replaces the personal KPIs', () => {
  const markup = html({ initialProjects: [] });
  for (const text of ['ברוכים הבאים.', 'התחברו כדי להקים פרופיל, להגיש הצעות ולנהל שיחות. אפשר לעיין בפרויקטים גם בלי חשבון.', 'התחברות והקמת פרופיל']) assert.ok(markup.includes(text), text);
  assert.match(markup, /<a href="\/signin" class="button button-dark welcome-cta">/);
});

test('server-provided projects are in the first paint next to the demo cards', () => {
  const markup = html({ initialProjects: [human, agent] });
  assert.ok(markup.includes('אתר לסטודיו אמיתי') && markup.includes('פרויקט של סוכן'));
  assert.equal((markup.match(/<article class="studio-project/g) || []).length, 2 + demoSlugs().length);
  assert.ok(markup.includes('מחפשים קול חדש למותג קפה מקומי'), 'demo cards stay merged');
});

test('open feed cards carry a share button instead of a link; built-in showcase and closed cards do not', () => {
  const closed = { ...base, slug: 'closed-project-3', title: 'פרויקט שנסגר', status: 'closed', createdAt: Date.now() - 3000 };
  const markup = html({ initialProjects: [human, agent, closed] });
  assert.ok(!markup.includes('href="/projects/'), 'no card links to the legacy project page');
  const cards = markup.split('<article ').slice(1);
  const shared = cards.filter((card) => card.includes('class="studio-share-project"'));
  assert.equal(shared.length, 2, 'the two open projects');
  assert.match(markup, /id="project-real-human-1"/);
  assert.ok(shared.every((card) => card.includes('project-summary has-share')));
  assert.ok(!shared.some((card) => card.includes('פרויקט שנסגר')));
  assert.doesNotMatch(markup, /<button[^>]*>(?:(?!<\/button>)[\s\S])*<a[\s>]/);
});

test('a share link opens the home page on that card', () => {
  const link = load('src/lib/projects/share-link.ts');
  const url = new URL(link.projectShareUrl('agent project/2'));
  assert.equal(url.pathname, '/');
  assert.equal(link.sharedProjectSlug(url.search), 'agent project/2');
  assert.equal(link.sharedProjectSlug('?x=1'), null);
  assert.equal(link.projectCardId('abc'), 'project-abc');
});

test('every showcase card is closed: the four built-in cards and any AI-agent project from the database', () => {
  const cards = load('src/lib/data.ts').projects;
  assert.ok(cards.length > 0);
  for (const card of cards) { assert.equal(card.sample, true, card.slug); assert.equal(card.status, 'closed', card.slug); }
  const closedAgent = { ...agent, slug: 'agent-closed-4', title: 'פרויקט סוכן סגור', status: 'closed' };
  const markup = html({ initialProjects: [closedAgent] });
  const rendered = markup.split('<article class="studio-project').slice(1);
  assert.equal(rendered.length, cards.length + 1);
  for (const card of rendered) {
    assert.ok(card.includes('project-closed-badge'), 'carries the closed tag');
    assert.ok(card.includes('ai-agent-badge'), 'keeps the AI-agent label');
    assert.ok(!card.includes('project-bottom'), 'no budget row inviting a proposal');
  }
});

test('the closed tag is reddish and stays readable', () => {
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
  const rule = css.match(/\.project-closed-badge\{([^}]*)\}/)?.[1];
  assert.ok(rule, 'closed tag rule exists');
  const colour = (property) => rule.match(new RegExp(`(?:^|;)${property}:(#[0-9a-f]{6})(?:;|$)`))?.[1];
  const rgb = (hex) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  const luminance = (hex) => { const [r, g, b] = rgb(hex).map((value) => { const channel = value / 255; return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
  const text = colour('color');
  const background = colour('background');
  assert.ok(text && background, 'text and background are plain hex colours');
  // Hue in degrees and HSL saturation: the old tag was a grey lilac (hue about 285), the new one is a red family tint.
  const hueAndSaturation = (hex) => {
    const [r, g, b] = rgb(hex).map((value) => value / 255);
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const delta = max - min;
    const hue = delta === 0 ? 0 : max === r ? (((g - b) / delta) % 6) * 60 : max === g ? ((b - r) / delta + 2) * 60 : ((r - g) / delta + 4) * 60;
    return { hue: (hue + 360) % 360, saturation: delta === 0 ? 0 : delta / (1 - Math.abs(max + min - 1)) };
  };
  for (const hex of [text, background]) { const { hue, saturation } = hueAndSaturation(hex); assert.ok((hue <= 20 || hue >= 340) && saturation >= 0.4, `${hex} is a red tone (hue ${Math.round(hue)}, saturation ${saturation.toFixed(2)})`); }
  assert.ok(contrast(text, background) >= 4.5, 'WCAG AA contrast for small text');
});

test('without server data (read failed) only the demo cards render and the client may fetch once', () => {
  const markup = html({ initialProjects: null });
  assert.ok(!markup.includes('אתר לסטודיו אמיתי'));
  assert.equal((markup.match(/<article class="studio-project/g) || []).length, demoSlugs().length);
  assert.ok(!markup.includes('studio-open-page'));
});

test('viewerFromSession only accepts a clearly signed-in session', () => {
  const { viewerFromSession, LOADING_VIEWER } = load('src/components/viewer-context.tsx');
  assert.equal(LOADING_VIEWER.status, 'loading');
  const user = { uid: 'u1', email: 'a@b.co', name: 'דנה', picture: null, extra: 'ignored' };
  assert.deepEqual(JSON.parse(JSON.stringify(viewerFromSession(true, { user }))), { status: 'signed-in', user: { uid: 'u1', email: 'a@b.co', name: 'דנה', picture: null } });
  for (const [ok, data] of [[true, { user: null }], [true, {}], [true, null], [true, { user: {} }], [true, { user: { uid: 5 } }], [false, { user }], [true, 'text']]) {
    assert.equal(viewerFromSession(ok, data).status, 'anonymous', JSON.stringify([ok, data]));
  }
});

test('account-only components render nothing visible while the viewer is unknown', () => {
  const { useViewer, ViewerProvider } = load('src/components/viewer-context.tsx');
  assert.throws(() => renderToStaticMarkup(createElement(() => { useViewer(); return null; })), /ViewerProvider/);
  assert.equal(typeof ViewerProvider, 'function');
  // AppShell mounts the provider with AuthControl and TrialStatus inside it.
  const { AppShell } = load('src/components/marketplace.tsx');
  const markup = renderToStaticMarkup(createElement(AppShell, { active: 'discover' }, createElement('p', null, 'תוכן')));
  for (const text of ['בודקים התחברות', 'טוענים את מצב החברות', 'trial-status']) assert.ok(!markup.includes(text), text);
  assert.match(markup, /auth-entry auth-pending/);
});

// Public reads are cached for 60 seconds and keep their cached value plain JSON.
function loadProjects(documents) {
  const cached = [];
  const queries = [];
  const snapshot = (id, data) => ({ id, exists: true, data: () => data, get: (key) => data[key] });
  // A chainable query that honours orderBy (document ID), startAfter and limit, like Firestore does.
  const query = (where, state = {}) => ({
    orderBy: (field) => query(where, { ...state, order: field }),
    startAfter: (cursor) => query(where, { ...state, after: cursor }),
    limit: (n) => query(where, { ...state, limit: n }),
    get: async () => {
      queries.push({ where, order: state.order, after: state.after, limit: state.limit });
      let docs = [...documents];
      if (state.order) docs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      if (state.after !== undefined) docs = docs.filter(([id]) => id > state.after);
      if (state.limit !== undefined) docs = docs.slice(0, state.limit);
      return { size: docs.length, docs: docs.map(([id, data]) => snapshot(id, data)) };
    },
  });
  const firestore = () => ({ collection: () => ({
    where: (...args) => query(args),
    doc: (id) => ({ get: async () => { const found = documents.find(([key]) => key === id); return found ? snapshot(...found) : { exists: false, get: () => undefined, data: () => undefined }; } }),
  }) });
  const module = loadModule('src/lib/db/projects.ts', { stubs: { '@/lib/db/headhunters': headhunterTagsOff, './firestore': { firestore }, 'firebase-admin/firestore': { FieldPath: { documentId: () => '__name__' } }, 'next/cache': { unstable_cache: (fn, keys, options) => { cached.push({ keys, options }); return fn; } } } });
  return { module, cached, queries };
}
const stamp = (ms) => ({ toMillis: () => ms });
const record = (over) => ({ status: 'open', title: 'כותרת', description: 'תיאור', createdAt: stamp(1000), ...over });

test('listFeedProjects mirrors the public feed: open and closed, listable, newest first, plain JSON', async () => {
  const { module, queries } = loadProjects([
    ['old', record({ createdAt: stamp(1000) })],
    ['new-closed', record({ status: 'closed', createdAt: stamp(3000) })],
    ['private', record({ visibility: 'private', createdAt: stamp(5000) })],
    ['sample', record({ sample: true, owner: { kind: 'ai-agent', name: 'סוכן' }, createdAt: stamp(2000) })],
    ['draft', record({ status: 'draft', createdAt: stamp(6000) })],
  ]);
  const items = await module.listFeedProjects();
  const plain = (value) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(queries[0]), { where: ['status', 'in', ['open', 'closed']], limit: 100 });
  assert.deepEqual(plain(items.map((item) => item.slug)), ['new-closed', 'sample', 'old']);
  assert.deepEqual(plain(items), items.map((item) => ({ ...item })).map(plain), 'cached value survives a JSON round trip');
  assert.equal(typeof items[0].createdAt, 'number');
});

test('listOpenProjects counts only discoverable projects against its cap, so showcase records cannot crowd real ones out', async () => {
  const showcase = (index, kind) => [`a-${String(index).padStart(3, '0')}`, record({ createdAt: stamp(index), ...(kind === 'sample' ? { sample: true, owner: { kind: 'ai-agent', name: 'סוכן' } } : kind === 'unreal' ? { unreal: true } : { owner: { kind: 'ai-agent' } }) })];
  const kinds = ['sample', 'unreal', 'owner'];
  const documents = [
    // 120 showcase records whose IDs sort before every real one: they would fill a plain limit(100).
    ...Array.from({ length: 120 }, (_, index) => showcase(index + 1, kinds[index % 3])),
    ['real-1', record({ createdAt: stamp(9001) })],
    ['real-2', record({ createdAt: stamp(9002) })],
    ['real-private', record({ visibility: 'private', createdAt: stamp(9003) })],
    ['real-closed', record({ status: 'closed', createdAt: stamp(9004) })],
  ];
  const { module, queries } = loadProjects(documents);
  const items = await module.listOpenProjects();
  assert.deepEqual(Array.from(items, (item) => item.slug), ['real-2', 'real-1']);
  assert.ok(items.every((item) => item.ownerKind === undefined && item.sample === undefined));
  // Two pages: the first holds 100 showcase records, the second continues after the last ID of the first.
  assert.equal(queries.length, 2);
  assert.deepEqual(Array.from(queries, (query) => [query.order, query.after, query.limit]), [['__name__', undefined, 100], ['__name__', 'a-100', 100]]);
  for (const query of queries) assert.deepEqual(Array.from(query.where), ['status', '==', 'open']);
});

test('listOpenProjects stops at 100 discoverable projects and reads no more pages than that needs', async () => {
  const documents = Array.from({ length: 250 }, (_, index) => [`real-${String(index).padStart(3, '0')}`, record({ createdAt: stamp(index) })]);
  const { module, queries } = loadProjects(documents);
  const items = await module.listOpenProjects();
  assert.equal(items.length, 100);
  assert.equal(queries.length, 1, 'a full first page of real projects needs no second read');
  assert.deepEqual(Array.from(items.slice(0, 2), (item) => item.slug), ['real-099', 'real-098'], 'newest first within the page');
});

test('listOpenProjects returns an empty list, not an error, when every open record is a showcase record', async () => {
  const { module, queries } = loadProjects([['seed-a', record({ sample: true, owner: { kind: 'ai-agent' } })], ['seed-b', record({ unreal: true })]]);
  assert.deepEqual(Array.from(await module.listOpenProjects()), []);
  assert.equal(queries.length, 1);
});

test('public project reads are cached for 60 seconds with project tags', async () => {
  const { module, cached } = loadProjects([['a b', record()]]);
  await module.listOpenProjects();
  await module.listFeedProjects();
  assert.equal((await module.getOpenProject('a b')).slug, 'a b');
  assert.equal(await module.getOpenProject('missing'), null);
  for (const { options } of cached) { assert.equal(options.revalidate, 60); assert.ok(options.tags.includes('projects')); }
  const perProject = cached.filter(({ keys }) => keys[0] === 'public-project');
  assert.equal(perProject.map(({ options }) => options.tags[1]).join('|'), 'project:a b|project:missing');
  assert.equal(perProject.map(({ keys }) => keys[1]).join('|'), 'a b|missing');
});

test('the separate close action remains available while proposal panels respect saved status', () => {
  const { ProjectProposals, CloseProjectButton } = load('src/components/project-proposals.tsx', {
    './viewer-context': { useViewer: () => ({ status: 'signed-in', user: { uid: 'owner' } }) },
  });
  const render = (initialStatus) => renderToStaticMarkup(createElement(ProjectProposals, { projectSlug: 'persisted-project', initialStatus }));
  const openMarkup = render('open');
  assert.match(openMarkup, /הצעות שהתקבלו/);
  assert.doesNotMatch(openMarkup, /סגירת הפרויקט/);
  const closeAction = renderToStaticMarkup(createElement(CloseProjectButton, { projectSlug: 'persisted-project', onClosed: () => {} }));
  assert.match(closeAction, /סגירת הפרויקט/);
  for (let refresh = 0; refresh < 2; refresh++) {
    const markup = render('closed');
    assert.match(markup, /הפרויקט סגור/);
    assert.doesNotMatch(markup, /סגירת הפרויקט/);
  }
});

test('the expanded card and the project page share one "what we need from you" text', () => {
  const presentation = load('src/lib/projects/presentation.ts');
  assert.equal(presentation.PROJECT_NEEDS_HEADING, 'מה נצטרך ממך');
  assert.match(presentation.projectNeedsText(true), /בהצעה שלך/);
  assert.match(presentation.projectNeedsText(false), /במועמדות שלך/);
  for (const file of ['src/components/workspace-home.tsx', 'src/app/projects/[slug]/page.tsx']) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.ok(source.includes('projectNeedsText(requiresQuote(employmentTypeOf(project)))'), file);
  }
});

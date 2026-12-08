import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadModule, projectRoot } from './helpers/load-ts.mjs';

// Slice 3, the section: model (parse, loader, chips, filters, paging) and static markup. Synthetic listings only.

const stubs = {
  './external-project-card': { ExternalProjectCard: ({ item }) => createElement('article', { 'data-card': item.slug }, item.title) },
  './external-report-dialog': { ExternalReportDialog: () => createElement('div', { 'data-dialog': '' }) },
};
const model = loadModule('src/lib/external/section-model.ts');
const section = loadModule('src/components/external-opportunities.tsx', { stubs });
const Section = section.default;

const NOW = Date.UTC(2026, 11, 8);
const item = (n, extra = {}) => ({
  origin: 'external', slug: `ext:drushimavodot:${n}`, sourceId: 'drushimavodot', sourceName: 'מקור לדוגמה',
  sourceUrl: `https://source.example/jobs/${n}`, title: `משרה לדוגמה ${n}`, organisation: 'חברה בדויה', location: 'תל אביב',
  market: 'israel', workMode: 'remote', applyMode: 'external-link', employmentKind: 'freelance', category: 'design', skills: [],
  postedAt: NOW - n * 1000, fetchedAt: NOW, expiresAt: NOW + 86_400_000, ...extra,
});
const many = (count) => Array.from({ length: count }, (_, i) => item(i + 1));
const sources = [{ id: 'drushimavodot', name: 'מקור לדוגמה', url: 'https://source.example/' }];
const plain = (value) => JSON.parse(JSON.stringify(value));
const render = (props) => renderToStaticMarkup(createElement(Section, props));
const response = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => { if (body instanceof Error) throw body; return body; } });

test('parseSectionResponse: null for malformed or empty, drops bad items', () => {
  assert.equal(model.parseSectionResponse(null), null);
  assert.equal(model.parseSectionResponse({}), null);
  assert.equal(model.parseSectionResponse({ items: [], sources }), null);
  assert.equal(model.parseSectionResponse({ items: [{ title: 'x' }] }), null);
  const parsed = model.parseSectionResponse({ items: [item(1), { ...item(2), sourceUrl: 'http://insecure.example/' }, { ...item(3), postedAt: 'yesterday' }, 7], sources: [...sources, { id: 'x', name: 'y', url: 'javascript:alert(1)' }] });
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.sources.length, 1);
});

test('loadSection: 401, 500, network error, malformed json and empty items all give null', async () => {
  const signal = new AbortController().signal;
  assert.equal(await model.loadSection(response(401, { error: 'x' }), signal), null);
  assert.equal(await model.loadSection(response(500, {}), signal), null);
  assert.equal(await model.loadSection(async () => { throw new TypeError('network'); }, signal), null);
  assert.equal(await model.loadSection(response(200, new SyntaxError('bad json')), signal), null);
  assert.equal(await model.loadSection(response(200, { items: [], sources }), signal), null);
  assert.equal(await model.loadSection(response(200, { items: 'nope' }), signal), null);
});

test('loadSection: one GET with the agreed options', async () => {
  const calls = [];
  const data = await model.loadSection(async (url, init) => { calls.push([url, init]); return response(200, { items: [item(1)], sources })(); }, undefined);
  assert.equal(data.items.length, 1);
  assert.equal(calls[0][0], '/api/external/projects');
  assert.equal(calls[0][1].credentials, 'same-origin');
  assert.equal(calls[0][1].cache, 'no-store');
  assert.equal(calls[0][1].headers.Accept, 'application/json');
});

test('buildChips and the market row', () => {
  const israel = model.buildChips(many(3));
  assert.equal(israel.showMarket, false);
  assert.deepEqual(plain(israel.workModes), ['remote']);
  assert.deepEqual(plain(israel.categories), ['design']);
  const mixed = model.buildChips([item(1), item(2, { market: 'abroad', workMode: 'unknown', category: 'writing-marketing' })]);
  assert.equal(mixed.showMarket, true);
  assert.deepEqual(plain(mixed.markets), ['israel', 'abroad']);
  assert.deepEqual(plain(mixed.workModes), ['remote'], 'unknown work mode has no chip');
  assert.equal(model.buildChips([item(1, { market: 'abroad' })]).showMarket, true);
});

test('applyFilters and categoryLabel', () => {
  const items = [item(1), item(2, { workMode: 'hybrid' }), item(3, { market: 'abroad', category: 'video-animation' })];
  const none = { workMode: null, category: null, market: null };
  assert.equal(model.applyFilters(items, none).length, 3);
  assert.deepEqual(plain(model.applyFilters(items, { ...none, workMode: 'hybrid' }).map((i) => i.slug)), ['ext:drushimavodot:2']);
  assert.equal(model.applyFilters(items, { ...none, market: 'abroad', category: 'video-animation' }).length, 1);
  assert.equal(model.applyFilters(items, { ...none, market: 'abroad', category: 'design' }).length, 0);
  assert.equal(model.categoryLabel('design'), 'עיצוב ומיתוג');
  assert.equal(model.categoryLabel('unknown-slug'), 'unknown-slug');
});

test('paging helper reveals 12 more per press until the end', () => {
  assert.equal(model.FIRST_PAGE, 12);
  let shown = model.FIRST_PAGE;
  assert.equal(model.hasMore(shown, 30), true);
  shown = model.nextShown(shown, 30); assert.equal(shown, 24);
  shown = model.nextShown(shown, 30); assert.equal(shown, 30);
  assert.equal(model.hasMore(shown, 30), false);
  assert.equal(model.hasMore(12, 12), false);
});

test('no initialData renders nothing on the server (effects do not run)', () => {
  assert.equal(render({}), '');
});

test('empty initialData renders nothing', () => {
  assert.equal(render({ initialData: { items: [], sources } }), '');
});

test('30 items: heading, intro, 12 cards, show-more button, source footer', () => {
  const html = render({ initialData: { items: many(30), sources } });
  assert.match(html, /<section[^>]*aria-labelledby="/);
  assert.match(html, /הזדמנויות מהרשת/);
  assert.equal(html.match(/data-card=/g).length, 12);
  assert.match(html, /data-analytics-id="external-show-more"[^>]*>הצג עוד</);
  assert.match(html, /href="https:\/\/source\.example\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer nofollow"/);
  assert.match(html, /מקור לדוגמה \(נפתח בכרטיסייה חדשה\)/);
  assert.match(html, /aria-pressed="true"/);
  assert.doesNotMatch(html, /data-dialog/);
});

test('12 or fewer items: no show-more button', () => {
  const html = render({ initialData: { items: many(12), sources } });
  assert.equal(html.match(/data-card=/g).length, 12);
  assert.doesNotMatch(html, /external-show-more/);
});

test('market chip row is hidden for all-Israel and shown with one abroad item', () => {
  assert.doesNotMatch(render({ initialData: { items: many(3), sources } }), /מחוץ לישראל/);
  const html = render({ initialData: { items: [...many(3), item(9, { market: 'abroad' })], sources } });
  assert.match(html, /מחוץ לישראל/);
  assert.match(html, /בישראל/);
});

test('the section module never imports the project feed, data layer or reader', () => {
  for (const file of ['src/components/external-opportunities.tsx', 'src/lib/external/section-model.ts']) {
    const source = readFileSync(`${projectRoot}/${file}`, 'utf8');
    assert.doesNotMatch(source, /@\/lib\/projects\/feed/);
    assert.doesNotMatch(source, /@\/lib\/data/);
    assert.doesNotMatch(source, /db\/external-projects/);
  }
});

test('each chip row is a named group, so identical "הכול" buttons are told apart', () => {
  const html = render({ initialData: { items: [...many(3), item(9, { market: 'abroad' })], sources } });
  for (const label of ['אופן עבודה', 'תחום', 'מיקום']) assert.match(html, new RegExp(`role="group" aria-label="${label}"`));
});

test('the sources footer shows the feed\'s full attribution string, domain part included', () => {
  const full = 'דרושים - עבודות (drushimavodot.co.il)';
  const html = render({ initialData: { items: many(2), sources: [{ id: 'drushimavodot', name: full, url: 'https://www.drushimavodot.co.il/' }] } });
  assert.match(html, /דרושים - עבודות \(drushimavodot\.co\.il\)/);
});

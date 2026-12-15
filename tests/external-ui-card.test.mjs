import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadModule } from './helpers/load-ts.mjs';

// External listing card: honesty rules of plan section 5, offline, static markup.
const styles = new Proxy({}, { get: (_t, key) => (key === '__esModule' ? undefined : String(key)) });
const mod = loadModule('src/components/external-project-card.tsx', { stubs: { './external-project-card.module.css': { __esModule: true, default: styles } } });
const { ExternalProjectCard, formatPay, formatRelative, isSafeHttpsUrl } = mod;

const NOW = Date.UTC(2026, 11, 8, 12);
const item = (extra = {}) => ({
  origin: 'external', slug: 'ext:drushimavodot:123', sourceId: 'drushimavodot', sourceName: 'דרושים אבודות', sourceUrl: 'https://www.example.co.il/job/123?a=1&b=2',
  title: 'מפתח/ת Full Stack', organisation: 'חברת דוגמה', location: 'תל אביב', market: 'israel', workMode: 'remote', applyMode: 'external-link',
  employmentKind: 'freelance', category: 'web-development', skills: [], excerpt: 'שורה ראשונה\nשורה שנייה', postedAt: NOW - 3 * 86_400_000, fetchedAt: Date.UTC(2026, 11, 7, 9), expiresAt: NOW + 86_400_000, ...extra,
});
const render = (it, onReport = () => {}) => renderToStaticMarkup(createElement(ExternalProjectCard, { item: it, now: NOW, onReport }));
const openTag = (html) => html.match(/<a [^>]*>/)[0];

test('formatPay: min only, max only, range, equal, none', () => {
  assert.equal(formatPay({ min: 12000, currency: 'ILS', period: 'month' }), 'מ־12,000 ₪ לחודש');
  assert.equal(formatPay({ max: 15000, currency: 'ILS', period: 'month' }), 'עד 15,000 ₪ לחודש');
  assert.equal(formatPay({ min: 12000, max: 15000, currency: 'ILS', period: 'month' }), '12,000–15,000 ₪ לחודש');
  assert.equal(formatPay({ min: 9000, max: 9000, currency: 'ILS', period: 'month' }), '9,000 ₪ לחודש');
  assert.equal(formatPay({ currency: 'ILS', period: 'month' }), '');
});

test('formatRelative reads in Hebrew and never goes negative', () => {
  assert.equal(formatRelative(NOW + 5000, NOW), 'הרגע');
  assert.equal(formatRelative(NOW - 5 * 60_000, NOW), 'לפני 5 דקות');
  assert.equal(formatRelative(NOW - 3 * 3_600_000, NOW), 'לפני 3 שעות');
  assert.equal(formatRelative(NOW - 86_400_000, NOW), 'אתמול');
  assert.equal(formatRelative(NOW - 3 * 86_400_000, NOW), 'לפני 3 ימים');
  assert.equal(formatRelative(NOW - 2 * 86_400_000, NOW), 'לפני יומיים');
  assert.equal(formatRelative(NOW - 14 * 86_400_000, NOW), 'לפני שבועיים');
});

test('isSafeHttpsUrl accepts only parseable https', () => {
  assert.equal(isSafeHttpsUrl('https://a.example/x'), true);
  for (const bad of ['http://a.example', 'javascript:alert(1)', 'not a url', '', '//a.example', 'ftp://a.example']) assert.equal(isSafeHttpsUrl(bad), false, bad);
});

test('card shows every required element', () => {
  const html = render(item({ pay: { min: 12000, max: 15000, currency: 'ILS', period: 'month' } }));
  for (const text of ['מקור חיצוני', 'example.co.il', 'בישראל', 'מרחוק', 'מפתח/ת Full Stack', 'חברת דוגמה', 'תל אביב', '12,000–15,000 ₪ לחודש', 'פורסם לפני 3 ימים', 'נאסף 7.12.2026', 'לפרטים באתר המקור',
    'המודעה לא פורסמה ב־Freelance Place ואין לנו קשר למפרסם. הגשה, שיחה ותשלום מתנהלים מחוץ לפלטפורמה.', 'המודעה שלך? בקשת הסרה או שיוך לחשבון']) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('תקציר אוטומטי'));
  assert.ok(!html.includes('מקור חיצוני ·'), 'the pill carries no source name');
  assert.ok(!html.includes('www.example.co.il<'), 'the host is shown without www');
});

test('title is dir=auto inside bdi', () => {
  assert.match(render(item()), /<h3[^>]*dir="auto"[^>]*><bdi>מפתח\/ת Full Stack<\/bdi><\/h3>/);
});

test('link attributes are exact and analytics ids carry only the source id', () => {
  const tag = openTag(render(item()));
  assert.ok(tag.includes('href="https://www.example.co.il/job/123?a=1&amp;b=2"'));
  assert.ok(tag.includes('target="_blank"'));
  assert.ok(tag.includes('rel="noopener noreferrer nofollow"'));
  assert.ok(tag.includes('aria-label="לפרטים באתר המקור, דרושים אבודות (נפתח בכרטיסייה חדשה)"'));
  assert.ok(tag.includes('data-analytics-id="external-open-drushimavodot"'));
  const html = render(item());
  assert.equal((html.match(/<a /g) || []).length, 1);
  assert.match(html, /<button type="button"[^>]*data-analytics-id="external-report-open-drushimavodot"/);
  for (const id of html.match(/data-analytics-id="[^"]*"/g)) assert.ok(!id.includes('123') && !id.includes('Stack'), id);
});

test('excerpt keeps line breaks (pre-line class, newline preserved) and escapes markup', () => {
  const html = render(item({ excerpt: 'שורה א\n\nשורה ב <script>alert(1)</script> <img src=x onerror=1>' }));
  assert.match(html, /<p class="excerpt"[^>]*>שורה א\n\nשורה ב /);
  assert.ok(!html.includes('<script>') && !html.includes('<img'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('a non-https or unparseable sourceUrl renders nothing', () => {
  for (const sourceUrl of ['http://x.example/a', 'javascript:alert(1)', 'garbage', '']) assert.equal(render(item({ sourceUrl })), '');
});

test('forbidden elements are absent', () => {
  const html = render(item({ skills: ['react'] }));
  assert.ok(!/live/i.test(html.replace(/delivery/gi, '')));
  for (const text of ['סוכן AI', 'הצעות', 'הצעה', 'שמירה', 'שמור', 'שלח הודעה']) assert.ok(!html.includes(text), text);
  assert.ok(!/<(form|input|textarea|img|svg|select)\b/.test(html));
  assert.ok(!/סה״כ|\d+ מגישים/.test(html));
});

test('market pill: abroad variant, work mode chip hidden when unknown, summary labelled', () => {
  const abroad = render(item({ market: 'abroad', workMode: 'unknown', summaryHe: 'תקציר בעברית' }));
  assert.ok(abroad.includes('מחוץ לישראל') && !abroad.includes('>בישראל<'));
  for (const label of ['מרחוק', 'היברידי', 'במשרד']) assert.ok(!abroad.includes(label), label);
  assert.ok(abroad.includes('תקציר אוטומטי') && abroad.includes('תקציר בעברית'));
});

test('report control hands the item and the trigger to onReport', () => {
  const calls = [];
  const tree = ExternalProjectCard({ item: item(), now: NOW, onReport: (...args) => calls.push(args) });
  const findButton = (node) => {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'button') return node;
    for (const child of [].concat(node.props?.children ?? [])) { const hit = findButton(child); if (hit) return hit; }
    return null;
  };
  const button = findButton(tree);
  const trigger = { tag: 'trigger' };
  button.props.onClick({ currentTarget: trigger });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], trigger);
  assert.equal(calls[0][0].slug, 'ext:drushimavodot:123');
});

test('a card with an empty organisation renders no advertiser row (and no empty label)', () => {
  const html = render(item({ organisation: '' }));
  const withOrg = render(item());
  const label = withOrg.match(/<dt>([^<]*)<\/dt><dd dir="auto"><bdi>חברת דוגמה<\/bdi>/)?.[1];
  assert.ok(label, 'the advertiser row exists when the organisation is named');
  assert.ok(!html.includes(`<dt>${label}</dt>`), 'the same label is absent without an organisation');
  assert.ok(!html.includes('חברת דוגמה'));
  assert.equal((html.match(/<dt>/g) ?? []).length, (withOrg.match(/<dt>/g) ?? []).length - 1, 'exactly one row fewer');
  assert.ok(html.includes('תל אביב'), 'the other facts still render');
});

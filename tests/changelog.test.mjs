import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/load-ts.mjs';
import { createElement, render, uiStubs } from './helpers/seo-pages-harness.mjs';

const changelog = loadModule('src/lib/changelog/entries.ts');
const { CHANGELOG_ENTRIES: entries, CHANGELOG_KINDS, CHANGELOG_KIND_LABELS, CHANGELOG_TITLE_MAX, CHANGELOG_BODY_MAX } = changelog;
const HEBREW = /[֐-׿]/;
const plain = (value) => JSON.parse(JSON.stringify(value));
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('entries are not empty and every id is a unique kebab-case slug', () => {
  assert.ok(entries.length >= 5, 'the changelog starts with real shipped entries');
  const ids = entries.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  for (const id of ids) assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `${id} is a kebab-case slug`);
});

test('dates are valid ISO dates, sorted newest first and never in the future', () => {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  for (const entry of entries) {
    assert.ok(changelog.isIsoDate(entry.date), `${entry.id} has a real YYYY-MM-DD date`);
    assert.ok(entry.date <= tomorrow, `${entry.id} is dated in the future`);
  }
  for (let index = 1; index < entries.length; index += 1) assert.ok(entries[index - 1].date >= entries[index].date, `${entries[index].id} is older than the entry before it`);
  assert.equal(changelog.isIsoDate('2026-02-31'), false);
  assert.equal(changelog.isIsoDate('26-11-28'), false);
});

test('every title and body is Hebrew, plain text and within the length limits', () => {
  for (const entry of entries) {
    for (const [field, max] of [['title', CHANGELOG_TITLE_MAX], ['body', CHANGELOG_BODY_MAX]]) {
      const text = entry[field].he;
      assert.match(text, HEBREW, `${entry.id} ${field} contains Hebrew letters`);
      assert.ok(text.trim() === text && text.length > 0 && text.length <= max, `${entry.id} ${field} is trimmed and at most ${max} characters`);
      assert.ok(!/[<>]/.test(text) && !/https?:\/\//.test(text), `${entry.id} ${field} is plain text`);
      if (entry[field].en !== undefined) assert.ok(entry[field].en.length > 0 && entry[field].en.length <= max, `${entry.id} English ${field} fits the limit`);
    }
  }
});

test('copy never states prices, trial lengths or showcase projects', () => {
  for (const entry of entries) assert.doesNotMatch(`${entry.title.he} ${entry.body.he}`, /₪|\$|\d+\s*(?:ימי|יום|חודשי|ש"ח)|ניסיון חינם|דוגמ|AI/, `${entry.id} avoids numbers that change and showcase content`);
});

test('kinds are valid, links are internal paths and fromSuggestions is a boolean', () => {
  assert.deepEqual(plain(CHANGELOG_KINDS), ['new', 'improved', 'fixed']);
  assert.deepEqual(plain(CHANGELOG_KIND_LABELS), { new: 'חדש', improved: 'שיפור', fixed: 'תיקון' });
  for (const entry of entries) {
    assert.ok(CHANGELOG_KINDS.includes(entry.kind), `${entry.id} has a known kind`);
    if (entry.link !== undefined) assert.ok(changelog.isInternalPath(entry.link), `${entry.id} links to an internal path`);
    if (entry.fromSuggestions !== undefined) assert.equal(typeof entry.fromSuggestions, 'boolean');
  }
  for (const bad of ['https://example.com', '//example.com', '/\\evil', 'privacy', '/a b', '']) assert.equal(changelog.isInternalPath(bad), false, bad);
  for (const good of ['/', '/projects/new', '/profile/import?x=1#a']) assert.equal(changelog.isInternalPath(good), true, good);
});

test('latestEntryId and hasUnseenEntries follow the first entry', () => {
  assert.equal(changelog.latestEntryId(), entries[0].id);
  assert.equal(changelog.latestEntryId([]), null);
  assert.equal(changelog.hasUnseenEntries(null), true, 'nothing stored means nothing seen');
  assert.equal(changelog.hasUnseenEntries(undefined), true);
  assert.equal(changelog.hasUnseenEntries('older-entry'), true);
  assert.equal(changelog.hasUnseenEntries(entries[0].id), false);
  assert.equal(changelog.hasUnseenEntries(null, []), false, 'an empty list never shows a dot');
});

test('groupEntriesByMonth keeps order and labels months in Hebrew', () => {
  const sample = [
    { ...entries[0], id: 'a', date: '2026-12-02' },
    { ...entries[0], id: 'b', date: '2026-11-30' },
    { ...entries[0], id: 'c', date: '2026-11-01' },
    { ...entries[0], id: 'd', date: '2026-10-31' },
  ];
  const months = changelog.groupEntriesByMonth(sample);
  assert.deepEqual(plain(months.map((month) => month.key)), ['2026-12', '2026-11', '2026-10']);
  assert.deepEqual(plain(months.map((month) => month.entries.map((entry) => entry.id))), [['a'], ['b', 'c'], ['d']]);
  assert.equal(months[1].label, 'נובמבר 2026');
  assert.equal(changelog.monthLabel('2026-12-31'), 'דצמבר 2026', 'UTC formatting never slips a month');
  assert.equal(changelog.formatEntryDate('2026-11-25'), '25 בנובמבר 2026');
  assert.deepEqual(plain(changelog.groupEntriesByMonth([])), []);
  assert.equal(changelog.groupEntriesByMonth(entries).reduce((sum, month) => sum + month.entries.length, 0), entries.length);
});

test('the localStorage key stays stable', () => {
  assert.equal(changelog.CHANGELOG_SEEN_KEY, 'fz-changelog-seen');
});

// Style guard, as in xplace-handoff-style: the trigger renders inside `.personal`, where studio.css resets every button.
function rules(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ selector: match[1].trim(), body: match[2] }));
}

test('the "מה חדש" trigger rule is not a single-class selector that .personal button would beat', () => {
  const studioCss = read('../src/app/studio.css');
  const css = read('../src/components/changelog.module.css');
  assert.match(studioCss, /\.personal button\{[^}]*background:none/, 'the workspace reset this test guards against has moved; revisit the rule below');
  const triggerRules = rules(css).filter((rule) => /\.trigger\b/.test(rule.selector) && /(?:^|;)\s*(?:background|color)\s*:/.test(rule.body));
  assert.ok(triggerRules.length > 0, 'the trigger background rule is missing');
  assert.ok(triggerRules.some((rule) => /background\s*:\s*#151719/.test(rule.body) && /color\s*:\s*#ceef00/.test(rule.body)), 'the resting pill is chartreuse on ink');
  for (const rule of triggerRules) {
    for (const selector of rule.selector.split(',')) {
      const classes = selector.match(/\.[A-Za-z_][\w-]*/g) ?? [];
      assert.ok(classes.length >= 2, `"${selector.trim()}" has one class and loses to ".personal button"; add the .pill class`);
    }
  }
  const component = read('../src/components/changelog.tsx');
  assert.match(component, /styles\.trigger\} \$\{styles\.pill/, 'the button carries both classes');
});

test('the trigger and panel keep their accessibility contract', () => {
  const component = read('../src/components/changelog.tsx');
  for (const attribute of ['type="button"', 'aria-haspopup="dialog"', 'aria-expanded=', 'aria-controls="changelog-panel"', 'מה חדש']) assert.ok(component.includes(attribute), `trigger has ${attribute}`);
  assert.match(component, /dynamic\(\(\) => import\('\.\/changelog-panel'\)\)/, 'the panel loads lazily');
  assert.match(component, /try \{ setSeen\(localStorage/, 'storage reads are guarded');
  const panel = read('../src/components/changelog-panel.tsx');
  for (const part of ['<dialog', 'dir="rtl"', 'aria-labelledby="changelog-title"', 'showModal()', 'dateTime={entry.date}', 'dir="auto"', "key === 'Escape'", 'lang="en" dir="ltr"']) assert.ok(panel.includes(part), `panel has ${part}`);
  assert.match(read('../src/components/changelog.module.css'), /prefers-reduced-motion: reduce/);
  const home = read('../src/components/workspace-home.tsx');
  assert.match(home, /<Link href="\/terms">תנאי שימוש<\/Link><ChangelogButton\/>(?:\{mcpEntry&&<McpEntryLink\/>\})?<InstagramLink\/><\/div>/, 'the button sits right after the legal links');
});

test('the panel hides the link of an entry whose page is not served, but keeps the entry', () => {
  const { default: ChangelogPanel } = loadModule('src/components/changelog-panel.tsx', { stubs: { ...uiStubs, './changelog.module.css': {} } });
  const linked = entries.find((entry) => entry.link);
  assert.ok(linked, 'an entry has a link');
  const html = (unservedLinks) => render(createElement(ChangelogPanel, { open: true, onClose: () => {}, unservedLinks }));
  const links = (markup) => markup.match(/<a [^>]*>לצפייה<\/a>/g) ?? [];
  const sharing = entries.filter((entry) => entry.link === linked.link).length;
  const all = links(html(undefined)).length;
  assert.equal(all, entries.filter((entry) => entry.link).length, 'every link renders by default');
  assert.ok(html([]).includes(`href="${linked.link}"`));
  const hidden = html([linked.link]);
  assert.equal(links(hidden).length, all - sharing, 'only the links to unserved pages are gone');
  assert.ok(!hidden.includes(`href="${linked.link}"`));
  assert.ok(hidden.includes(linked.title.he), 'the entry itself stays');
  assert.ok(hidden.includes(`id="changelog-${linked.id}"`));
});

test('the provider passes unservedLinks to the panel and the layout computes them on the server', () => {
  assert.match(read('../src/components/changelog.tsx'), /<ChangelogPanel open=\{open\} onClose=\{close\} unservedLinks=\{unservedLinks\} entries=\{entries\} \/>/);
  const layout = read('../src/app/layout.tsx');
  assert.match(layout, /unservedChangelogLinks\(\)/);
  assert.match(layout, /hiddenChangelogEntryIds\(\)/);
  assert.match(layout, /<ChangelogProvider unservedLinks=\{unservedLinks\} hiddenEntryIds=\{hiddenEntryIds\}>/);
});

// Feature toast.
const toastEntries = entries.filter((entry) => entry.toast);
const addDays = (date, days) => new Date(new Date(`${date}T12:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);

test('every feature toast is Hebrew, plain, within limits and tied to a linked entry', () => {
  assert.ok(toastEntries.length >= 1, 'the first toast ships with deeper-profile-sources');
  assert.ok(toastEntries.some((entry) => entry.id === 'deeper-profile-sources'));
  const limits = [['title', changelog.CHANGELOG_TOAST_TITLE_MAX], ['body', changelog.CHANGELOG_TOAST_BODY_MAX], ['cta', changelog.CHANGELOG_TOAST_CTA_MAX]];
  for (const entry of toastEntries) {
    for (const [field, max] of limits) {
      const text = entry.toast[field].he;
      assert.match(text, HEBREW, `${entry.id} toast ${field} contains Hebrew letters`);
      assert.ok(text.trim() === text && text.length > 0 && text.length <= max, `${entry.id} toast ${field} is trimmed and at most ${max} characters`);
      assert.ok(!/[<>]/.test(text) && !/https?:\/\//.test(text), `${entry.id} toast ${field} is plain text`);
      assert.doesNotMatch(text, /₪|\$|\d+\s*(?:ימי|יום|חודשי|ש"ח)|ניסיון חינם|דוגמ|AI/, `${entry.id} toast ${field} avoids changing numbers`);
    }
    assert.ok(entry.link && changelog.isInternalPath(entry.link), `${entry.id} has a link for the toast button`);
    assert.ok(changelog.isIsoDate(entry.toast.until), `${entry.id} toast until is an ISO date`);
    assert.ok(entry.toast.until >= entry.date, `${entry.id} toast does not end before the entry`);
    assert.ok(entry.toast.until <= addDays(entry.date, changelog.CHANGELOG_TOAST_MAX_DAYS), `${entry.id} toast lasts at most ${changelog.CHANGELOG_TOAST_MAX_DAYS} days`);
  }
});

test('activeToastEntry picks the newest eligible entry and honours every filter', () => {
  const toast = { title: { he: 'כותרת' }, body: { he: 'גוף' }, cta: { he: 'לכפתור' }, until: '2026-12-31' };
  const sample = [
    { id: 'c', date: '2026-12-10', kind: 'new', title: { he: 'ג' }, body: { he: 'ג' }, link: '/c', toast: { ...toast, until: '2026-12-20' } },
    { id: 'b', date: '2026-12-05', kind: 'new', title: { he: 'ב' }, body: { he: 'ב' }, link: '/b', toast },
    { id: 'plain', date: '2026-12-04', kind: 'new', title: { he: 'פ' }, body: { he: 'פ' }, link: '/p' },
    { id: 'a', date: '2026-12-01', kind: 'new', title: { he: 'א' }, body: { he: 'א' }, link: '/a', toast },
  ];
  const pick = (today, dismissed = [], unserved = []) => changelog.activeToastEntry(sample, today, dismissed, unserved)?.id ?? null;
  assert.equal(pick('2026-12-12'), 'c', 'newest wins');
  assert.equal(pick('2026-12-12', ['c']), 'b', 'dismissed is skipped');
  assert.equal(pick('2026-12-12', [], ['/c']), 'b', 'unserved link is skipped');
  assert.equal(pick('2026-12-12', ['c', 'b']), 'a');
  assert.equal(pick('2026-12-08'), 'b', 'before the date it is not eligible');
  assert.equal(pick('2026-12-20'), 'c', 'until is inclusive');
  assert.equal(pick('2026-12-21'), 'b', 'after until it is skipped');
  assert.equal(pick('2026-11-30'), null, 'before every date');
  assert.equal(pick('2027-01-01'), null, 'after every until');
  assert.equal(pick('2026-12-12', ['a', 'b', 'c']), null);
  assert.equal(changelog.activeToastEntry([], '2026-12-12', [], []), null);
  assert.equal(changelog.activeToastEntry([{ ...sample[0], link: undefined }], '2026-12-12', [], []), null, 'no link, no toast');
});

test('the dismissed list is parsed defensively and capped', () => {
  assert.equal(changelog.CHANGELOG_TOAST_DISMISSED_KEY, 'fz-feature-toast-dismissed');
  for (const bad of [null, undefined, '', 'not json', '{"a":1}', '"x"', '5']) assert.deepEqual(plain(changelog.parseDismissedToastIds(bad)), [], String(bad));
  assert.deepEqual(plain(changelog.parseDismissedToastIds('["a",1,null,"b"]')), ['a', 'b']);
  assert.deepEqual(plain(changelog.withDismissedToastId(['a', 'b'], 'a')), ['b', 'a'], 'no duplicates');
  const many = Array.from({ length: 30 }, (_, index) => `id-${index}`);
  const capped = changelog.withDismissedToastId(many, 'new');
  assert.equal(capped.length, 20);
  assert.equal(capped[19], 'new');
  assert.equal(changelog.parseDismissedToastIds(JSON.stringify(many)).length, 20);
});

test('the feature toast component keeps its contract', () => {
  const component = read('../src/components/feature-toast.tsx');
  const stack = read('../src/components/toast-stack.tsx');
  assert.match(stack, /role="status"/);
  assert.match(stack, /aria-live="polite"/);
  assert.match(component, /CHANGELOG_TOAST_DISMISSED_KEY/);
  assert.match(stack, /closeLabel = 'סגירת ההודעה'/);
  assert.match(stack, /key === 'Escape'/);
  assert.match(component, /<Toast\b/, 'the feature toast renders through the shared card');
  for (const event of ['shown', 'clicked', 'more', 'dismissed']) assert.ok(component.includes(`feature_toast_${event}`), `tracks ${event}`);
  const storageCalls = component.match(/localStorage\./g) ?? [];
  const guarded = component.match(/try \{[^\n]*localStorage\.[^\n]*\} catch/g) ?? [];
  assert.ok(storageCalls.length > 0 && guarded.length === storageCalls.length, 'every localStorage access sits inside try/catch');
  assert.match(read('../src/components/toast-stack.module.css'), /prefers-reduced-motion: reduce/);
  assert.match(read('../src/components/changelog.tsx'), /export function useChangelog/, 'the provider exposes its state to the toast');
  assert.doesNotMatch(read('../src/components/changelog.tsx'), /<FeatureToast/, 'the provider no longer renders the toast itself');
});

test('an entry that requires a runtime switch is hidden while the switch is off, and never counted as unseen', () => {
  const gated = entries.find((entry) => entry.id === 'email-password-sign-in');
  assert.equal(gated.requiresFeature, 'passwordSignIn');
  assert.deepEqual(JSON.parse(JSON.stringify(entries.flatMap((entry) => entry.requiresFeature ? [[entry.id, entry.requiresFeature]] : []))), [['instagram-autopost', 'instagramAutopost'], ['email-password-sign-in', 'passwordSignIn']]);
  const visible = changelog.visibleEntries([gated.id]);
  assert.ok(!visible.includes(gated));
  assert.equal(visible.length, entries.length - 1);
  assert.equal(changelog.visibleEntries([]), entries);
  // With the newest entry hidden the newest visible entry is the previous one, so someone who saw it has no dot.
  const withoutNewest = changelog.visibleEntries([entries[0].id]);
  assert.equal(changelog.hasUnseenEntries(withoutNewest[0].id, withoutNewest), false);
  assert.equal(changelog.hasUnseenEntries(withoutNewest[0].id, changelog.visibleEntries([])), true);
});

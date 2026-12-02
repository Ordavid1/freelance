import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const read = (path) => readFileSync(join(root, path), 'utf8');

test('layout renders one ToastStack inside ChangelogProvider with both announcements', () => {
  const layout = read('src/app/layout.tsx');
  const match = layout.match(/<ChangelogProvider[^>]*>([\s\S]*)<\/ChangelogProvider>/);
  assert.ok(match, 'ChangelogProvider present');
  const stack = match[1].match(/<ToastStack>([\s\S]*)<\/ToastStack>/);
  assert.ok(stack, 'ToastStack inside the provider');
  assert.ok(stack[1].indexOf('<FeatureToast />') !== -1 && stack[1].indexOf('<FeatureToast />') < stack[1].indexOf('<ExtensionAnnouncement />'), 'feature toast first, then extension card');
  assert.equal(layout.match(/<ExtensionAnnouncement/g).length, 1, 'extension card rendered once');
});

test('the extension announcement is a Toast without the old top-bar offset', () => {
  const component = read('src/components/extension-announcement.tsx');
  assert.match(component, /<Toast\b/);
  assert.doesNotMatch(component, /announcement-height/);
  assert.match(component, /fp-extension-announcement-v1/);
});

test('no source file references --announcement-height', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(root, dir))) {
      const path = `${dir}/${name}`;
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else if (/\.(tsx?|css|mjs)$/.test(name) && read(path).includes('--announcement-height')) offenders.push(path);
    }
  };
  walk('src');
  assert.deepEqual(offenders, []);
});

test('the stack gives every card a polite status role and its own close button', () => {
  const stack = read('src/components/toast-stack.tsx');
  assert.match(stack, /role="status"/);
  assert.match(stack, /<button type="button" className=\{styles\.close\}[^>]*onClick=\{onClose\}/);
  assert.match(stack, /aria-label="הודעות"/);
  const css = read('src/components/toast-stack.module.css');
  assert.match(css, /:not\(:has\(\*\)\)/);
  assert.match(css, /pointer-events: none/);
});

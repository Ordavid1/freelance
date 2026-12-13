import test from 'node:test';
import assert from 'node:assert/strict';
import { externalSlug, isExternalSlug } from '../src/lib/external/types.ts';

test('externalSlug prefixes ext: and keeps source and id', () => {
  const slug = externalSlug('drushimavodot', 'abc-123');
  assert.equal(slug, 'ext:drushimavodot:abc-123');
  assert.ok(isExternalSlug(slug));
});

test('isExternalSlug rejects native slugs', () => {
  assert.equal(isExternalSlug('brand-language'), false);
  assert.equal(isExternalSlug('xext:a'), false);
});

test('the compile-time check exists (tests/external-types.typecheck.ts, run by npm run typecheck)', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('./external-types.typecheck.ts', import.meta.url), 'utf8');
  assert.match(src, /@ts-expect-error/);
});

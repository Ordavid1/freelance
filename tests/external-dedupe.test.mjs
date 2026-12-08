import test from 'node:test';
import assert from 'node:assert/strict';
import { dedupeKey, fingerprint, createSeenSet } from '../src/lib/external/dedupe.ts';

test('dedupeKey joins source and id', () => {
  assert.equal(dedupeKey('drushimavodot', 'a1'), 'drushimavodot:a1');
});

test('fingerprint is 32 hex chars and ignores case, punctuation, spacing, niqqud and geresh', () => {
  const a = fingerprint('מפתח/ת Full-Stack', 'חברת בדיקה בע"מ');
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(fingerprint('  מפתח/ת   FULL STACK!! ', 'חברת בדיקה בע״מ'), a);
  assert.equal(fingerprint('מְפַתֵּחַ', 'x'), fingerprint('מפתח', 'x'));
  assert.equal(fingerprint('ＡＢＣ', 'x'), fingerprint('abc', 'x'));
});

test('different organisation or title does not collide', () => {
  assert.notEqual(fingerprint('מעצב גרפי', 'חברה א'), fingerprint('מעצב גרפי', 'חברה ב'));
  assert.notEqual(fingerprint('מעצב גרפי', 'חברה א'), fingerprint('מעצבת UX', 'חברה א'));
  assert.notEqual(fingerprint('ab', 'c'), fingerprint('a', 'bc'));
});

test('seen set tracks both keys; same fingerprint collides across sources', () => {
  const seen = createSeenSet();
  const fp = fingerprint('מעצב גרפי', 'חברה א');
  assert.equal(seen.has('s1', '1', fp), false);
  seen.add('s1', '1', fp);
  assert.equal(seen.hasId('s1', '1'), true);
  assert.equal(seen.hasId('s2', '1'), false);
  assert.equal(seen.hasFingerprint(fp), true);
  assert.equal(seen.has('s2', '99', fp), true);
  assert.equal(seen.has('s1', '1', 'other'), true);
  assert.equal(seen.has('s2', '2', fingerprint('מעצב גרפי', 'חברה ב')), false);
  assert.equal(seen.size, 1);
});

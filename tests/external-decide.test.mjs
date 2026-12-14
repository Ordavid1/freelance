import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, HOLD_REASONS, REVIEW_APPROVABLE, REJECT_FLAGS } from '../src/lib/external/decide.ts';
import { evaluate } from '../src/lib/external/eval.ts';

const candidate = { sourceId: 'drushimavodot', externalId: 'x' };
const good = { kind: 'freelance', market: 'israel', category: 'design', recipientNamed: true, flags: [], confidence: 0.95 };
const trusted = { paused: false, autoPublish: true };
const input = (over = {}) => ({ candidate, classification: good, suppressed: false, source: trusted, existing: null, classifyAttempts: 0, ...over });
const cls = (over) => ({ ...good, ...over });
const held = (...reasons) => ({ outcome: 'held', reasons });

test('reason list and the approvable subset', () => {
  assert.deepEqual([...HOLD_REASONS], ['unclassified', 'classification-failed', 'kind-mismatch', 'out-of-scope', 'market-not-israel', 'anonymous-recipient', 'unnamed-employer', 'flagged', 'low-confidence', 'review-required']);
  assert.deepEqual([...REVIEW_APPROVABLE], ['review-required', 'low-confidence', 'flagged', 'unnamed-employer']);
});

test('row 1: a suppression skips, whatever else is true', () => {
  assert.deepEqual(decide(input({ suppressed: true })), { outcome: 'skip' });
  assert.deepEqual(decide(input({ suppressed: true, classification: null })), { outcome: 'skip' });
  assert.deepEqual(decide(input({ suppressed: true, classification: cls({ flags: ['scam'] }) })), { outcome: 'skip' });
});

test('row 2: no classification is held unclassified, classification-failed after 3 attempts', () => {
  assert.deepEqual(decide(input({ classification: null })), held('unclassified'));
  assert.deepEqual(decide(input({ classification: null, classifyAttempts: 2 })), held('unclassified'));
  assert.deepEqual(decide(input({ classification: null, classifyAttempts: 3 })), held('classification-failed'));
  assert.deepEqual(decide(input({ classification: null, classifyAttempts: 9 })), held('classification-failed'));
});

test('row 3: each reject flag rejects, and wins over rows 4 to 9', () => {
  for (const flag of ['discriminatory', 'scam', 'adult_or_illegal', 'cv_pool', 'spam']) {
    assert.ok(REJECT_FLAGS.includes(flag));
    assert.deepEqual(decide(input({ classification: cls({ flags: [flag] }) })), { outcome: 'reject' });
  }
  assert.deepEqual(decide(input({ classification: cls({ flags: ['personal_data', 'spam'], kind: 'employee', market: 'abroad', recipientNamed: false, confidence: 0.1 }) })), { outcome: 'reject' });
});

test('row 4: kinds outside freelance, contract, project are held kind-mismatch', () => {
  for (const kind of ['part_time', 'employee', 'other']) assert.deepEqual(decide(input({ classification: cls({ kind }) })), held('kind-mismatch'));
  for (const kind of ['freelance', 'contract', 'project']) assert.equal(decide(input({ classification: cls({ kind }) })).outcome, 'active');
});

test('row 5: category none is out-of-scope, and row 4 comes first', () => {
  assert.deepEqual(decide(input({ classification: cls({ category: 'none' }) })), held('out-of-scope'));
  assert.deepEqual(decide(input({ classification: cls({ category: 'none', kind: 'other' }) })), held('kind-mismatch'));
});

test('row 6: market must be israel, and row 5 comes first', () => {
  for (const market of ['abroad', 'unclear']) assert.deepEqual(decide(input({ classification: cls({ market }) })), held('market-not-israel'));
  assert.deepEqual(decide(input({ classification: cls({ market: 'abroad', category: 'none' }) })), held('out-of-scope'));
});

test('row 7: an unnamed recipient is held, and row 6 comes first', () => {
  assert.deepEqual(decide(input({ classification: cls({ recipientNamed: false }) })), held('anonymous-recipient'));
  assert.deepEqual(decide(input({ classification: cls({ recipientNamed: false, market: 'abroad' }) })), held('market-not-israel'));
});

test('row 8: personal_data and other_concern are flagged, low confidence is low-confidence', () => {
  for (const flag of ['personal_data', 'other_concern']) assert.deepEqual(decide(input({ classification: cls({ flags: [flag] }) })), held('flagged'));
  assert.deepEqual(decide(input({ classification: cls({ confidence: 0.79 }) })), held('low-confidence'));
  assert.equal(decide(input({ classification: cls({ confidence: 0.8 }) })).outcome, 'active');
  assert.deepEqual(decide(input({ classification: cls({ flags: ['other_concern'], confidence: 0.2 }) })), held('flagged', 'low-confidence'));
  assert.deepEqual(decide(input({ classification: cls({ flags: ['other_concern'], recipientNamed: false }) })), held('anonymous-recipient'));
  // a missing or NaN confidence never passes
  assert.deepEqual(decide(input({ classification: cls({ confidence: Number.NaN }) })), held('low-confidence'));
});

test('row 9: a paused source, or no auto-publish and no reviewed mark, is held review-required', () => {
  assert.deepEqual(decide(input({ source: { paused: true, autoPublish: true } })), held('review-required'));
  assert.deepEqual(decide(input({ source: { paused: false, autoPublish: false } })), held('review-required'));
  assert.deepEqual(decide(input({ source: { paused: false, autoPublish: false }, existing: { reviewed: null } })), held('review-required'));
  assert.deepEqual(decide(input({ source: { paused: false, autoPublish: false }, existing: { reviewed: { by: 'me', at: 1 } } })), { outcome: 'active' });
  assert.deepEqual(decide(input({ source: { paused: true, autoPublish: false }, existing: { reviewed: { by: 'me', at: 1 } } })), held('review-required'));
});

test('row 10: otherwise active', () => {
  assert.deepEqual(decide(input()), { outcome: 'active' });
});

test('a reviewed mark carries over a content change only while rows 1 to 8 pass', () => {
  const existing = { reviewed: { by: 'me', at: 1 } };
  const off = { paused: false, autoPublish: false };
  assert.deepEqual(decide(input({ source: off, existing })), { outcome: 'active' });
  assert.deepEqual(decide(input({ source: off, existing, classification: cls({ market: 'abroad' }) })), held('market-not-israel'));
  assert.deepEqual(decide(input({ source: off, existing, classification: cls({ flags: ['scam'] }) })), { outcome: 'reject' });
  assert.deepEqual(decide(input({ source: off, existing, classification: null })), held('unclassified'));
  assert.deepEqual(decide(input({ source: off, existing, suppressed: true })), { outcome: 'skip' });
});

test('eval uses the same table: a gold item decides like decide() does', () => {
  const gold = [{ id: 'a', candidate: {}, expected: { ...good, workMode: 'unknown', language: 'he', publishable: true } }];
  const answer = { ...good, workMode: 'unknown', language: 'he' };
  assert.equal(evaluate(gold, [answer]).missedPublishable, 0);
  assert.equal(evaluate(gold, [{ ...answer, flags: ['spam'] }]).missedPublishable, 1);
  assert.equal(evaluate(gold, [{ ...answer, confidence: 0.5 }]).missedPublishable, 1);
});

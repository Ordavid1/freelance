import test from 'node:test';
import assert from 'node:assert/strict';
import { DUE_SLACK_MS, cadenceAnchor, MAX_POLL_MINUTES, effectivePollMinutes, isValidPollMinutes, nextDueAfterPull, staleAfterMs } from '../src/lib/external/cadence.ts';

const LICENCE = { minIntervalMinutes: 60 };
const MIN = 60_000;

test('effectivePollMinutes: the floor unless the stored cadence is an integer from the floor to 1440', () => {
  for (const value of [undefined, null, 59, 0, -60, 1441, 100_000, Number.NaN, Infinity, 90.5, '1440', true, {}]) {
    assert.equal(effectivePollMinutes(LICENCE, { pollEveryMinutes: value }), 60, String(value));
  }
  assert.equal(effectivePollMinutes(LICENCE, null), 60);
  assert.equal(effectivePollMinutes(LICENCE, undefined), 60);
  for (const value of [60, 61, 120, 1439, 1440]) assert.equal(effectivePollMinutes(LICENCE, { pollEveryMinutes: value }), value);
  assert.equal(MAX_POLL_MINUTES, 1440);
  assert.equal(isValidPollMinutes(1440, LICENCE), true);
  assert.equal(isValidPollMinutes(30, { minIntervalMinutes: 30 }), true);
  assert.equal(isValidPollMinutes(29, { minIntervalMinutes: 30 }), false);
});

test('staleAfterMs: 180 minutes at the default, 26 hours at a daily cadence', () => {
  assert.equal(staleAfterMs(LICENCE, {}), 180 * MIN);
  assert.equal(staleAfterMs(LICENCE, { pollEveryMinutes: 60 }), 180 * MIN);
  assert.equal(staleAfterMs(LICENCE, { pollEveryMinutes: 1440 }), 1560 * MIN);
  assert.equal(staleAfterMs(LICENCE, { pollEveryMinutes: 5 }), 180 * MIN, 'an invalid cadence falls back to the floor');
});

test('nextDueAfterPull: the floor at the default, cadence minus slack above it, never under the floor', () => {
  const t = 1_000_000_000;
  assert.equal(nextDueAfterPull(t, LICENCE, {}), t + 60 * MIN);
  assert.equal(nextDueAfterPull(t, LICENCE, { pollEveryMinutes: 60 }), t + 60 * MIN, 'no slack at the floor');
  assert.equal(nextDueAfterPull(t, LICENCE, { pollEveryMinutes: 1440 }), t + 1435 * MIN);
  assert.equal(nextDueAfterPull(t, LICENCE, { pollEveryMinutes: 62 }), t + 60 * MIN, 'the gap never goes under the floor');
  assert.equal(nextDueAfterPull(t, LICENCE, { pollEveryMinutes: 65 }), t + 60 * MIN);
  assert.equal(nextDueAfterPull(t, LICENCE, { pollEveryMinutes: 66 }), t + 61 * MIN);
  assert.ok(DUE_SLACK_MS < 10 * MIN, 'the slack must stay below the Scheduler tick');
});

test('cadenceAnchor: a run due by the cadence anchors at its own start, a retry keeps the stored anchor', () => {
  const t = 1_000_000_000;
  const daily = { pollEveryMinutes: 1440 };
  assert.equal(cadenceAnchor(t, LICENCE, daily), t, 'no anchor stored');
  assert.equal(cadenceAnchor(t + 60 * MIN, LICENCE, { ...daily, cadenceAnchorAt: t }), t, 'a retry an hour later');
  assert.equal(cadenceAnchor(t + 1434 * MIN, LICENCE, { ...daily, cadenceAnchorAt: t }), t, 'just before the cadence is due');
  assert.equal(cadenceAnchor(t + 1435 * MIN, LICENCE, { ...daily, cadenceAnchorAt: t }), t + 1435 * MIN, 'the next daily run re-anchors');
  assert.equal(cadenceAnchor(t + 3000 * MIN, LICENCE, { ...daily, cadenceAnchorAt: t }), t + 3000 * MIN, 'anchor + cadence long past: own start');
  assert.equal(cadenceAnchor(t, LICENCE, { ...daily, cadenceAnchorAt: t + MIN }), t, 'an anchor in the future is ignored');
  assert.equal(cadenceAnchor(t + 60 * MIN, LICENCE, { cadenceAnchorAt: t }), t + 60 * MIN, 'at the floor every run is cadence-due');
  assert.equal(cadenceAnchor(t, LICENCE, null), t);
});

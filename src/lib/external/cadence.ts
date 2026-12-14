// Per-source pull cadence. Pure: no server-only, no Firestore, so the public reader (public.ts) can import it too.
//
// A licence fixes a FLOOR (`minIntervalMinutes`): the fastest a source may be pulled. An operator may set a slower
// cadence per source (`StoredSource.pollEveryMinutes`, never from the feed or the model). The cadence drives the next
// due time after a complete pull and the reader's hide-after window. The floor alone drives everything that is a retry
// (failure backoff, suspicious shrink, unfinished classification work): a retry must not wait a day.
import type { SourceLicence } from './licence.ts';
import type { StoredSource } from './store.ts';

/** The slowest cadence an operator may set: once a day. */
export const MAX_POLL_MINUTES = 1440;
/**
 * A fixed-time tick (Cloud Scheduler every 10 minutes) starts a run a few seconds after the minute, and the next due
 * time is counted from the run start. Without slack the tick one day later arrives a few seconds BEFORE the due time,
 * is skipped as not-due, and the run drifts 10 minutes later every day. The slack lets that tick through.
 * It must stay below the Scheduler tick interval (10 minutes), or a run could fire a whole tick early.
 */
export const DUE_SLACK_MS = 5 * 60_000;

type Floor = Pick<SourceLicence, 'minIntervalMinutes'>;
type CadenceSource = Pick<StoredSource, 'pollEveryMinutes'> | null | undefined;

/** True for a value an operator may store: an integer from the floor to MAX_POLL_MINUTES. */
export function isValidPollMinutes(value: unknown, licence: Floor): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= licence.minIntervalMinutes && value <= MAX_POLL_MINUTES;
}

/** The pull interval in minutes: the stored cadence when valid, otherwise the licence floor (fail safe: the faster, compliant cadence). */
export function effectivePollMinutes(licence: Floor, source: CadenceSource): number {
  const value = source?.pollEveryMinutes;
  return isValidPollMinutes(value, licence) ? value : licence.minIntervalMinutes;
}

/**
 * How long the last complete pull keeps a source visible: the cadence plus two floor intervals, so one failed attempt
 * can be retried before the section hides. At the floor this is three floors (180 minutes for a 60 minute licence).
 * Past it the section hides itself: a job that left the feed must not be shown.
 */
export function staleAfterMs(licence: Floor, source: CadenceSource): number {
  return (effectivePollMinutes(licence, source) + 2 * licence.minIntervalMinutes) * 60_000;
}

/** When the next pull is due after a complete pull that started at `startedAt`. Never closer than the floor. */
export function nextDueAfterPull(startedAt: number, licence: Floor, source: CadenceSource): number {
  const floorMs = licence.minIntervalMinutes * 60_000;
  const pollMs = effectivePollMinutes(licence, source) * 60_000;
  const gap = pollMs > floorMs ? Math.max(floorMs, pollMs - DUE_SLACK_MS) : floorMs;
  return startedAt + gap;
}

/**
 * The anchor a run started at `startedAt` schedules from. The anchor is the start of the last run that was due by the
 * cadence. A run that starts before `anchor + cadence gap` can only be a retry (failure backoff, shrink or unfinished
 * work at the floor), so it keeps the stored anchor; a clean retry then schedules from the anchor, not from its own start,
 * and the daily time does not drift. Otherwise the run is itself cadence-due and becomes the new anchor. That also covers
 * a missing anchor (first run, or cleared by an operator "due now") and an anchor whose cadence is already in the past
 * (a long backoff): the run re-anchors at its own start. The next due time from a kept anchor is always after `startedAt`.
 */
export function cadenceAnchor(startedAt: number, licence: Floor, source: (CadenceSource & { cadenceAnchorAt?: number }) | null | undefined): number {
  const anchor = source?.cadenceAnchorAt;
  if (typeof anchor !== 'number' || !Number.isFinite(anchor) || anchor > startedAt) return startedAt;
  return startedAt < nextDueAfterPull(anchor, licence, source) ? anchor : startedAt;
}

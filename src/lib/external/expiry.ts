// Source-agnostic expiry plan (slice 2 brief 2.3 step 5): what left the feed, judged against what is STORED.
export type ExpiryPlan = {
  expireIds: string[];
  reason: 'ok' | 'incomplete-pull' | 'no-previous-pull' | 'suspicious-shrink';
  error?: string;
};

/**
 * Every stored (held or active) id missing from a complete pull expires. A partial pull, a source with no earlier
 * complete pull, and a pull under half the size of the last complete one expire nothing: a feed outage must not
 * empty the section.
 */
export function planExpiry(args: {
  storedIds: Iterable<string>;
  pull: { complete: boolean; ids: ReadonlySet<string> };
  lastCompleteCount: number | null;
}): ExpiryPlan {
  const { pull, lastCompleteCount } = args;
  if (!pull.complete) return { expireIds: [], reason: 'incomplete-pull' };
  if (lastCompleteCount === null) return { expireIds: [], reason: 'no-previous-pull' };
  if (pull.ids.size < lastCompleteCount / 2) {
    return {
      expireIds: [],
      reason: 'suspicious-shrink',
      error: `ERROR complete pull returned ${pull.ids.size} ids against ${lastCompleteCount} in the last complete pull; nothing expired`,
    };
  }
  const expireIds: string[] = [];
  for (const id of args.storedIds) if (!pull.ids.has(id)) expireIds.push(id);
  return { expireIds, reason: 'ok' };
}

// Budgeted, labelled source text shared by every profile import (XPlace, GitHub, LinkedIn export).
// Pure and isomorphic: no I/O, so the budget logic is unit-tested on its own.

export const SOURCE_TEXT_MAX = 14_000;

/** One labelled block. `heading` is only emitted when at least one of its lines fits. */
export type SourceSection = { heading?: string; lines: string[] };

function cut(value: string, max: number): string {
  if (value.length <= max) return value;
  const text = value.slice(0, Math.max(0, max));
  return /[\ud800-\udbff]$/.test(text) ? text.slice(0, -1) : text;
}

/**
 * Fills `sections` in the given order (the order IS the priority) under `budget` characters, counting the
 * `\n` joiners. A section keeps its lines in order until the first one that does not fit; later sections
 * still get whatever budget remains. The result never exceeds `budget`. `omitted` is true when anything was dropped.
 */
export function fitSections(sections: SourceSection[], budget: number = SOURCE_TEXT_MAX): { text: string; omitted: boolean } {
  const out: string[] = [];
  let used = 0;
  let omitted = false;
  for (const section of sections) {
    const lines = section.lines.filter(Boolean);
    // The heading and the first line are accepted or refused together.
    let heading = section.heading && lines.length ? section.heading : '';
    for (const line of lines) {
      const items = heading ? [heading, line] : [line];
      const total = items.reduce((sum, item, index) => sum + item.length + (out.length + index > 0 ? 1 : 0), 0);
      if (used + total > budget) {
        if (!out.length) { const head = cut(line, budget); if (head) { out.push(head); used += head.length; } }
        omitted = true;
        break;
      }
      out.push(...items);
      used += total;
      heading = '';
    }
  }
  return { text: out.join('\n'), omitted };
}

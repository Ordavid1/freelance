// Hebrew text for next/og. Satori has no bidirectional algorithm and wraps in logical left-to-right order, so lines
// are broken here (with the font's own advance widths) and each line is then put in visual order. Pure module.
import { toVisualRtl } from '../headhunters/visual-text.ts';

export type Measure = (text: string, size: number, weight: number) => number;

/** Characters the bundled Heebo files can draw. Anything else (emoji...) would make next/og fetch fonts at runtime. */
export const drawable = (text: string) => text.normalize('NFC')
  .replace(/[^\n\t\x20-\x7e\u00a0-\u00ff\u0591-\u05f4\u2010-\u2015\u2018-\u201e\u2022\u2026\u20aa\u20ac]/gu, '')
  .replace(/[\u0591-\u05c7](?<![\u05be\u05c0\u05c3\u05c6])/gu, '')
  .replace(/[\t ]+/g, ' ').trim();

// Currency and percent signs belong to the number beside them ("₪5,000" inside a Hebrew sentence). They are swapped for
// stand-in digits, which the reorder keeps in the left-to-right run, and swapped back.
const SIGNS = ['₪', '$', '€', '%'];
const STAND_INS = ['𝟘', '𝟙', '𝟚', '𝟛'];

// Inside a Hebrew line a browser reads a dashed range right to left ("2–4 שבועות" shows 4–2 on screen), so the en dash
// between two numbers is swapped for an unassigned Hebrew-block code point, which splits the numbers into two runs.
const RANGE_DASH = '\u05ff';

export function visualLine(line: string): string {
  if (!/[\u0590-\u05ff]/.test(line)) return line;
  const held = line.replace(/(?<=\d)–(?=[₪$€]?\d)/g, RANGE_DASH).replace(/[₪$€](?=\d)|(?<=\d)[₪$€%]/g, (sign) => STAND_INS[SIGNS.indexOf(sign)]);
  return Array.from(toVisualRtl(held)).map((char) => {
    const index = STAND_INS.indexOf(char);
    return index >= 0 ? SIGNS[index] : char === RANGE_DASH ? '–' : char;
  }).join('');
}

/** Logical-order lines that fit `width`; the last line ends with an ellipsis when text had to be left out. */
export function wrapText(text: string, width: number, size: number, weight: number, maxLines: number, measure: Measure): string[] {
  const fits = (value: string) => measure(value, size, weight) <= width;
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (fits(line ? `${line} ${word}` : word)) { line = line ? `${line} ${word}` : word; continue; }
    if (line) lines.push(line);
    // A single word wider than the column is broken by characters.
    while (!fits(word) && word.length > 1) {
      let cut = word.length - 1;
      while (cut > 1 && !fits(word.slice(0, cut))) cut--;
      lines.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    line = word;
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last && !fits(`${last}…`)) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.replace(/[\s,;:.–-]+$/u, '')}…`;
  return kept;
}

/** Advance widths read from the TrueType tables (`cmap` format 4 and `hmtx`) of each weight. */
export function fontMeasure(files: Record<number, Buffer>): Measure {
  const parsed = new Map(Object.entries(files).map(([weight, data]) => [Number(weight), parseFont(data)]));
  return (text, size, weight) => {
    const font = parsed.get(weight) ?? [...parsed.values()][0];
    let units = 0;
    for (const char of text) units += font.advances.get(char.codePointAt(0)!) ?? font.unitsPerEm / 2;
    return (units / font.unitsPerEm) * size;
  };
}

function parseFont(data: Buffer) {
  const tables = new Map<string, number>();
  for (let index = 0; index < data.readUInt16BE(4); index++) tables.set(data.toString('latin1', 12 + index * 16, 16 + index * 16), data.readUInt32BE(20 + index * 16));
  const at = (tag: string) => { const offset = tables.get(tag); if (offset === undefined) throw new Error(`Font without ${tag}`); return offset; };
  const unitsPerEm = data.readUInt16BE(at('head') + 18);
  const metrics = data.readUInt16BE(at('hhea') + 34);
  const advanceOf = (glyph: number) => data.readUInt16BE(at('hmtx') + Math.min(glyph, metrics - 1) * 4);
  const cmap = at('cmap');
  const advances = new Map<number, number>();
  for (let index = 0; index < data.readUInt16BE(cmap + 2); index++) {
    const table = cmap + data.readUInt32BE(cmap + 8 + index * 8);
    if (data.readUInt16BE(table) !== 4) continue;
    const segments = data.readUInt16BE(table + 6) / 2;
    for (let segment = 0; segment < segments; segment++) {
      const end = data.readUInt16BE(table + 14 + segment * 2);
      const start = data.readUInt16BE(table + 16 + segments * 2 + segment * 2);
      const delta = data.readUInt16BE(table + 16 + segments * 4 + segment * 2);
      const rangeAt = table + 16 + segments * 6 + segment * 2;
      const range = data.readUInt16BE(rangeAt);
      for (let code = start; code <= end && code !== 0xffff; code++) {
        let glyph = range === 0 ? (code + delta) & 0xffff : data.readUInt16BE(rangeAt + range + (code - start) * 2);
        if (range !== 0 && glyph !== 0) glyph = (glyph + delta) & 0xffff;
        if (glyph !== 0) advances.set(code, advanceOf(glyph));
      }
    }
    break;
  }
  return { unitsPerEm, advances };
}

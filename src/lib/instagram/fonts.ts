import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadCardFonts } from '@/lib/headhunters/og-font-loader';
import { fontMeasure, type Measure } from './text';

// Heebo (SIL Open Font License). Bold and ExtraBold are the share cards' files; Regular (400) is for the description.
const REGULAR = join(process.cwd(), 'src', 'lib', 'instagram', 'fonts', 'Heebo-Regular.ttf');

export async function loadInstagramFonts() {
  const [regular, heavy] = await Promise.all([readFile(REGULAR), loadCardFonts()]);
  const fonts = [{ name: 'Heebo', data: regular, weight: 400 as const, style: 'normal' as const }, ...heavy];
  const measure: Measure = fontMeasure(Object.fromEntries(fonts.map((font) => [font.weight, font.data])));
  return { fonts, measure };
}

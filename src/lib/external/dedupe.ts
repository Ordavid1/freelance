import { createHash } from 'node:crypto';

/** Same-source identity of a listing. */
export function dedupeKey(sourceId: string, externalId: string): string {
  return `${sourceId}:${externalId}`;
}

/** Hebrew points and cantillation (maqaf stays a separator), geresh/gershayim and quotes: spelling noise that must not split a word. */
const HEBREW_MARKS_RE = /[\u0591-\u05BD\u05BF-\u05C7\u05F3\u05F4"'\u2018\u2019\u201C\u201D]/g;
const PUNCT_RE = /[\p{P}\p{S}]+/gu;

function normalisePart(value: string): string {
  return String(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(HEBREW_MARKS_RE, '')
    .replace(PUNCT_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** How much of the normalised excerpt keys a listing that names no employer. */
export const FINGERPRINT_EXCERPT_CHARS = 200;

/**
 * Cross-source fingerprint: the same role at the same organisation collides whatever the source or spelling.
 * With an empty organisation the title alone is far too generic ("מנהל/ת סושיאל" is many different jobs), so the
 * normalised excerpt (a fixed-length prefix) joins the basis and only a true repost collides. A named listing's basis
 * is exactly `title|organisation` as before, so no stored fingerprint changes.
 */
export function fingerprint(title: string, organisation: string, excerpt: string = ''): string {
  let basis = `${normalisePart(title)}|${normalisePart(organisation)}`;
  if (String(organisation).trim() === '') {
    const prefix = normalisePart(excerpt).slice(0, FINGERPRINT_EXCERPT_CHARS).trim();
    if (prefix !== '') basis += `|${prefix}`;
  }
  return createHash('sha256').update(basis, 'utf8').digest('hex').slice(0, 32);
}

export type SeenSet = {
  hasId(sourceId: string, externalId: string): boolean;
  hasFingerprint(fp: string): boolean;
  /** True when either key is already known. */
  has(sourceId: string, externalId: string, fp: string): boolean;
  add(sourceId: string, externalId: string, fp: string): void;
  readonly size: number;
};

export function createSeenSet(): SeenSet {
  const ids = new Set<string>();
  const fps = new Set<string>();
  return {
    hasId: (s, e) => ids.has(dedupeKey(s, e)),
    hasFingerprint: (fp) => fps.has(fp),
    has: (s, e, fp) => ids.has(dedupeKey(s, e)) || fps.has(fp),
    add(s, e, fp) {
      ids.add(dedupeKey(s, e));
      fps.add(fp);
    },
    get size() {
      return ids.size;
    },
  };
}

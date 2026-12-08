import type { HtmlToTextOptions } from 'html-to-text';
import { untrustedHtmlToText } from '../security/html-text.ts';

/**
 * Turns untrusted listing text (third-party feeds) into safe plain text.
 *
 * Removes markup, e-mail addresses, phone numbers, URLs, social handles, chat links, control characters and
 * invisible or bidirectional-override characters, normalises whitespace and caps the length. Pure and synchronous.
 *
 * Linear time by construction: e-mails are found by scanning outward from each "@" within fixed windows, every
 * regular expression either consumes what it matches or has bounded repetition and a lookbehind that stops it
 * from starting inside a run, so a 1 MB string of digits, dots and "@" signs cannot trigger backtracking.
 *
 * Known limits (deliberate): numbers spelled in words ("zero five zero ...") and other deliberate obfuscation are
 * not caught; this is a safety net for contact details that appear by accident, not an anti-evasion filter.
 * A bare 9-digit run that starts like an Israeli landline (for example 031234567) is treated as a phone number.
 */

export type ScrubCounts = {
  email: number;
  phone: number;
  url: number;
  handle: number;
  chatLink: number;
  /** Characters removed: C0/C1 controls, lone surrogates. */
  control: number;
  /** Characters removed: bidi overrides and isolates, zero-width and other invisible format characters. */
  bidi: number;
};

export const EMPTY_SCRUB_COUNTS: ScrubCounts = Object.freeze({ email: 0, phone: 0, url: 0, handle: 0, chatLink: 0, control: 0, bidi: 0 });

export function addScrubCounts(a: ScrubCounts, b: ScrubCounts): ScrubCounts {
  return {
    email: a.email + b.email,
    phone: a.phone + b.phone,
    url: a.url + b.url,
    handle: a.handle + b.handle,
    chatLink: a.chatLink + b.chatLink,
    control: a.control + b.control,
    bidi: a.bidi + b.bidi,
  };
}

export function totalRemoved(counts: ScrubCounts): number {
  return counts.email + counts.phone + counts.url + counts.handle + counts.chatLink + counts.control + counts.bidi;
}

/** Input beyond this many UTF-16 units is dropped before any work is done (feeds are capped at 2 MB). */
const MAX_INPUT = 2_000_000;
/** Whole-pipeline passes until the text stops changing (guarantees scrub(scrub(x)) === scrub(x)). */
const MAX_ROUNDS = 4;

// ---------------------------------------------------------------- characters

/** C0 except \t \n \r, DEL, C1 except NEL (U+0085, treated as a line break). */
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F]/g;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/**
 * Bidi embeddings/overrides U+202A-202E, isolates U+2066-2069 (named by the brief) and invisible characters that
 * hide text: zero-width U+200B-200D, BOM U+FEFF, word joiner and invisible operators U+2060-2064, soft hyphen,
 * Mongolian vowel separator, Unicode tag characters. U+200E/U+200F (LRM/RLM) are kept: genuine Hebrew text uses
 * them and they cannot reorder more than the adjacent character; the phone patterns tolerate them as separators.
 */
const BIDI_RE = /[\u202A-\u202E\u2066-\u2069\u200B-\u200D\uFEFF\u2060-\u2064\u00AD\u180E]|\uDB40[\uDC00-\uDC7F]/g;

function stripChars(text: string, counts: ScrubCounts): string {
  let out = text;
  out = out.replace(CONTROL_RE, () => { counts.control++; return ''; });
  out = out.replace(LONE_SURROGATE_RE, () => { counts.control++; return ''; });
  out = out.replace(BIDI_RE, (m) => { counts.bidi += m.length === 2 ? 2 : 1; return ''; });
  return out;
}

/** Fullwidth ASCII and Arabic-Indic digits are mapped to ASCII so they cannot be used to dodge the patterns. */
function foldLookalikes(text: string): string {
  return text
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[\u0660-\u0669]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x0660 + 48))
    .replace(/[\u06F0-\u06F9]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x06F0 + 48))
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ');
}

// -------------------------------------------------------------------- markup

/** A real tag (opening or closing, with a closing ">"), a comment, a declaration, a processing instruction, or a character reference. */
const MARKUP_RE = /<\/?[A-Za-z][A-Za-z0-9:-]*(?:\s[^<>]*)?\/?>|<!--|<![A-Za-z[]|<\?|&(?:#[0-9]{1,8}|#[xX][0-9A-Fa-f]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/;

const HTML_OPTIONS: HtmlToTextOptions = {
  wordwrap: false,
  selectors: [
    { selector: 'a', options: { linkBrackets: false } },
    { selector: 'img', format: 'skip' },
    { selector: 'script', format: 'skip' },
    { selector: 'style', format: 'skip' },
    { selector: 'template', format: 'skip' },
    { selector: 'noscript', format: 'skip' },
    { selector: 'iframe', format: 'skip' },
    { selector: 'object', format: 'skip' },
    { selector: 'embed', format: 'skip' },
    ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({ selector, options: { uppercase: false } })),
    { selector: 'table', options: { uppercaseHeaderCells: false } },
  ],
};

function convertMarkup(text: string): string {
  let out = text;
  // Entity-encoded markup ("&lt;script&gt;") decodes into markup, so convert until none is left.
  for (let i = 0; i < 5 && MARKUP_RE.test(out); i++) out = untrustedHtmlToText(out, HTML_OPTIONS);
  if (MARKUP_RE.test(out)) out = out.replace(/[<>]/g, ' ').replace(/&(?=#?[A-Za-z0-9]+;)/g, ' ');
  return out;
}

// ------------------------------------------------------------------ patterns

const TAIL = '[^\\s\\u0590-\\u05FF<>"\'`]'; // a URL character: stops at whitespace, Hebrew letters, quotes, angle brackets
const TRAILING_PUNCT = '.,;:!?)]}\'"';

/** Replaces every match with a space and counts it. `trim` keeps trailing punctuation of the match in the text. */
function strip(text: string, re: RegExp, counts: ScrubCounts, key: keyof ScrubCounts, trim = false): string {
  return text.replace(re, (m) => {
    counts[key]++;
    if (!trim) return ' ';
    let end = m.length;
    while (end > 0 && TRAILING_PUNCT.includes(m[end - 1])) end--;
    return end === m.length ? ' ' : m.slice(end);
  });
}

const MAILTO_RE = new RegExp(`mailto:${TAIL}*`, 'gi');

const CHAT_HOSTS =
  'wa\\.me|api\\.whatsapp\\.com|chat\\.whatsapp\\.com|web\\.whatsapp\\.com|whatsapp\\.com|t\\.me|telegram\\.me|telegram\\.dog|telegram\\.org|discord\\.gg|discord(?:app)?\\.com/invite|signal\\.me|signal\\.group|m\\.me|line\\.me|viber\\.com|join\\.skype\\.com|chat\\.line\\.me';
const CHAT_RE = new RegExp(`(?<![\\w.@/-])(?:(?:https?:)?//)?(?:www\\.)?(?:${CHAT_HOSTS})(?![\\w-])(?:[/?#]${TAIL}*)?`, 'gi');

const SCHEME_URL_RE = new RegExp(`(?:(?:https?|ftps?|wss?|sftp)://|www\\d{0,3}\\.(?=[A-Za-z0-9]))${TAIL}*`, 'gi');
/** Other schemes (whatsapp://, tg://, intent://) and contact-style deep links (tel:, sms:, skype:). */
const DEEP_LINK_RE = new RegExp(`(?<![\\w])(?:[a-z][a-z0-9+.-]{1,20}://|(?:tel|sms|callto|skype|facetime|whatsapp|viber|tg|signal|geo|javascript|vbscript|file|blob):|data:(?=[a-z]+/))${TAIL}+`, 'gi');
const PROTOCOL_RELATIVE_RE = new RegExp(`(?<![\\w:/.])//(?=[A-Za-z0-9-]+\\.[A-Za-z])${TAIL}+`, 'g');

const TLDS =
  'com|net|org|info|biz|edu|gov|int|io|co|il|ai|app|dev|uk|de|fr|ru|nl|eu|us|ca|au|in|cn|jp|xyz|online|site|store|shop|tech|club|link|page|top|vip|live|cloud|digital|agency|studio|design|work|jobs|ly|gl|gd|gy|cc|tv|fm|me|so|sh|gg|co\\.il';
const DOMAIN_RE = new RegExp(
  `(?<![\\w.@/-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.){1,8}(?:${TLDS})(?![A-Za-z0-9-])(?::\\d{1,5})?(?:[/?#]${TAIL}*)?`,
  'gi',
);

const HANDLE_CH = '[\\w\\u0590-\\u05FF]';
const HANDLE_RE = new RegExp(`(?<![\\w@.\\u0590-\\u05FF])@${HANDLE_CH}(?:[\\w.\\u0590-\\u05FF]{0,28}${HANDLE_CH})?`, 'g');

/** "name [at] host [dot] com" style obfuscation is turned back into the real characters so the e-mail scanner sees it. */
const AT_OBFUSCATION_RE = /\s{0,3}[[(]\s{0,2}at\s{0,2}[\])]\s{0,3}/gi;
const DOT_OBFUSCATION_RE = /\s{0,3}[[(]\s{0,2}dot\s{0,2}[\])]\s{0,3}/gi;

// Phones. Separators: space, hyphen/dashes, dot, LRM/RLM (at most two in a row).
const SEPC = ' \\-\\u2010-\\u2015\\u2212.\\u200E\\u200F';
const S0 = `[${SEPC}]{0,2}`;
const S1 = `[${SEPC}]{1,2}`;
const NOT_AFTER_DIGIT = `(?<!\\d)(?<!\\d[\\-\\u2010-\\u2015\\u2212.,])`;
const NOT_BEFORE_DIGIT = '(?!\\d)(?![.,]\\d)';
/** The last seven digits of an Israeli number, as one block or in the groupings people actually write. */
const G7 = [
  '\\d{7}',
  `\\d{3}${S1}\\d{4}`,
  `\\d{4}${S1}\\d{3}`,
  `\\d{2}${S1}\\d{2}${S1}\\d{3}`,
  `\\d{3}${S1}\\d{2}${S1}\\d{2}`,
  `\\d{2}${S1}\\d{3}${S1}\\d{2}`,
  `\\d{2}${S1}\\d{5}`,
].join('|');
/** Mobile 05x, VoIP 07[2-7], landline 02/03/04/08/09. */
const IL_AREA = '(?:5\\d|7[2-7]|[2-489])';
const PHONE_RES: RegExp[] = [
  // +972 / 00972 / 972, optional "(0)" trunk digit
  new RegExp(`(?<!\\d)(?:\\(?\\+ ?|00 ?)?972\\)?${S0}\\(?0?\\)?${S0}${IL_AREA}${S0}(?:${G7})${NOT_BEFORE_DIGIT}`, 'g'),
  // national: 050-1234567, 050 123 4567, 03-1234567, (03) 123-4567, 072-...
  new RegExp(`${NOT_AFTER_DIGIT}\\(?0${IL_AREA}\\)?${S0}(?:${G7})${NOT_BEFORE_DIGIT}`, 'g'),
  // 1-700-123-456, 1-800-123-456, 1599...
  new RegExp(`${NOT_AFTER_DIGIT}1${S0}(?:700|800|801|599)${S0}\\d{3}${S0}\\d{3}${NOT_BEFORE_DIGIT}`, 'g'),
  // spelled with single digits: 0 5 0 1 2 3 4 5 6 7
  new RegExp(`${NOT_AFTER_DIGIT}0[ .-]5[ .-]\\d(?:[ .-]\\d){7}${NOT_BEFORE_DIGIT}`, 'g'),
  // international: +CC then 7 to 14 more digits (8-15 in total) with spaces, dashes, dots, parentheses
  new RegExp(`(?<![\\w+])\\(?\\+ ?\\(?\\d(?:[${SEPC}()]{0,2}\\d){7,14}(?!\\d)`, 'g'),
  // 00 international access prefix
  new RegExp(`(?<!\\d)00 ?[1-9](?:[${SEPC}()]{0,2}\\d){7,14}(?!\\d)`, 'g'),
  // North American (212) 555-1234, 212-555-1234, 212.555.1234
  new RegExp(`${NOT_AFTER_DIGIT}(?:\\(\\d{3}\\) ?\\d{3}[ .-]\\d{4}|\\d{3}[.-]\\d{3}[.-]\\d{4})(?!\\d)`, 'g'),
];

const LOCAL_CODE = (c: number): boolean =>
  (c >= 0x590 && c <= 0x5FF && c !== 0x5BE) || (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 46 || c === 95 || c === 37 || c === 43 || c === 45;
const DOMAIN_CODE = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 46 || c === 45;
const ALNUM = (c: number): boolean => (c >= 0x5D0 && c <= 0x5EA) || (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const TLD_RE = /^[A-Za-z]{2,24}$/;

/** Finds addresses by walking outward from each "@" inside fixed windows, so the cost stays linear. */
function removeEmails(text: string, counts: ScrubCounts): string {
  let at = text.indexOf('@');
  if (at === -1) return text;
  const parts: string[] = [];
  let last = 0;
  while (at !== -1) {
    let s = at;
    while (s > last && at - s < 64 && LOCAL_CODE(text.charCodeAt(s - 1))) s--;
    while (s < at && !ALNUM(text.charCodeAt(s))) s++;
    let e = at + 1;
    while (e < text.length && e - at < 256 && DOMAIN_CODE(text.charCodeAt(e))) e++;
    while (e > at + 1 && !ALNUM(text.charCodeAt(e - 1))) e--;
    const domain = text.slice(at + 1, e);
    const dot = domain.lastIndexOf('.');
    if (s < at && dot > 0 && !domain.includes('..') && !domain.startsWith('-') && TLD_RE.test(domain.slice(dot + 1))) {
      parts.push(text.slice(last, s), ' ');
      counts.email++;
      last = e;
      at = text.indexOf('@', e);
    } else {
      at = text.indexOf('@', at + 1);
    }
  }
  parts.push(text.slice(last));
  return parts.join('');
}

function removeContacts(text: string, counts: ScrubCounts): string {
  let out = text;
  if (out.includes('mailto:') || /mailto:/i.test(out)) out = strip(out, MAILTO_RE, counts, 'email');
  out = strip(out, CHAT_RE, counts, 'chatLink', true);
  out = strip(out, SCHEME_URL_RE, counts, 'url', true);
  out = strip(out, DEEP_LINK_RE, counts, 'url', true);
  out = strip(out, PROTOCOL_RELATIVE_RE, counts, 'url', true);
  out = out.replace(AT_OBFUSCATION_RE, '@');
  if (out.includes('@')) out = removeEmails(out.replace(DOT_OBFUSCATION_RE, '.'), counts);
  out = strip(out, DOMAIN_RE, counts, 'url', true);
  for (const re of PHONE_RES) out = strip(out, re, counts, 'phone');
  if (out.includes('@')) out = strip(out, HANDLE_RE, counts, 'handle');
  return out;
}

// --------------------------------------------------------------- whitespace

function normaliseWhitespace(text: string, keepLineBreaks: boolean): string {
  let out = text.replace(/\r\n?|\u0085|\u2028|\u2029/g, '\n').replace(/\t/g, ' ');
  if (!keepLineBreaks) return out.replace(/\n+/g, ' ').replace(/ {2,}/g, ' ').trim();
  out = out.replace(/ {2,}/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n');
  return out.trim();
}

function cut(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  let end = maxLength;
  // never end on half of a surrogate pair
  if (end > 0 && text.charCodeAt(end - 1) >= 0xD800 && text.charCodeAt(end - 1) <= 0xDBFF) end--;
  const midWord = end < text.length && !/\s/.test(text[end]) && end > 0 && !/\s/.test(text[end - 1]);
  let slice = text.slice(0, end);
  if (midWord) {
    let i = slice.length - 1;
    while (i > 0 && !/\s/.test(slice[i])) i--;
    if (i > 0) slice = slice.slice(0, i);
  }
  return slice.trimEnd();
}

function fullPass(text: string, counts: ScrubCounts, keepLineBreaks: boolean): string {
  let out = stripChars(text, counts);
  if (MARKUP_RE.test(out)) out = stripChars(convertMarkup(out), counts);
  out = foldLookalikes(out);
  out = removeContacts(out, counts);
  return normaliseWhitespace(out, keepLineBreaks);
}

export function scrubText(
  input: unknown,
  options: { maxLength: number; keepLineBreaks?: boolean },
): { text: string; removed: ScrubCounts; truncated: boolean } {
  const removed: ScrubCounts = { ...EMPTY_SCRUB_COUNTS };
  if (typeof input !== 'string' || input === '') return { text: '', removed, truncated: false };
  const keepLineBreaks = options.keepLineBreaks !== false;
  const max = Number.isFinite(options.maxLength) ? Math.max(0, Math.floor(options.maxLength)) : 0;

  let truncated = false;
  let text = input;
  if (text.length > MAX_INPUT) {
    text = text.slice(0, MAX_INPUT);
    truncated = true;
  }

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const next = fullPass(text, removed, keepLineBreaks);
    if (next === text) break;
    text = next;
  }

  // Cutting can leave a fragment that now looks like a contact detail (a cut domain), so re-check after each cut.
  for (let round = 0; round < MAX_ROUNDS; round++) {
    if (text.length > max) {
      text = cut(text, max);
      truncated = true;
    }
    const next = normaliseWhitespace(removeContacts(text, removed), keepLineBreaks);
    if (next === text) break;
    text = next;
  }
  if (text.length > max) {
    text = cut(text, max);
    truncated = true;
  }
  return { text, removed, truncated };
}

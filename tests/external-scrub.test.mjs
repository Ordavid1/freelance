import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/load-ts.mjs';

// The scrubber is the last line of defence between third-party listing text and our pages: plain text only, no
// contact details, no hidden or direction-changing characters, bounded length, linear time. Offline, no stubs.

const { scrubText, totalRemoved, addScrubCounts, EMPTY_SCRUB_COUNTS } = loadModule('src/lib/external/scrub.ts');

const OPTS = { maxLength: 10_000 };
const scrub = (input, options = OPTS) => scrubText(input, options);
const text = (input, options = OPTS) => scrubText(input, options).text;
const BUDGET_MS = 2000;

function timed(label, fn) {
  const start = performance.now();
  const value = fn();
  const ms = performance.now() - start;
  assert.ok(ms < BUDGET_MS, `${label} took ${Math.round(ms)}ms (budget ${BUDGET_MS}ms)`);
  return value;
}

test('loads under plain node with a relative .ts import of html-text', async () => {
  const mod = await import('../src/lib/external/scrub.ts');
  assert.equal(mod.scrubText('a <b>b</b>', OPTS).text, 'a b');
});

test('non-strings and empty input give empty text and zero counts', () => {
  for (const value of [undefined, null, 42, {}, [], true, '']) {
    const result = scrub(value);
    assert.equal(result.text, '');
    assert.equal(result.truncated, false);
    assert.equal(totalRemoved(result.removed), 0);
  }
});

test('contract helpers', () => {
  assert.deepEqual({ ...EMPTY_SCRUB_COUNTS }, { email: 0, phone: 0, url: 0, handle: 0, chatLink: 0, control: 0, bidi: 0 });
  const a = { email: 1, phone: 2, url: 3, handle: 4, chatLink: 5, control: 6, bidi: 7 };
  assert.equal(totalRemoved(a), 28);
  assert.deepEqual({ ...addScrubCounts(a, a) }, { email: 2, phone: 4, url: 6, handle: 8, chatLink: 10, control: 12, bidi: 14 });
  assert.equal(totalRemoved(EMPTY_SCRUB_COUNTS), 0);
  // the shared empty value is never mutated by scrubbing
  scrub('x@y.com 050-1234567');
  assert.equal(totalRemoved(EMPTY_SCRUB_COUNTS), 0);
});

// ------------------------------------------------------------------ markup

test('HTML is converted to text; scripts, styles and nested tags leave nothing behind', () => {
  const html = '<div><p>Build <b>APIs</b> for <i><u>us</u></i></p><script>alert("x"); var a = "evil";</script><style>p { color: red }</style>'
    + '<noscript>nope</noscript><ul><li>one</li><li>two</li></ul><img src="https://t.example/p.png" alt="pixel"></div>';
  const out = text(html);
  assert.match(out, /Build APIs for us/);
  assert.match(out, /one/);
  assert.match(out, /two/);
  for (const bad of ['alert', 'evil', 'color', 'nope', 'pixel', '<', '>', 'script']) assert.ok(!out.includes(bad), `leaked ${bad}: ${out}`);
});

test('headings are not upper-cased and link targets are counted and removed', () => {
  const result = scrub('<h1>Senior role</h1><p>Apply: <a href="https://jobs.example.com/apply?id=1">here</a></p>');
  assert.match(result.text, /Senior role/);
  assert.match(result.text, /Apply:/);
  assert.doesNotMatch(result.text, /example\.com/);
  assert.equal(result.removed.url, 1);
});

test('entity-encoded markup is decoded and scrubbed, not left as live-looking tags', () => {
  const out = text('&lt;script&gt;alert(1)&lt;/script&gt;Hello &amp;amp; goodbye &#60;b&#62;bold&#60;/b&#62;');
  assert.ok(!out.includes('alert'));
  assert.ok(!/<[a-z/]/i.test(out), out);
  assert.match(out, /Hello/);
  assert.match(out, /goodbye/);
});

test('plain text with a bare less-than sign or ampersand is left alone', () => {
  assert.equal(text('Salary <15000 and R&D AT&T 3 < 5'), 'Salary <15000 and R&D AT&T 3 < 5');
});

test('deeply nested and hostile markup finishes and stays safe', () => {
  const deep = '<div>'.repeat(50_000) + 'deep text' + '</div>'.repeat(50_000);
  assert.match(timed('deep nesting', () => text(deep)), /deep text/);
  const out = timed('script flood', () => text('<script>' + 'alert(1);'.repeat(100_000) + '</script>tail'));
  assert.equal(out, 'tail');
  // a tag split by another tag is still only plain text afterwards: no angle bracket survives to rebuild a tag
  assert.ok(!/[<]/.test(text('<scr<script>ipt>alert(1)</scr</script>ipt>ok')));
});

// -------------------------------------------------------------- characters

test('bidi overrides, isolates and zero-width characters are removed and counted', () => {
  const result = scrub('a‪b‫c‬d‭e‮f⁦g⁧h⁨i⁩j​k‌l‍m﻿n');
  assert.equal(result.text, 'abcdefghijklmn');
  assert.equal(result.removed.bidi, 13);
  assert.equal(result.removed.control, 0);
});

test('Hebrew direction marks (LRM, RLM) are kept: genuine Hebrew text uses them', () => {
  const input = 'שלום‏ עולם‎';
  assert.equal(text(input), input);
});

test('null bytes and C0/C1 controls are removed and counted; tab and newline are normalised', () => {
  const result = scrub('a\u0000b\u0001c\u0007d\u001Be\u007Ff\u0080g\u009Fh\u000Bi\u000Cj');
  assert.equal(result.text, 'abcdefghij');
  assert.equal(result.removed.control, 9);
  assert.equal(text('x\ty\u0085z w'), 'x y\nz\nw');
});

test('a null byte cannot split an e-mail or a phone number to dodge the patterns', () => {
  const result = scrub('mail me: ab\u0000c@exa​mple.com or 050\u0000-1234567');
  assert.ok(!/@|1234567/.test(result.text), result.text);
  assert.equal(result.removed.email, 1);
  assert.equal(result.removed.phone, 1);
});

test('lone surrogates are removed; valid emoji survive', () => {
  const result = scrub('ok \uD83D alone \uDE00 and 😀 fine');
  assert.equal(result.text, 'ok alone and 😀 fine');
  assert.equal(result.removed.control, 2);
});

test('fullwidth and Arabic-Indic digits cannot be used to dodge the phone patterns', () => {
  assert.equal(scrub('call ０５０－１２３４５６７ now').removed.phone, 1);
  assert.equal(scrub('call ٠٥٠-١٢٣٤٥٦٧ now').removed.phone, 1);
});

// ------------------------------------------------------------------ e-mail

test('e-mail spellings', () => {
  const cases = [
    'john@example.com',
    'john.doe+jobs@sub.example.co.il',
    'JOHN_DOE@EXAMPLE.ORG',
    'a-b%c@x-y.io',
    'contact me at (john@example.com).',
    'mailto:john@example.com',
    'john [at] example [dot] com',
    'john(at)example(dot)com',
    'ג׳ון.כהן@example.co.il',
  ];
  for (const input of cases) {
    const result = scrub(`Hi ${input} bye`);
    assert.ok(!/@|example|john/i.test(result.text), `${input} -> ${result.text}`);
    assert.equal(result.removed.email, 1, `${input} -> ${JSON.stringify(result.removed)}`);
    assert.equal(result.removed.handle, 0, `${input} left a handle behind`);
  }
});

test('an @ inside a removed e-mail is not counted again as a handle; a real handle is', () => {
  const result = scrub('write to john@example.com or follow @john_doe and @יוסי.כהן');
  assert.equal(result.removed.email, 1);
  assert.equal(result.removed.handle, 2);
  assert.ok(!result.text.includes('@'));
});

test('near-miss e-mails stay: no domain, no TLD, lone @', () => {
  assert.equal(text('meet @ 9:00 at the office'), 'meet @ 9:00 at the office');
  assert.equal(text('user@localhost and a@b'), 'user@localhost and a@b');
});

// ------------------------------------------------------------------ phones

const PHONES = [
  ['mobile plain', '0501234567'],
  ['mobile dash', '050-1234567'],
  ['mobile 3-4', '050-123-4567'],
  ['mobile spaces', '050 123 4567'],
  ['mobile 2-2-3', '050-12-34-567'],
  ['mobile dots', '050.123.4567'],
  ['mobile paren', '(050) 123-4567'],
  ['mobile spelled single digits', '0 5 0 1 2 3 4 5 6 7'],
  ['landline dash', '03-1234567'],
  ['landline paren', '(03) 123-4567'],
  ['landline spaces', '03 123 4567'],
  ['landline 09', '09-8765432'],
  ['voip 072', '072-123-4567'],
  ['+972 mobile dashes', '+972-50-1234567'],
  ['+972 mobile spaces', '+972 54 123 4567'],
  ['+972 trunk zero', '+972 (0)50 123 4567'],
  ['+972 landline', '+972-3-123-4567'],
  ['972 no plus', '972501234567'],
  ['00972', '00972-52-1234567'],
  ['toll free', '1-800-123-456'],
  ['+44 spaces', '+44 20 7946 0958'],
  ['+1 parens', '+1 (212) 555-1234'],
  ['+49 dots', '+49.30.123456'],
  ['+33 dashes', '+33-1-23-45-67-89'],
  ['00 prefix', '0049 30 123456'],
  ['US parens', '(212) 555-1234'],
  ['US dashes', '212-555-1234'],
  ['RLM between groups', '050‏-1234567'],
];

test('phone spellings (at least 12) are removed and counted once each', () => {
  assert.ok(PHONES.length >= 12);
  for (const [label, phone] of PHONES) {
    const result = scrub(`צרו קשר: ${phone} תודה`);
    assert.equal(result.text, 'צרו קשר: תודה', `${label}: ${JSON.stringify(result.text)}`);
    assert.equal(result.removed.phone, 1, `${label}: ${JSON.stringify(result.removed)}`);
  }
});

test('several numbers in one text are counted separately; punctuation around them survives', () => {
  const result = scrub('Call 050-1234567, or 03-7654321; (+44 20 7946 0958).');
  assert.equal(result.removed.phone, 3);
  assert.equal(result.text, 'Call , or ; ).');
});

const NOT_PHONES = [
  'שכר 12,000-15,000 ש"ח',
  '5 שנות ניסיון',
  'משרה 2020-2024',
  'תאריך 03/12/2026',
  'תאריך 09.12.2026 10:00',
  'תאריך 08-12-2026',
  'שעות 10:00-18:00',
  'שעות 08.00-17.00',
  'גרסה 2.3.1 ו-v10.4.2',
  'ת.ז. 123456789',
  'מס׳ משרה 4821973',
  'מספר 1,234,567',
  'טווח 8000 - 12000',
  'נוסדה ב-1998 וצמחה ל-250 עובדים',
  'שכר 1500-2000 לשעה',
  'ISBN 2026 12 08',
  'RFC 7231 and port 8080',
  '22.12.2026-05.01.2027',
  'C++ 12345678 is not +number',
  '3.5 years, 4.25% rate',
];

test('Hebrew text with digits that is not a phone number is left untouched (at least 8 near-misses)', () => {
  assert.ok(NOT_PHONES.length >= 8);
  for (const input of NOT_PHONES) {
    const result = scrub(input);
    assert.equal(result.text, input, `changed: ${input} -> ${result.text}`);
    assert.equal(totalRemoved(result.removed), 0, `counted: ${input} -> ${JSON.stringify(result.removed)}`);
  }
});

test('a phone next to a year or a salary is removed without eating the neighbours', () => {
  assert.equal(text('2024 050-1234567 שכר 12,000-15,000'), '2024 שכר 12,000-15,000');
  assert.equal(text('שכר 12,000-15,000 טלפון 03-1234567'), 'שכר 12,000-15,000 טלפון');
});

// --------------------------------------------------- URLs, handles, chat links

test('URL spellings', () => {
  const cases = [
    'https://example.com/jobs/1?x=2#top',
    'http://example.com',
    'HTTPS://EXAMPLE.COM/A',
    'www.example.com',
    'www.example.co.il/path',
    'example.co.il',
    'example.com/path',
    'sub.domain.example.org:8080/a/b',
    'bit.ly/3abcDEF',
    'tinyurl.com/abc',
    'ftp://files.example.com/x',
    '//cdn.example.com/x.js',
    'whatsapp://send?phone=972501234567',
    'tel:+972501234567',
  ];
  for (const input of cases) {
    const result = scrub(`ראו ${input} בבקשה`);
    assert.equal(result.text, 'ראו בבקשה', `${input} -> ${result.text}`);
    assert.equal(result.removed.url, 1, `${input} -> ${JSON.stringify(result.removed)}`);
  }
});

test('trailing punctuation after a URL stays in the text', () => {
  assert.equal(text('See https://example.com/a, then www.example.org.'), 'See , then .');
  assert.equal(text('(https://example.com/a)'), '()');
});

test('technology names and abbreviations are not URLs', () => {
  const input = 'React.js, Node.js, Next.js, Vue.js/Nuxt.js, e.g. i.e. U.S.A. file.py index.html v1.2.3 3.14';
  assert.equal(text(input), input);
});

test('chat links are counted as chat links, not URLs', () => {
  const cases = [
    'https://wa.me/972501234567',
    'wa.me/972501234567',
    'https://chat.whatsapp.com/AbCdEf123',
    'https://api.whatsapp.com/send?phone=972501234567',
    't.me/some_channel',
    'https://t.me/+abcDEF',
    'telegram.me/someone',
    'https://discord.gg/abc123',
    'https://discord.com/invite/abc123',
    'signal.me/#p/+972501234567',
  ];
  for (const input of cases) {
    const result = scrub(`הצטרפו ${input} עכשיו`);
    assert.equal(result.text, 'הצטרפו עכשיו', `${input} -> ${result.text}`);
    assert.equal(result.removed.chatLink, 1, `${input} -> ${JSON.stringify(result.removed)}`);
    assert.equal(result.removed.url, 0, `${input} counted as url`);
    assert.equal(result.removed.phone, 0, `${input} counted as phone`);
  }
});

test('handles', () => {
  const result = scrub('IG @cool.dev_1, X: @joe, טלגרם @דנה_כהן. ');
  assert.equal(result.removed.handle, 3);
  assert.ok(!result.text.includes('@'));
  assert.equal(text('cost @ 5 per hour, a @ b'), 'cost @ 5 per hour, a @ b');
});

test('counts per type add up', () => {
  const result = scrub('a@b.co 050-1234567 https://x.example/y @handle wa.me/1 ‮ \u0000');
  assert.deepEqual({ ...result.removed }, { email: 1, phone: 1, url: 1, handle: 1, chatLink: 1, control: 1, bidi: 1 });
  assert.equal(totalRemoved(result.removed), 7);
});

// -------------------------------------------------------------- whitespace

test('line breaks are normalised, runs of spaces collapse, at most one blank line, text is trimmed', () => {
  assert.equal(text('  a \r\n b\r c\n\n\n\n\nd \t\t e  \n\n  '), 'a\nb\nc\n\nd e');
  assert.equal(text('line1\r\n\r\n\r\nline2'), 'line1\n\nline2');
});

test('keepLineBreaks: false turns line breaks into single spaces', () => {
  assert.equal(text('a\nb\r\n\r\nc\n\n\nd  e', { maxLength: 100, keepLineBreaks: false }), 'a b c d e');
  assert.equal(text('<p>one</p><p>two</p>', { maxLength: 100, keepLineBreaks: false }), 'one two');
});

test('a removed item on its own line does not leave extra blank lines', () => {
  assert.equal(text('first\n050-1234567\nsecond\n\nhttps://example.com\n\nthird'), 'first\n\nsecond\n\nthird');
});

// -------------------------------------------------------------- truncation

test('truncation cuts at a word boundary and reports it', () => {
  const result = scrub('alpha beta gamma delta', { maxLength: 13 });
  assert.equal(result.text, 'alpha beta');
  assert.equal(result.truncated, true);
  assert.ok(result.text.length <= 13);
  assert.deepEqual(scrub('alpha beta gamma delta', { maxLength: 11 }).text, 'alpha beta');
  assert.equal(scrub('alpha beta', { maxLength: 10 }).truncated, false);
  assert.equal(scrub('alpha beta', { maxLength: 10 }).text, 'alpha beta');
});

test('a cut that lands exactly on a space keeps the whole word before it', () => {
  assert.equal(text('alpha beta gamma', { maxLength: 10 }), 'alpha beta');
});

test('truncation in Hebrew and with a single over-long word', () => {
  assert.equal(text('שלום עולם יפה מאוד', { maxLength: 12 }), 'שלום עולם');
  assert.equal(text('x'.repeat(50), { maxLength: 10 }), 'x'.repeat(10));
});

test('truncation never splits a surrogate pair', () => {
  const emoji = '😀'.repeat(20);
  for (let max = 1; max <= 9; max++) {
    const out = text(emoji, { maxLength: max });
    assert.ok(out.length <= max);
    assert.equal(out.length % 2, 0, `half pair at ${max}`);
    assert.ok(!/[\uD800-\uDBFF]$/.test(out) && !/^[\uDC00-\uDFFF]/.test(out));
    assert.equal([...out].every((ch) => ch === '😀'), true);
  }
  const mixed = text('ab 😀😀😀 cd', { maxLength: 6 });
  assert.equal(mixed, 'ab');
  assert.equal(text('abc😀def', { maxLength: 4 }), 'abc');
});

test('maxLength 0 or invalid gives empty text and truncated', () => {
  assert.deepEqual({ ...scrub('abc', { maxLength: 0 }) }.text, '');
  assert.equal(scrub('abc', { maxLength: 0 }).truncated, true);
  assert.equal(scrub('abc', { maxLength: Number.NaN }).text, '');
});

test('counts cover the removed items even when they sit beyond the cut', () => {
  const result = scrub(`${'word '.repeat(20)}050-1234567 a@b.co`, { maxLength: 30 });
  assert.equal(result.removed.phone, 1);
  assert.equal(result.removed.email, 1);
  assert.equal(result.truncated, true);
});

test('a cut cannot leave a fragment that looks like a contact detail', () => {
  // "example.company" is not a known domain, but a hard cut after "example.co" would leave one
  const out = scrub('x'.repeat(5) + ' ' + 'example.company', { maxLength: 16 });
  assert.ok(!/example\.co\b/.test(out.text), out.text);
  assert.equal(scrub(out.text, { maxLength: 16 }).text, out.text);
});

// ---------------------------------------------------------- hostile input

test('1 MB of HTML, of text, of digits, of at-signs and dots all finish within the budget', () => {
  const MB = 1_048_576;
  const repeat = (unit) => unit.repeat(Math.ceil(MB / unit.length)).slice(0, MB);
  const cases = [
    ['plain Hebrew text', repeat('שלום עולם, אנחנו מחפשים מפתח. ')],
    ['digits', repeat('1')],
    ['digits and dots', repeat('1.')],
    ['digits and dashes', repeat('0-')],
    ['digits and spaces', repeat('1 ')],
    ['phone starts', repeat('050-')],
    ['plus signs', repeat('+1 ')],
    ['at signs', repeat('@')],
    ['a@', repeat('a@')],
    ['a.a@', repeat('a.a@')],
    ['dots and ats', repeat('.@')],
    ['dash dot at', repeat('-.@')],
    ['letters and dots', repeat('a.')],
    ['www dots', repeat('www.')],
    ['http starts', repeat('http://')],
    ['spaces', repeat(' ')],
    ['newlines', repeat('\n')],
    ['unterminated tags', repeat('<a ')],
    ['entities', repeat('&amp;')],
    ['bidi', repeat('‮')],
    ['null bytes', repeat('\u0000')],
    ['lone surrogates', repeat('\uD800')],
    ['html with scripts', repeat('<p>text</p><script>x()</script>')],
    ['mixed contact details', repeat('mail a@b.co tel 050-1234567 https://x.example/y @h ')],
  ];
  for (const [label, input] of cases) {
    assert.equal(input.length, MB, label);
    const result = timed(label, () => scrub(input, { maxLength: 400 }));
    assert.ok(result.text.length <= 400, label);
  }
});

test('input beyond the hard cap is cut and reported as truncated', () => {
  const result = timed('3 MB', () => scrub('word '.repeat(600_000), { maxLength: 100 }));
  assert.equal(result.truncated, true);
  assert.ok(result.text.length <= 100);
});

// -------------------------------------------------------------- idempotence

test('scrub(scrub(x)) === scrub(x), including counts of the second pass being zero', () => {
  const samples = [
    '<p>Hello <b>wor‮ld</b> 050-1234567 a@b.co https://x.example/y @h wa.me/1</p><script>x()</script>',
    '&lt;script&gt;alert(1)&lt;/script&gt; &amp;amp; &amp;lt;b&amp;gt;',
    'שכר 12,000-15,000, 5 שנות ניסיון, 03/12/2026\r\n\r\n\r\n\r\nשורה   אחרונה',
    'a@@b.com @@x.y @a@b.co',
    'example.company example.co example.com.',
    'x'.repeat(30) + ' 😀😀😀 ' + 'y'.repeat(30),
    'john [at] example [dot] com',
    '<<b>b>text<</b>/b>',
    '+972-50-1234567+972-50-1234567',
    '\u0000‮​',
  ];
  for (const sample of samples) {
    for (const options of [{ maxLength: 10_000 }, { maxLength: 17 }, { maxLength: 10_000, keepLineBreaks: false }]) {
      const first = scrub(sample, options);
      const second = scrub(first.text, options);
      assert.equal(second.text, first.text, `${JSON.stringify(sample)} with ${JSON.stringify(options)}`);
      assert.equal(totalRemoved(second.removed), 0, `second pass removed something from ${JSON.stringify(first.text)}`);
    }
  }
});

test('the output never contains markup, controls, bidi overrides or contact details, whatever the input', () => {
  const nasty = [
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">x</a>',
    '<svg><script>alert(1)</script></svg>',
    '<!-- 050-1234567 --><b>ok</b>',
    '<![CDATA[ x@y.co ]]>',
    '"><script>alert(1)</script>',
    'ab‮\u0000cd',
  ];
  for (const input of nasty) {
    const out = text(input);
    assert.ok(!/<[a-z!/?]/i.test(out), `markup in ${JSON.stringify(out)}`);
    assert.ok(!/[\u0000-\u0008\u000B-\u001F\u007F-\u009F‪-‮⁦-⁩]/.test(out));
    assert.ok(!/alert|1234567|x@y/.test(out), out);
  }
});

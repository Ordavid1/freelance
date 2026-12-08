import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadModule } from './helpers/load-ts.mjs';

const stubs = { '@/lib/security/human-token-client': { humanCheckHeaders: async () => ({}) } };
const form = loadModule('src/lib/external/report-form.ts', { stubs });
const copy = loadModule('src/components/external-opportunities-copy.ts');
const { DIALOG_COPY, ANALYTICS_IDS } = copy;
const dialog = loadModule('src/components/external-report-dialog.tsx', { stubs: { ...stubs, './external-report-dialog.module.css': {} } });

const base = { kind: 'removal', message: 'זו הודעה של יותר מעשרה תווים', contact: '', website: '' };
const item = { slug: 'ext:src:1' };
const response = (status, body) => ({ status, ok: status === 200, json: async () => { if (body === undefined) throw new Error('no body'); return body; } });

test('validation messages and limits', () => {
  assert.equal(form.validateReport(base).ok, true);
  assert.deepEqual({ ...form.validateReport({ ...base, message: '  קצר  ' }) }, { ok: false, field: 'message', message: DIALOG_COPY.errors.messageShort });
  assert.equal(form.validateReport({ ...base, message: 'x'.repeat(10) }).ok, true);
  assert.equal(form.validateReport({ ...base, message: 'x'.repeat(1000) }).ok, true);
  assert.equal(form.validateReport({ ...base, message: 'x'.repeat(1001) }).message, DIALOG_COPY.errors.messageLong);
  assert.equal(form.validateReport({ ...base, contact: 'y'.repeat(200) }).ok, true);
  const long = form.validateReport({ ...base, contact: 'y'.repeat(201) });
  assert.equal(long.field, 'contact');
  assert.equal(long.message, DIALOG_COPY.errors.contactLong);
  assert.deepEqual({ ...form.REPORT_LIMITS }, { messageMin: 10, messageMax: 1000, contactMax: 200 });
});

test('honeypot is present, hidden, empty and out of the tab order', () => {
  const html = renderToStaticMarkup(createElement(dialog.ExternalReportDialog, { item, onClose() {} }));
  const input = html.match(/<input[^>]*name="website"[^>]*>/)?.[0] ?? '';
  assert.match(input, /tabindex="-1"/i);
  assert.match(input, /autoComplete="off"|autocomplete="off"/i);
  assert.match(input, /value=""/);
  assert.match(html, /<div class="[^"]*"? ?aria-hidden="true"><input[^>]*name="website"|aria-hidden="true"[^>]*><input[^>]*name="website"/);
  assert.match(readFileSync('src/components/external-report-dialog.module.css', 'utf8'), /\.honeypot \{[^}]*clip-path: inset\(50%\)/);
});

test('dialog markup: role, label, fields, retention, analytics id', () => {
  const html = renderToStaticMarkup(createElement(dialog.ExternalReportDialog, { item, onClose() {} }));
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-modal="true"/);
  const labelled = html.match(/aria-labelledby="([^"]+)"/)[1];
  const heading = html.match(/<h2[^>]*>/i)[0];
  assert.ok(heading.includes(`id="${labelled}"`) && /tabindex="-1"/i.test(heading), 'the heading is the labelled, focusable element');
  assert.equal((html.match(/type="radio"/g) ?? []).length, 3);
  assert.equal(html.split(DIALOG_COPY.retention).length, 2);
  assert.match(html, new RegExp(`data-analytics-id="${ANALYTICS_IDS.reportSend}"`));
  assert.match(html, /role="status"/);
  assert.ok(!html.includes(item.slug));
});

test('request shape and headers', async () => {
  const calls = [];
  const fetchMock = async (url, init) => { calls.push({ url, init }); return response(200, { ok: true }); };
  const result = await form.sendReport('ext:src:1', { ...base, contact: ' a@b.co ', website: 'bot' }, { fetch: fetchMock, headers: async () => ({ 'x-human-token': 'tok' }) });
  assert.deepEqual({ ...result }, { ok: true });
  assert.equal(calls[0].url, '/api/external/report');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual({ ...calls[0].init.headers }, { 'Content-Type': 'application/json', 'x-human-token': 'tok' });
  assert.deepEqual(JSON.parse(calls[0].init.body), { slug: 'ext:src:1', kind: 'removal', message: base.message, contact: 'a@b.co', website: 'bot' });
  await form.sendReport('ext:src:1', base, { fetch: fetchMock, headers: async () => ({}) });
  assert.ok(!('contact' in JSON.parse(calls[1].init.body)));
});

test('invalid input never reaches the network', async () => {
  const result = await form.sendReport('s', { ...base, message: 'קצר' }, { fetch: async () => { throw new Error('called'); } });
  assert.equal(result.reason, 'validation');
});

test('every 200 gives the same result', async () => {
  for (const body of [{ ok: true }, {}, undefined]) {
    assert.deepEqual({ ...(await form.sendReport('ext:a:1', base, { fetch: async () => response(200, body), headers: async () => ({}) })) }, { ok: true });
  }
});

test('failure messages', async () => {
  const run = (fetchImpl) => form.sendReport('s', base, { fetch: fetchImpl, headers: async () => ({}) });
  const E = DIALOG_COPY.errors;
  assert.deepEqual({ ...(await run(async () => response(429, { code: 'RATE_LIMITED' }))) }, { ok: false, reason: 'rate-limited', message: E.rateLimited });
  assert.deepEqual({ ...(await run(async () => response(429))) }, { ok: false, reason: 'rate-limited', message: E.rateLimited });
  assert.deepEqual({ ...(await run(async () => response(403, { code: 'HUMAN_CHECK_FAILED' }))) }, { ok: false, reason: 'human-check', message: E.humanCheck });
  assert.equal((await run(async () => response(503, { code: 'HUMAN_CHECK_UNAVAILABLE' }))).reason, 'human-check');
  assert.deepEqual({ ...(await run(async () => response(400, { code: 'INVALID' }))) }, { ok: false, reason: 'invalid', message: E.invalid });
  assert.deepEqual({ ...(await run(async () => response(503, { code: 'UNAVAILABLE' }))) }, { ok: false, reason: 'unavailable', message: E.unavailable });
  assert.equal((await run(async () => response(500))).reason, 'unavailable');
  assert.deepEqual({ ...(await run(async () => { throw new TypeError('offline'); })) }, { ok: false, reason: 'network', message: E.network });
});

test('trap focus arithmetic', () => {
  const t = form.trapTabTarget;
  assert.equal(t(2, 3, false), 0);
  assert.equal(t(0, 3, true), 2);
  assert.equal(t(-1, 3, true), 2);
  assert.equal(t(-1, 3, false), 0);
  assert.equal(t(1, 3, false), null);
  assert.equal(t(1, 3, true), null);
  assert.equal(t(0, 0, false), null);
});

test('focus returns to the dialog heading when the form is replaced by the confirmation', () => {
  const source = readFileSync('src/components/external-report-dialog.tsx', 'utf8');
  assert.match(source, /useEffect\(\(\) => \{ if \(status === 'done'\) headingRef\.current\?\.focus\(\); \}, \[status\]\)/);
});

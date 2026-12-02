import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/load-ts.mjs';

function capture(fn) {
  const out = { error: [], warn: [] };
  const [e, w] = [console.error, console.warn];
  console.error = (line) => out.error.push(JSON.parse(line));
  console.warn = (line) => out.warn.push(JSON.parse(line));
  try { fn(); } finally { console.error = e; console.warn = w; }
  return out;
}

test('logFailure writes one structured line with severity and event, drops undefined and cannot be overridden by fields', () => {
  const { logFailure } = loadModule('src/lib/observability/failure-log.ts');
  const out = capture(() => logFailure('integration_oauth_failed', { provider: 'github', stage: 'token_exchange', providerStatus: 502, gone: undefined, severity: 'INFO', event: 'x' }));
  assert.deepEqual(out.error, [{ severity: 'ERROR', event: 'integration_oauth_failed', provider: 'github', stage: 'token_exchange', providerStatus: 502 }]);
});

test('a WARNING is written to warn so it is visible but does not match an ERROR alert; long strings are cut', () => {
  const { logFailure } = loadModule('src/lib/observability/failure-log.ts');
  const out = capture(() => logFailure('integration_oauth_rejected', { reason: 'x'.repeat(500) }, 'WARNING'));
  assert.equal(out.error.length, 0);
  assert.equal(out.warn[0].severity, 'WARNING');
  assert.equal(out.warn[0].reason.length, 200);
});

function health(env) {
  return loadModule('src/lib/integrations/health.ts', { env, stubs: { 'node:crypto': { randomBytes: () => Buffer.alloc(0) } } }).checkIntegrations();
}

test('health check names what is missing and never the values', () => {
  const checks = health({ GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'sekret', GITHUB_REDIRECT_URI: 'https://freelance-place.com/api/integrations/github/callback', RESEND_API_KEY: 'k' });
  const byId = Object.fromEntries(checks.map((c) => [c.id, c]));
  assert.equal(byId.github.ok, true);
  assert.equal(byId.linkedin.ok, false);
  assert.equal(byId.vertex_ai.missing.join(), 'GOOGLE_CLOUD_PROJECT');
  assert.equal(byId.cardcom, undefined, 'billing switched off: not checked');
  assert.ok(!JSON.stringify(checks).includes('sekret'));
});

test('cardcom is checked once billing is on', () => {
  const checks = health({ BILLING_ENABLED: 'true' });
  assert.deepEqual(checks.find((c) => c.id === 'cardcom').missing.length, 3);
});

test('errorMessage redacts bearer tokens, key=value secrets, JWTs and long opaque strings', () => {
  const { errorMessage } = loadModule('src/lib/observability/failure-log.ts');
  // Assembled at run time so the test file holds no token-shaped literal for secret scanners to flag.
  const jwt = ['eyJ', 'hbGciOiJIUzI1NiJ9'].join('') + '.' + ['eyJ', 'zdWIiOiIxMjM0NTY3ODkwIn0'].join('') + '.' + 'abcdefghijk';
  const oauth = 'gho' + '_secretvalue';
  const text = errorMessage(new Error(`401 Bearer abc.def-123 access_token=${oauth} code: 4/0AbCdEf jwt ${jwt} blob ${'a'.repeat(40)} ok`));
  for (const leaked of ['abc.def-123', oauth, '4/0AbCdEf', jwt, 'a'.repeat(40)]) assert.ok(!text.includes(leaked), `leaked ${leaked}: ${text}`);
  assert.ok(text.endsWith('ok'));
  assert.equal(errorMessage(new Error('Profile request failed (502)')), 'Profile request failed (502)');
});

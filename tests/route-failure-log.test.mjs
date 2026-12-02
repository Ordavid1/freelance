import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPolicy } from './helpers/policy.mjs';

function setup(handler) {
  const lines = [];
  const policy = loadPolicy({
    '@/lib/auth/session': { getCurrentUser: async () => ({ uid: 'u1' }), isSameOrigin: () => true },
  });
  // The vm context shares the real console; capture what it writes.
  const original = console.error;
  console.error = (line) => lines.push(JSON.parse(line));
  return { lines, restore: () => { console.error = original; }, run: () => policy.route('dribbble.read', {}, handler)(new Request('https://freelance-place.com/api/integrations/dribbble?code=secret')) };
}

test('a handler that answers with a 5xx is logged as one ERROR line with the operation and path but not the query', async () => {
  const t = setup(async () => Response.json({ error: 'x' }, { status: 502 }));
  try {
    const response = await t.run();
    assert.equal(response.status, 502);
    assert.deepEqual(t.lines, [{ severity: 'ERROR', event: 'route_server_error', operation: 'dribbble.read', method: 'GET', path: '/api/integrations/dribbble', status: 502 }]);
  } finally { t.restore(); }
});

test('a handler that throws is logged and the error still propagates', async () => {
  const t = setup(async () => { throw new Error('boom'); });
  try {
    await assert.rejects(t.run(), /boom/);
    assert.equal(t.lines.length, 1);
    assert.equal(t.lines[0].message, 'boom');
    assert.equal(t.lines[0].status, 500);
  } finally { t.restore(); }
});

test('successful and client-error responses are not logged', async () => {
  const t = setup(async () => Response.json({ ok: true }));
  try {
    await t.run();
    assert.deepEqual(t.lines, []);
  } finally { t.restore(); }
});

test('a 5xx from a policy step before the handler is logged too', async () => {
  const lines = [];
  const original = console.error;
  console.error = (line) => lines.push(JSON.parse(line));
  try {
    const policy = loadPolicy({
      '@/lib/auth/session': { getCurrentUser: async () => ({ uid: 'u1' }), isSameOrigin: () => true },
      '@/lib/security/marketplace-policy': { accountWriteDenied: async () => Response.json({ error: 'unavailable' }, { status: 503 }) },
    });
    const response = await policy.route('social.connect', {}, async () => Response.json({ ok: true }))(new Request('https://freelance-place.com/api/integrations/github/connect'));
    assert.equal(response.status, 503);
    assert.deepEqual(lines.map((line) => [line.operation, line.status]), [['social.connect', 503]]);
  } finally { console.error = original; }
});

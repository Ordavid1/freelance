import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Browsers block a popup opened after an await in the click handler (the user activation is spent), which shows as a sign-in error on the
// first click. Every Google popup must start before the handler's first await.
for (const file of ['src/components/sign-in-options.tsx', 'src/components/auth-control.tsx', 'src/components/sign-in-methods.tsx']) {
  test(`${file}: signInWithPopup runs before any await`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const call = source.search(/=\s*(?:sdk\.)?signInWithPopup\(/);
    assert.ok(call > 0, 'popup call found');
    const handlerStart = source.lastIndexOf('function ', call);
    assert.doesNotMatch(source.slice(handlerStart, call), /\bawait\b/);
  });
}

test('the Firebase client config is fetched once per page', () => {
  const source = readFileSync(new URL('../src/lib/auth/firebase-client.ts', import.meta.url), 'utf8');
  assert.match(source, /clientAuth \?\?= loadClientAuth\(\)/);
});

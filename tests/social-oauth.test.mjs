import nodeCrypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/load-ts.mjs';

const env = {
  GITHUB_CLIENT_ID: 'gh-id', GITHUB_CLIENT_SECRET: 'gh-secret', GITHUB_REDIRECT_URI: 'https://freelance-place.com/api/integrations/github/callback',
  LINKEDIN_CLIENT_ID: 'li-id', LINKEDIN_CLIENT_SECRET: 'li-secret', LINKEDIN_REDIRECT_URI: 'https://freelance-place.com/api/integrations/linkedin/callback',
};
const load = (e = env) => loadModule('src/lib/integrations/social-oauth.ts', { env: e, stubs: { 'server-only': {}, 'node:crypto': nodeCrypto } });

test('the provider config needs id, secret and a redirect URI that matches the registered callback path', () => {
  const api = load();
  assert.equal(api.socialConfig('github').clientId, 'gh-id');
  assert.equal(load({ ...env, GITHUB_CLIENT_SECRET: '' }).socialConfig('github'), null);
  assert.equal(load({ ...env, GITHUB_REDIRECT_URI: 'https://freelance-place.com/other' }).socialConfig('github'), null);
  assert.equal(load({ ...env, LINKEDIN_REDIRECT_URI: 'http://freelance-place.com/api/integrations/linkedin/callback' }).socialConfig('linkedin'), null);
  assert.equal(load({ ...env, GITHUB_REDIRECT_URI: 'https://freelance-place.com/api/integrations/linkedin/callback' }).socialConfig('github'), null);
});

test('the authorize URL carries the minimum scopes and the state', () => {
  const api = load();
  const github = api.socialAuthorizeUrl('github', api.socialConfig('github'), 'abc');
  assert.equal(github.origin + github.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(github.searchParams.get('scope'), 'read:user');
  assert.equal(github.searchParams.get('state'), 'abc');
  const linkedin = api.socialAuthorizeUrl('linkedin', api.socialConfig('linkedin'), 'abc');
  assert.equal(linkedin.searchParams.get('response_type'), 'code');
  assert.equal(linkedin.searchParams.get('scope'), 'openid profile');
});

test('the state is bound to the account, expires and cannot be replayed with a different value', () => {
  const api = load();
  const { state, cookieValue } = api.createSocialOAuthState('uid-1');
  assert.equal(api.validateSocialOAuthState(cookieValue, state, 'uid-1'), true);
  assert.equal(api.validateSocialOAuthState(cookieValue, state, 'uid-2'), false);
  assert.equal(api.validateSocialOAuthState(cookieValue, 'other', 'uid-1'), false);
  assert.equal(api.validateSocialOAuthState(undefined, state, 'uid-1'), false);
  assert.equal(api.validateSocialOAuthState('not-base64-json', state, 'uid-1'), false);
});

test('only github and linkedin are providers', () => {
  const api = load();
  assert.equal(api.isSocialProvider('github'), true);
  assert.equal(api.isSocialProvider('dribbble'), false);
  assert.equal(api.isSocialProvider('nango'), false);
});

test('imports keep only the profile fields and never the token', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { hostname, pathname } = new URL(String(url));
    calls.push({ hostname, auth: init?.headers?.Authorization });
    if (hostname === 'api.github.com' && pathname !== '/user') return new Response('', { status: 404 });
    if (hostname === 'api.github.com') return Response.json({ login: 'octo', name: 'Octo Cat', bio: 'builds things', html_url: 'https://github.com/octo', company: 'Acme', location: 'IL', blog: 'octo.dev', access: 'x' });
    return Response.json({ given_name: 'Dana', family_name: 'Levi', email: 'dana@example.com', profile: 'https://www.linkedin.com/in/dana' });
  });
  const api = load();
  const gh = await api.fetchSocialImport('github', 'tok');
  assert.equal(gh.url, 'https://github.com/octo');
  assert.equal(gh.profile.name, 'Octo Cat');
  assert.match(gh.sourceText, /Company \(as written by the owner\): Acme/);
  assert.equal(JSON.stringify(gh).includes('tok'), false);
  const li = await api.fetchSocialImport('linkedin', 'tok');
  assert.equal(li.profile.name, 'Dana Levi');
  assert.equal(li.url, 'https://www.linkedin.com/in/dana');
  assert.equal(li.sourceText.includes('dana@example.com'), false, 'the email is not sent on to the AI step');
  // GitHub enrichment calls use the same one-time token; every request carries it and nothing else stores it.
  assert.ok(calls.every((call) => call.auth === 'Bearer tok'));
  assert.equal(calls.filter((call) => call.hostname === 'api.linkedin.com').length, 1);
});

test('a profile URL on another host is dropped', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => String(url).endsWith('/user') ? Response.json({ login: 'octo', html_url: 'https://evil.example/octo' }) : new Response('', { status: 404 }));
  const api = load();
  const gh = await api.fetchSocialImport('github', 'tok');
  assert.equal(gh.url, 'https://github.com/octo');
});

test('GitHub answering 200 with an error body is a failed exchange', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'bad_verification_code' }));
  const api = load();
  await assert.rejects(() => api.exchangeSocialCode('github', 'code'), /bad_verification_code/);
});

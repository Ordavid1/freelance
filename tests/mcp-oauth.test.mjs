import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadModule } from './helpers/load-ts.mjs';
import { RECORDS, SITE, captureLogs, loadOAuth, newPkce, oauthStubs } from './helpers/mcp-harness.mjs';

// The authorization server of the MCP endpoint (src/lib/oauth) and what /mcp requires of a caller: the discovery documents, dynamic
// client registration, the authorization code flow with PKCE, token rotation, the kill switch, and the membership check on every request.
// The adapter, the OAuth code, the MCP SDK and the site's own membership rule (`accessFromRecord`) are real; Firestore is in memory.

const nodeRequire = createRequire(import.meta.url);
const sdkAuth = nodeRequire('@modelcontextprotocol/sdk/shared/auth.js');
const MCP = `${SITE}/mcp`;
const plain = value => JSON.parse(JSON.stringify(value));
const challengeHeader = response => response.headers.get('www-authenticate') ?? '';
const docs = (oauth, name) => oauth.db.docs(name);

// ---------------------------------------------------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------------------------------------------------

test('protected resource metadata (RFC 9728): the MCP resource and its authorization server, at the path /mcp challenges point to and at the bare path', async () => {
  const oauth = loadOAuth();
  for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
    const response = await oauth.routes.resourceMetadata.GET(oauth.get(path));
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    const body = await response.json();
    assert.equal(sdkAuth.OAuthProtectedResourceMetadataSchema.safeParse(body).success, true, 'the SDK accepts the document');
    assert.equal(body.resource, MCP);
    assert.deepEqual(body.authorization_servers, [SITE]);
    assert.deepEqual(body.bearer_methods_supported, ['header']);
    assert.deepEqual(body.scopes_supported, ['read']);
  }
  assert.equal((await oauth.routes.resourceMetadata.GET(oauth.get('/.well-known/oauth-protected-resource/other'))).status, 404, 'only this resource is described');
});

test('authorization server metadata (RFC 8414): endpoints, authorization code and refresh grants, PKCE S256 only, public clients only', async () => {
  const oauth = loadOAuth();
  const response = await oauth.routes.serverMetadata.GET(oauth.get('/.well-known/oauth-authorization-server'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(sdkAuth.OAuthMetadataSchema.safeParse(body).success, true, 'the SDK accepts the document');
  assert.deepEqual(plain({ ...body, service_documentation: undefined }), {
    issuer: SITE,
    authorization_endpoint: `${SITE}/oauth/authorize`,
    token_endpoint: `${SITE}/oauth/token`,
    registration_endpoint: `${SITE}/oauth/register`,
    scopes_supported: ['read'],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
  });
  assert.equal(body.client_id_metadata_document_supported, undefined, 'Client ID Metadata Documents are not offered');
});

test('while the MCP switch is off every OAuth route answers 404 and writes nothing', async () => {
  const oauth = loadOAuth({ enabled: false });
  const answers = [
    await oauth.routes.resourceMetadata.GET(oauth.get('/.well-known/oauth-protected-resource/mcp')),
    await oauth.routes.serverMetadata.GET(oauth.get('/.well-known/oauth-authorization-server')),
    await oauth.routes.register.POST(oauth.post('/oauth/register', { redirect_uris: ['https://assistant.example/callback'] })),
    await oauth.routes.authorize.GET(oauth.get('/oauth/authorize?client_id=x')),
    await oauth.routes.token.POST(oauth.form({ grant_type: 'refresh_token' })),
    await oauth.routes.consent.POST(oauth.post('/api/oauth/consent', {}, { origin: SITE })),
    await oauth.routes.grants.GET(oauth.get('/api/oauth/grants')),
  ];
  assert.deepEqual(answers.map(response => response.status), Array(7).fill(404));
  assert.equal(oauth.db.writes.length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------------------------------------------------

test('dynamic client registration creates a public client: no secret, the redirect URIs as given, the name cleaned', async () => {
  const oauth = loadOAuth();
  const { response, body } = await oauth.register({ client_name: '  Help‮ful   Bot\u0000  ', client_secret: 'ignored', token_endpoint_auth_method: 'client_secret_basic' });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(body.client_id, /^mcp_[A-Za-z0-9_-]{20,40}$/);
  assert.equal(body.client_secret, undefined);
  assert.equal(body.token_endpoint_auth_method, 'none', 'the server substitutes what it supports');
  assert.equal(body.client_name, 'Helpful Bot');
  assert.deepEqual(body.redirect_uris, ['https://assistant.example/callback']);
  const stored = docs(oauth, 'oauthClients')[body.client_id];
  assert.equal(stored.disabled, false, 'new clients start switched on, with a kill switch field');
  assert.equal(JSON.stringify(stored).includes('ignored'), false);
});

test('registration refuses redirect URIs that could leak a code: plain http off loopback, fragments, credentials, script schemes, too many, none', async () => {
  const oauth = loadOAuth();
  const bad = [
    ['http://assistant.example/callback'], ['https://assistant.example/callback#frag'], ['https://user:pw@assistant.example/cb'], ['javascript:alert(1)'], ['data:text/html,x'],
    ['file:///etc/passwd'], ['/relative'], ['https://assistant.example/a b'], [], Array.from({ length: 11 }, (_, i) => `https://assistant.example/${i}`), ['https://a.example/ok', 'http://evil.example/'],
  ];
  for (const redirect_uris of bad) {
    const { response, body } = await oauth.register({ redirect_uris });
    assert.equal(response.status, 400, JSON.stringify(redirect_uris));
    assert.equal(body.error, 'invalid_client_metadata');
  }
  for (const redirect_uris of [['http://127.0.0.1:53682/callback'], ['http://localhost:3000/cb'], ['http://[::1]:8080/cb'], ['cursor://anysphere.cursor-retrieval/oauth/callback']]) {
    assert.equal((await oauth.register({ redirect_uris })).response.status, 201, redirect_uris[0]);
  }
  assert.equal(Object.keys(docs(oauth, 'oauthClients')).length, 4, 'a refused registration stores nothing');
  const unusable = await oauth.register({ grant_types: ['implicit'] });
  assert.equal(unusable.response.status, 400);
});

// ---------------------------------------------------------------------------------------------------------------------
// Authorization endpoint and consent
// ---------------------------------------------------------------------------------------------------------------------

test('authorize: an unknown client or a redirect URI that is not an exact match is shown as an error and never redirected to', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const pkce = newPkce();
  const unknown = await oauth.routes.authorize.GET(oauth.get(oauth.authorizeUrl({ ...client, client_id: 'mcp_nope_nope_nope_nope_nope' }, pkce)));
  assert.equal(unknown.status, 400);
  assert.equal((await unknown.json()).error, 'invalid_client');
  for (const redirect_uri of ['https://assistant.example/callback/', 'https://assistant.example/callback?x=1', 'https://assistant.example/Callback', 'https://assistant.example/callback#a', 'https://evil.example/callback', 'http://assistant.example/callback', '']) {
    const response = await oauth.routes.authorize.GET(oauth.get(oauth.authorizeUrl(client, pkce, { redirect_uri })));
    assert.equal(response.status, 400, redirect_uri);
    assert.equal(response.headers.get('location'), null, `${redirect_uri} is not a redirect target`);
    assert.equal((await response.json()).error, 'invalid_request');
  }
  assert.equal(Object.keys(docs(oauth, 'oauthRequests')).length, 0);
});

test('authorize: PKCE S256 is mandatory, and the other request errors go back to the registered redirect URI with state and iss', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const pkce = newPkce();
  const cases = [
    [{ code_challenge: '' }, 'invalid_request'], [{ code_challenge_method: 'plain' }, 'invalid_request'], [{ code_challenge_method: '' }, 'invalid_request'],
    [{ code_challenge: 'short' }, 'invalid_request'], [{ response_type: 'token' }, 'unsupported_response_type'], [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
  ];
  for (const [extra, error] of cases) {
    const response = await oauth.routes.authorize.GET(oauth.get(oauth.authorizeUrl(client, pkce, extra)));
    assert.equal(response.status, 302, JSON.stringify(extra));
    const location = new URL(response.headers.get('location'));
    assert.equal(`${location.origin}${location.pathname}`, 'https://assistant.example/callback');
    assert.deepEqual([location.searchParams.get('error'), location.searchParams.get('state'), location.searchParams.get('iss')], [error, 'xyz-state', SITE], JSON.stringify(extra));
    assert.equal(location.searchParams.get('code'), null);
  }
  const repeated = await oauth.routes.authorize.GET(oauth.get(`${oauth.authorizeUrl(client, pkce)}&state=again`));
  assert.equal(repeated.status, 400, 'a repeated parameter is refused');
  assert.equal(Object.keys(docs(oauth, 'oauthRequests')).length, 0);
});

test('authorize: a valid request is stored and the browser continues on the consent page, which needs the site session', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const pkce = newPkce();
  const response = await oauth.routes.authorize.GET(oauth.get(oauth.authorizeUrl(client, pkce)));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const location = new URL(response.headers.get('location'));
  assert.equal(location.pathname, '/oauth/consent');
  assert.match(location.searchParams.get('request'), /^[0-9a-f]{32}$/);
  const [pending] = Object.values(docs(oauth, 'oauthRequests'));
  assert.deepEqual([pending.clientId, pending.redirectUri, pending.codeChallenge, pending.resource, pending.state], [client.client_id, client.redirect_uris[0], pkce.challenge, MCP, 'xyz-state']);
  assert.ok(pending.expiresAtMs > Date.now() && pending.expiresAtMs <= Date.now() + 10 * 60_000);
  assert.equal(JSON.stringify(pending).includes(pkce.verifier), false);
});

test('the consent page address survives sign-in: only an exact consent request id is an allowed `next`', () => {
  const { safeNextPath, signInHref } = loadModule('src/lib/auth/safe-next.ts');
  const id = '0123456789abcdef0123456789abcdef';
  assert.equal(safeNextPath(`/oauth/consent?request=${id}`), `/oauth/consent?request=${id}`);
  assert.equal(safeNextPath(new URL(signInHref(`/oauth/consent?request=${id}`), SITE).searchParams.get('next')), `/oauth/consent?request=${id}`);
  for (const bad of [`/oauth/consent?request=${id}&x=1`, `/oauth/consent?request=${id}\n`, `/oauth/consent?request=${id.toUpperCase()}`, '/oauth/consent?request=abc', '/oauth/consent', `//evil.test/oauth/consent?request=${id}`, `https://evil.test/oauth/consent?request=${id}`, `/oauth/consent/?request=${id}`]) {
    assert.equal(safeNextPath(bad), '/', JSON.stringify(bad));
  }
});

test('consent: needs the signed-in site session and a same-origin request', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const authorized = await oauth.routes.authorize.GET(oauth.get(oauth.authorizeUrl(client, newPkce())));
  const request = new URL(authorized.headers.get('location')).searchParams.get('request');
  const attempt = (headers = { origin: SITE }) => oauth.routes.consent.POST(oauth.post('/api/oauth/consent', { request, decision: 'approve' }, headers));
  assert.equal((await attempt({ origin: 'https://evil.example' })).status, 403, 'a page of another site cannot approve');
  assert.equal((await attempt({})).status, 403);
  oauth.state.user = null;
  assert.equal((await attempt()).status, 401, 'signed out');
  assert.equal(Object.keys(docs(oauth, 'oauthCodes')).length, 0);
  oauth.state.user = { uid: 'uid-member-1', email: null, name: null, picture: null };
  const wrong = await oauth.routes.consent.POST(oauth.post('/api/oauth/consent', { request: 'not-an-id', decision: 'approve' }, { origin: SITE }));
  assert.equal(wrong.status, 400);
  assert.equal((await oauth.routes.consent.POST(oauth.post('/api/oauth/consent', { request, decision: 'maybe' }, { origin: SITE }))).status, 400);
  assert.equal((await attempt()).status, 200);
});

test('consent: approving returns the client its code with state and iss; the request can be decided once', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const pkce = newPkce();
  const connected = await oauth.connect(client, pkce);
  assert.equal(connected.decided.status, 200);
  assert.equal(connected.redirect.origin + connected.redirect.pathname, 'https://assistant.example/callback');
  assert.deepEqual([connected.redirect.searchParams.get('state'), connected.redirect.searchParams.get('iss')], ['xyz-state', SITE]);
  assert.match(connected.code, /^[A-Za-z0-9_-]{32,}$/);
  const [stored] = Object.values(docs(oauth, 'oauthCodes'));
  assert.deepEqual([stored.uid, stored.clientId, stored.redirectUri, stored.codeChallenge], ['uid-member-1', client.client_id, client.redirect_uris[0], pkce.challenge]);
  assert.ok(stored.expiresAtMs <= Date.now() + 5 * 60_000, 'a code lives at most five minutes');
  const again = await oauth.routes.consent.POST(oauth.post('/api/oauth/consent', { request: connected.requestId, decision: 'approve' }, { origin: SITE }));
  assert.equal(again.status, 410);
  assert.equal(Object.keys(docs(oauth, 'oauthCodes')).length, 1);
});

test('consent: declining sends access_denied, issues no code and still consumes the request', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const denied = await oauth.connect(client, newPkce(), { approve: false });
  assert.deepEqual([denied.redirect.searchParams.get('error'), denied.redirect.searchParams.get('state'), denied.code], ['access_denied', 'xyz-state', null]);
  assert.equal(Object.keys(docs(oauth, 'oauthCodes')).length, 0);
  assert.equal(Object.keys(docs(oauth, 'oauthRequests')).length, 0);
});

test('consent: an account whose trial or membership has ended cannot connect an app, and no code is issued', async () => {
  const oauth = loadOAuth({ records: { 'uid-member-1': RECORDS.trialEnded() } });
  const { body: client } = await oauth.register();
  const refused = await oauth.connect(client, newPkce());
  assert.equal(refused.decided.status, 403);
  assert.equal(refused.body.code, 'MEMBERSHIP_REQUIRED');
  assert.match(refused.body.error, /הסתיימו/);
  assert.equal(refused.body.membershipUrl, `${SITE}/membership`);
  assert.equal(Object.keys(docs(oauth, 'oauthCodes')).length, 0);
  const declined = await oauth.connect(client, newPkce(), { approve: false });
  assert.equal(declined.decided.status, 200, 'declining never needs a membership');
});

// ---------------------------------------------------------------------------------------------------------------------
// Token endpoint: PKCE, codes, hashing
// ---------------------------------------------------------------------------------------------------------------------

test('token: the code is exchanged once for a one-hour access token bound to /mcp and a refresh token; only hashes are stored', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const pkce = newPkce();
  const { code } = await oauth.connect(client, pkce);
  const { response, body } = await oauth.exchange(client, pkce, code);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual([body.token_type, body.expires_in, body.scope], ['Bearer', 3600, 'read']);
  assert.match(body.access_token, /^[A-Za-z0-9_-]{43}$/);
  assert.match(body.refresh_token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(body.access_token, body.refresh_token);

  const everything = JSON.stringify(['oauthCodes', 'oauthGrants', 'oauthAccessTokens', 'oauthRefreshTokens', 'oauthClients', 'oauthRequests'].map(name => oauth.db.docs(name)));
  for (const secret of [code, body.access_token, body.refresh_token, pkce.verifier]) assert.equal(everything.includes(secret), false, 'no secret is stored in the clear');
  const [access] = Object.entries(docs(oauth, 'oauthAccessTokens'));
  assert.match(access[0], /^[0-9a-f]{64}$/, 'documents are keyed by the SHA-256 of the token');
  assert.equal(access[1].resource, MCP, 'bound to the /mcp resource');
  const lifetime = access[1].expiresAtMs - access[1].createdAtMs;
  assert.equal(lifetime, 3_600_000);
  const [refresh] = Object.values(docs(oauth, 'oauthRefreshTokens'));
  assert.ok(refresh.expiresAtMs - refresh.createdAtMs > 24 * 3_600_000, 'refresh tokens last for days');
});

test('token: PKCE is checked; a wrong, missing or malformed verifier fails with invalid_grant and burns the code', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  for (const verifier of [newPkce().verifier, 'short', undefined, `${'a'.repeat(129)}`]) {
    const pkce = newPkce();
    const { code } = await oauth.connect(client, pkce);
    const wrong = await oauth.exchange(client, pkce, code, { code_verifier: verifier ?? '' });
    assert.equal(wrong.response.status, 400);
    assert.equal(wrong.body.error, verifier === undefined ? 'invalid_request' : 'invalid_grant', String(verifier));
    const retry = await oauth.exchange(client, pkce, code);
    if (verifier === undefined) assert.equal(retry.response.status, 200, 'a request without a verifier is malformed and spends nothing');
    else assert.equal(retry.body.error, 'invalid_grant', 'a failed attempt spends the code, even for the right verifier');
  }
  assert.equal(Object.keys(docs(oauth, 'oauthAccessTokens')).length, 1, 'only the malformed request\'s code was still good');
});

test('token: the code is bound to its client and its redirect URI, and expires after minutes', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register({ redirect_uris: ['https://assistant.example/callback', 'https://assistant.example/other'] });
  const { body: other } = await oauth.register({ client_name: 'Other' });
  const pkce = newPkce();
  const bound = [
    [{ redirect_uri: 'https://assistant.example/other' }, 'a different registered redirect URI'],
    [{ redirect_uri: 'https://assistant.example/callback/' }, 'a redirect URI that is not an exact match'],
    [{ client_id: other.client_id }, 'another client'],
    [{ resource: 'https://other.example/mcp' }, 'another resource'],
  ];
  for (const [extra, why] of bound) {
    const { code } = await oauth.connect(client, pkce);
    const attempt = await oauth.exchange(client, pkce, code, extra);
    assert.ok(attempt.response.status === 400 || attempt.response.status === 401, why);
    assert.ok(['invalid_grant', 'invalid_target'].includes(attempt.body.error), why);
  }
  const { code } = await oauth.connect(client, pkce);
  const [id] = Object.keys(docs(oauth, 'oauthCodes')).slice(-1);
  await oauth.db.collection('oauthCodes').doc(id).update({ expiresAtMs: Date.now() - 1 });
  assert.equal((await oauth.exchange(client, pkce, code)).body.error, 'invalid_grant', 'expired');
});

test('token: replaying a used code is refused and revokes what that code produced', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const pkce = newPkce();
  const { code } = await oauth.connect(client, pkce);
  const first = await oauth.exchange(client, pkce, code);
  assert.equal(first.response.status, 200);
  assert.equal((await oauth.callMcp(first.body.access_token)).status, 200);
  assert.equal((await oauth.exchange(client, pkce, code)).body.error, 'invalid_grant');
  assert.equal((await oauth.callMcp(first.body.access_token)).status, 401, 'the grant is revoked with the replay');
  assert.equal((await oauth.refresh(client, first.body.refresh_token)).body.error, 'invalid_grant');
});

test('token: unsupported grants, a missing grant type and public-client assumptions are plain OAuth errors', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const post = fields => oauth.routes.token.POST(oauth.form(fields));
  assert.equal((await (await post({})).json()).error, 'invalid_request');
  assert.equal((await (await post({ grant_type: 'client_credentials', client_id: client.client_id })).json()).error, 'unsupported_grant_type');
  assert.equal((await (await post({ grant_type: 'password', username: 'a', password: 'b' })).json()).error, 'unsupported_grant_type');
  const unknown = await post({ grant_type: 'authorization_code', code: 'x'.repeat(43), client_id: 'mcp_unknown_unknown_unknown', redirect_uri: client.redirect_uris[0], code_verifier: newPkce().verifier });
  assert.equal(unknown.status, 401);
  assert.equal((await unknown.json()).error, 'invalid_client');
  const json = await oauth.routes.token.POST(oauth.post('/oauth/token', { grant_type: 'authorization_code' }));
  assert.equal(json.status, 400, 'the token endpoint takes a form body');
});

// ---------------------------------------------------------------------------------------------------------------------
// Refresh tokens: rotation
// ---------------------------------------------------------------------------------------------------------------------

test('refresh: every use returns a new access and refresh token and retires the old refresh token', async () => {
  const oauth = loadOAuth();
  const { client, tokens } = await oauth.signIn();
  const next = await oauth.refresh(client, tokens.refresh_token);
  assert.equal(next.response.status, 200);
  assert.deepEqual([next.body.token_type, next.body.expires_in, next.body.scope], ['Bearer', 3600, 'read']);
  assert.notEqual(next.body.access_token, tokens.access_token);
  assert.notEqual(next.body.refresh_token, tokens.refresh_token);
  assert.equal((await oauth.callMcp(next.body.access_token)).status, 200);
  const third = await oauth.refresh(client, next.body.refresh_token);
  assert.equal(third.response.status, 200, 'the chain continues');
  assert.equal(Object.keys(docs(oauth, 'oauthGrants')).length, 1, 'one grant for the whole chain');
});

test('refresh: presenting a retired refresh token ends the grant, including the newest tokens', async () => {
  const oauth = loadOAuth();
  const { client, tokens } = await oauth.signIn();
  const next = await oauth.refresh(client, tokens.refresh_token);
  const replay = await oauth.refresh(client, tokens.refresh_token);
  assert.equal(replay.response.status, 400);
  assert.equal(replay.body.error, 'invalid_grant');
  assert.equal((await oauth.callMcp(next.body.access_token)).status, 401, 'the newest access token is revoked too');
  assert.equal((await oauth.refresh(client, next.body.refresh_token)).body.error, 'invalid_grant', 'and so is the newest refresh token');
  assert.equal((await oauth.routes.grants.GET(oauth.get('/api/oauth/grants')).then(response => response.json())).apps.length, 0);
});

test('refresh: bound to its client, expiring, and refused for a made-up token', async () => {
  const oauth = loadOAuth();
  const { client, tokens } = await oauth.signIn();
  const { body: other } = await oauth.register({ client_name: 'Other' });
  assert.equal((await oauth.refresh(other, tokens.refresh_token)).body.error, 'invalid_grant', 'another client cannot use it');
  assert.equal((await oauth.refresh(client, 'a'.repeat(43))).body.error, 'invalid_grant');
  assert.equal((await oauth.refresh(client, 'bad token!')).body.error, 'invalid_grant');
  assert.equal((await oauth.refresh(client, tokens.refresh_token, { resource: 'https://other.example/mcp' })).body.error, 'invalid_target');
  const [id] = Object.keys(docs(oauth, 'oauthRefreshTokens'));
  await oauth.db.collection('oauthRefreshTokens').doc(id).update({ expiresAtMs: Date.now() - 1 });
  assert.equal((await oauth.refresh(client, tokens.refresh_token)).body.error, 'invalid_grant', 'expired');
});

// ---------------------------------------------------------------------------------------------------------------------
// The kill switch and revocation
// ---------------------------------------------------------------------------------------------------------------------

test('kill switch: a client switched off stops at authorize, token, refresh and /mcp at once, without touching other clients', async () => {
  const oauth = loadOAuth();
  const { client, tokens } = await oauth.signIn();
  const { client: bystander, tokens: bystanderTokens } = await oauth.signIn({ client_name: 'Bystander' });
  assert.equal((await oauth.callMcp(tokens.access_token)).status, 200);

  await oauth.db.collection('oauthClients').doc(client.client_id).update({ disabled: true });
  const response = await oauth.callMcp(tokens.access_token);
  assert.equal(response.status, 401, 'the access token of a disabled client is refused');
  assert.match(challengeHeader(response), /error="invalid_token"/);
  const refreshed = await oauth.refresh(client, tokens.refresh_token);
  assert.equal(refreshed.response.status, 401);
  assert.equal(refreshed.body.error, 'invalid_client');
  const blocked = await oauth.routes.authorize.GET(oauth.get(oauth.authorizeUrl(client, newPkce())));
  assert.equal(blocked.status, 400);
  assert.equal((await blocked.json()).error, 'invalid_client');
  assert.equal((await oauth.exchange(client, newPkce(), 'c'.repeat(43))).body.error, 'invalid_client');

  assert.equal((await oauth.callMcp(bystanderTokens.access_token)).status, 200, 'other clients are unaffected');
  assert.equal((await oauth.refresh(bystander, bystanderTokens.refresh_token)).response.status, 200);

  await oauth.db.collection('oauthClients').doc(client.client_id).update({ disabled: false });
  assert.equal((await oauth.callMcp(tokens.access_token)).status, 200, 'switching it back on restores the same tokens');
});

test('a pending request of a client that is switched off before consent cannot be approved', async () => {
  const oauth = loadOAuth();
  const { body: client } = await oauth.register();
  const authorized = await oauth.routes.authorize.GET(oauth.get(oauth.authorizeUrl(client, newPkce())));
  const request = new URL(authorized.headers.get('location')).searchParams.get('request');
  await oauth.db.collection('oauthClients').doc(client.client_id).update({ disabled: true });
  const decided = await oauth.routes.consent.POST(oauth.post('/api/oauth/consent', { request, decision: 'approve' }, { origin: SITE }));
  assert.equal(decided.status, 410);
  assert.equal(Object.keys(docs(oauth, 'oauthCodes')).length, 0);
});

test('connected apps: the list shows the user\'s own grants, and revoking one stops its tokens at once and only its tokens', async () => {
  const oauth = loadOAuth();
  const first = await oauth.signIn({ client_name: 'First Assistant' });
  const second = await oauth.signIn({ client_name: 'Second Assistant' });
  oauth.state.user = { uid: 'uid-someone-else', email: null, name: null, picture: null };
  oauth.state.records['uid-someone-else'] = RECORDS.paid();
  await oauth.signIn({ client_name: 'Someone Else App' });
  oauth.state.user = { uid: 'uid-member-1', email: null, name: null, picture: null };

  const listed = await (await oauth.routes.grants.GET(oauth.get('/api/oauth/grants'))).json();
  assert.deepEqual(listed.apps.map(app => app.name).sort(), ['First Assistant', 'Second Assistant']);
  assert.deepEqual(Object.keys(listed.apps[0]).sort(), ['connectedAt', 'id', 'lastUsedAt', 'name'], 'no uid, no client id, no token');
  const target = listed.apps.find(app => app.name === 'First Assistant');

  const revoke = id => oauth.routes.grant.DELETE(new Request(`${SITE}/api/oauth/grants/${id}`, { method: 'DELETE', headers: { origin: SITE, 'x-forwarded-for': '198.51.100.7' } }));
  assert.equal((await revoke(target.id)).status, 200);
  assert.equal((await oauth.callMcp(first.tokens.access_token)).status, 401, 'the access token stops immediately');
  assert.equal((await oauth.refresh(first.client, first.tokens.refresh_token)).body.error, 'invalid_grant', 'and the refresh token with it');
  assert.equal((await oauth.callMcp(second.tokens.access_token)).status, 200, 'the other app keeps working');
  assert.deepEqual((await (await oauth.routes.grants.GET(oauth.get('/api/oauth/grants'))).json()).apps.map(app => app.name), ['Second Assistant']);
  assert.equal((await revoke(target.id)).status, 200, 'revoking twice is harmless');

  oauth.state.user = { uid: 'uid-someone-else', email: null, name: null, picture: null };
  assert.equal((await revoke(listed.apps.find(app => app.name === 'Second Assistant').id)).status, 404, 'a user cannot revoke another user\'s grant');
  assert.equal((await revoke('not-an-id')).status, 404);
  oauth.state.user = null;
  assert.equal((await revoke(target.id)).status, 401);
  assert.equal((await oauth.routes.grants.GET(oauth.get('/api/oauth/grants'))).status, 401);
  assert.equal((await oauth.callMcp(second.tokens.access_token)).status, 200);
});

// ---------------------------------------------------------------------------------------------------------------------
// /mcp: authentication and membership on every request
// ---------------------------------------------------------------------------------------------------------------------

test('/mcp without a token: 401 with the WWW-Authenticate challenge that points at the resource metadata, and a JSON-RPC body', async () => {
  const oauth = loadOAuth();
  const response = await oauth.callMcp(null);
  assert.equal(response.status, 401);
  assert.equal(challengeHeader(response), `Bearer resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp"`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.equal(body.jsonrpc, '2.0');
  assert.equal(body.id, null);
  assert.equal(body.error.code, -32001);
  const metadata = await oauth.routes.resourceMetadata.GET(oauth.get(new URL(challengeHeader(response).match(/resource_metadata="([^"]+)"/)[1]).pathname));
  assert.equal((await metadata.json()).resource, MCP, 'the URL in the challenge serves the metadata');
  assert.equal(oauth.db.writes.length, 0);
});

test('/mcp with a bad token: 401 invalid_token for a malformed, unknown, expired, wrong-audience or revoked token', async () => {
  const oauth = loadOAuth();
  const { tokens } = await oauth.signIn();
  assert.equal((await oauth.callMcp(tokens.access_token)).status, 200);
  const [accessId] = Object.keys(docs(oauth, 'oauthAccessTokens'));
  const access = oauth.db.collection('oauthAccessTokens').doc(accessId);
  const bad = [
    ['Basic dXNlcjpwYXNz', 'another scheme'], ['Bearer', 'no token'], ['Bearer not a token', 'malformed'], [`Bearer ${'a'.repeat(43)}`, 'unknown'], [`Bearer ${tokens.refresh_token}`, 'a refresh token is not an access token'],
  ];
  for (const [header, why] of bad) {
    const response = await oauth.mcp.route.POST(new Request(MCP, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: header, 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }));
    assert.equal(response.status, 401, why);
    assert.match(challengeHeader(response), /^Bearer resource_metadata="[^"]+"/, why);
  }
  await access.update({ expiresAtMs: Date.now() - 1 });
  const expired = await oauth.callMcp(tokens.access_token);
  assert.equal(expired.status, 401, 'expired after the hour');
  assert.match(challengeHeader(expired), /error="invalid_token"/);
  await access.update({ expiresAtMs: Date.now() + 60_000, resource: 'https://other.example/mcp' });
  assert.equal((await oauth.callMcp(tokens.access_token)).status, 401, 'a token for another audience is not accepted');
  await access.update({ resource: MCP });
  assert.equal((await oauth.callMcp(tokens.access_token)).status, 200);
});

test('/mcp: a token is no use to anyone who did not get it from this server, and the Origin rule still applies', async () => {
  const oauth = loadOAuth();
  const { tokens } = await oauth.signIn();
  const foreign = await oauth.callMcp(tokens.access_token, 'tools/list', undefined, { origin: 'https://evil.example' });
  assert.equal(foreign.status, 403, 'a browser page of another site is refused before the token is read');
  assert.equal((await oauth.callMcp(tokens.access_token, 'tools/list', undefined, { origin: SITE })).status, 200);
});

test('/mcp with an expired trial or membership: 403 that says so and links to the membership page', async () => {
  for (const [record, label] of [['trialEnded', 'trial ended'], ['paidEnded', 'paid period ended'], ['preview', 'trial never started']]) {
    const oauth = loadOAuth({ records: { 'uid-member-1': RECORDS.trial() } });
    const { tokens } = await oauth.signIn();
    oauth.state.records['uid-member-1'] = RECORDS[record]();
    const response = await oauth.callMcp(tokens.access_token);
    assert.equal(response.status, 403, label);
    assert.equal(response.headers.get('www-authenticate'), null, 'the token is fine; asking for another one would not help');
    const body = await response.json();
    assert.equal(body.jsonrpc, '2.0');
    assert.equal(body.id, null);
    assert.match(body.error.message, /trial or membership has ended/);
    assert.deepEqual(body.error.data, { code: 'MEMBERSHIP_REQUIRED', membership_url: `${SITE}/membership` });
  }
});

test('/mcp is allowed for a running trial, a paid membership and a legacy account, with the site\'s own rule', async () => {
  for (const record of ['trial', 'paid', 'legacy']) {
    const oauth = loadOAuth({ records: { 'uid-member-1': RECORDS[record]() } });
    const { tokens } = await oauth.signIn();
    const response = await oauth.callMcp(tokens.access_token);
    assert.equal(response.status, 200, record);
    assert.ok((await response.json()).result.tools.length >= 8, record);
  }
});

test('the membership is read on every request: an ended trial stops the same token at once, and a renewal brings it back', async () => {
  const oauth = loadOAuth();
  const { tokens } = await oauth.signIn();
  oauth.state.membershipReads.length = 0;
  assert.equal((await oauth.callMcp(tokens.access_token)).status, 200);
  oauth.state.records['uid-member-1'] = RECORDS.trialEnded();
  assert.equal((await oauth.callMcp(tokens.access_token)).status, 403);
  assert.equal((await oauth.callMcp(tokens.access_token, 'tools/call', { name: 'list_categories', arguments: {} })).status, 403, 'tool calls too');
  oauth.state.records['uid-member-1'] = RECORDS.paid();
  assert.equal((await oauth.callMcp(tokens.access_token)).status, 200, 'the same grant works again after renewing');
  assert.equal(oauth.state.membershipReads.length, 4, 'one membership read per request');
  assert.deepEqual([...new Set(oauth.state.membershipReads)], ['uid-member-1']);
});

test('a membership that cannot be read is a 503, never a pass: the request is not served', async () => {
  const oauth = loadOAuth();
  const { tokens } = await oauth.signIn();
  const original = oauth.state.records;
  oauth.state.records = new Proxy(original, { get() { throw new Error('firestore password=hunter2 down'); } });
  const response = await oauth.callMcp(tokens.access_token);
  assert.equal(response.status, 503);
  assert.equal(JSON.stringify(await response.json()).includes('hunter2'), false);
});

test('a served request reaches the tools as the signed-in user: tools answer, and the logs name a salted hash and the client, never the uid or email', async () => {
  const oauth = loadOAuth({ env: { MCP_LOG_SALT: 'test-salt' } });
  const { client, tokens } = await oauth.signIn();
  const { value: response, lines } = await captureLogs(() => oauth.callMcp(tokens.access_token, 'tools/call', { name: 'list_categories', arguments: {} }));
  assert.equal(response.status, 200);
  const request = lines.find(line => line.event === 'mcp_request');
  const call = lines.find(line => line.event === 'mcp_tool_call');
  for (const line of [request, call]) {
    assert.equal(line.client_id, client.client_id);
    assert.match(line.uid_hash, /^[0-9a-f]{16}$/);
  }
  assert.equal(request.uid_hash, call.uid_hash);
  const text = JSON.stringify(lines);
  for (const secret of ['uid-member-1', 'member@example.com', tokens.access_token, tokens.refresh_token]) assert.equal(text.includes(secret), false, secret);
  const salted = loadModule('src/lib/oauth/crypto.ts', { env: { MCP_LOG_SALT: 'test-salt' }, stubs: oauthStubs({}, () => ({})) }).loggedUserId('uid-member-1');
  assert.equal(request.uid_hash, salted);
});

test('refusals are logged too: a 401 names no user, a 403 names the hash and client of the account that was refused', async () => {
  const oauth = loadOAuth();
  const { client, tokens } = await oauth.signIn();
  const { lines: anonymous } = await captureLogs(() => oauth.callMcp(null));
  assert.deepEqual([anonymous[0].event, anonymous[0].status, anonymous[0].severity, anonymous[0].uid_hash, anonymous[0].client_id], ['mcp_request', 401, 'WARNING', undefined, undefined]);
  oauth.state.records['uid-member-1'] = RECORDS.trialEnded();
  const { lines: refused } = await captureLogs(() => oauth.callMcp(tokens.access_token));
  assert.deepEqual([refused[0].event, refused[0].status, refused[0].method, refused[0].client_id], ['mcp_request', 403, 'tools/list', client.client_id]);
  assert.match(refused[0].uid_hash, /^[0-9a-f]{16}$/);
  assert.equal(JSON.stringify(refused).includes('uid-member-1'), false);
});

test('the OAuth endpoints and /mcp run under their registry operations: public routes with limits, the user routes with the site session', async () => {
  const oauth = loadOAuth();
  await oauth.signIn();
  const kinds = new Set(oauth.limits.map(([kind, , action]) => `${kind}:${action}`));
  assert.ok(kinds.has('address:oauth.register'));
  assert.ok(kinds.has('address:oauth.authorize'));
  assert.ok(kinds.has('account:mcp.consent'), 'consent is limited per account');
  const registry = loadModule('src/lib/security/operations.ts', { stubs: { '@/lib/headhunters/messages': { HEADHUNTER_API_ERRORS: { SIGN_IN: 's', FORBIDDEN: 'f' } } } }).operations;
  assert.deepEqual(['oauth.metadata.resource', 'oauth.metadata.server', 'oauth.register', 'oauth.authorize', 'oauth.token', 'mcp.transport'].map(id => registry[id].auth.kind), Array(6).fill('public'));
  assert.deepEqual(['oauth.consent', 'oauth.grants.list', 'oauth.grants.revoke'].map(id => registry[id].auth.kind), Array(3).fill('user'));
  assert.equal(registry['oauth.consent'].account, 'active');
  assert.match(registry['mcp.transport'].auth.reason, /OAuth bearer access token/);
});

// The public MCP endpoint (src/app/mcp/route.ts) loaded through the vm harness with its data readers, the runtime switch and
// the Firestore-backed pieces stubbed. The MCP SDK, zod and the real policy adapters, read model, tools, resources and
// prompts run for real, so a request goes through the same code path as in production.
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { loadModule } from './load-ts.mjs';
import { createFakeFirestore } from './fake-firestore.mjs';
import { loadPolicy } from './policy.mjs';

const nodeRequire = createRequire(import.meta.url);
export const SITE = 'https://freelance-place.com';
export const MCP_URL = `${SITE}/mcp`;
export const CLIENT_ADDRESS = '203.0.113.9';

const HOUR = 3_600_000;
/** A project as the public readers return it (the `Project` model of src/lib/data.ts). */
export function project(slug, extra = {}) {
  return {
    slug, title: `פרויקט ${slug}`, category: 'פיתוח אתרים', description: `תיאור מלא של ${slug}`, budget: '₪5,000', deadline: 'עד סוף החודש',
    employmentType: 'freelance', posted: 'לפני שעה', client: 'לקוח פרטי', clientHistory: '3 פרויקטים', skills: ['React'], status: 'open',
    createdAt: Date.now() - HOUR, updatedAt: Date.now(), fit: 'f', activity: 'a', proposals: 7, ...extra,
  };
}
export const hoursAgo = hours => Date.now() - hours * HOUR;

/** The signed-in caller the endpoint sees when a test does not exercise the OAuth check itself. */
export const TEST_USER = { uid: 'uid-test-1', clientId: 'mcp_test_client_000001' };

/** The SDK modules the OAuth code uses, and the Node primitives it needs, for a harness that loads src/lib/oauth for real. */
export function oauthStubs(db, membership) {
  const sdk = path => nodeRequire(`@modelcontextprotocol/sdk/${path}`);
  return {
    'node:crypto': nodeRequire('node:crypto'),
    '@modelcontextprotocol/sdk/shared/auth.js': sdk('shared/auth.js'),
    '@modelcontextprotocol/sdk/server/auth/errors.js': sdk('server/auth/errors.js'),
    'firebase-admin/firestore': { Timestamp: { fromMillis: ms => ({ seconds: Math.floor(ms / 1000), nanoseconds: 0 }) } },
    '@/lib/db/firestore': { firestore: () => db },
    '@/lib/membership/access': { getMembershipAccess: async uid => membership(uid) },
  };
}

// `oauth` (optional) runs the real OAuth check of /mcp over the given fake Firestore and membership reader; without it every
// request is made by TEST_USER, so the tests of the tools, resources and prompts do not repeat the sign-in.
export function loadMcp({ projects = [], details = null, agencies = [], external = { enabled: false, items: [], sources: [] }, enabled = true, env = {}, oauth = null } = {}) {
  const state = { projects, details, agencies, external, enabled, cached: [], agencyReads: 0, externalReads: 0 };
  const burst = loadModule('src/lib/security/burst-limit.ts');
  const sdk = path => nodeRequire(`@modelcontextprotocol/sdk/${path}`);
  const siteEnv = { NEXT_PUBLIC_SITE_URL: SITE, ...env };
  const stubs = {
    'node:crypto': nodeRequire('node:crypto'),
    '@/lib/oauth/mcp-auth': oauth ? loadModule('src/lib/oauth/mcp-auth.ts', { env: siteEnv, stubs: { ...oauthStubs(oauth.db, oauth.membership), '@/lib/security/operations': loadModule('src/lib/security/operations.ts', { env: siteEnv, stubs: { '@/lib/headhunters/messages': { HEADHUNTER_API_ERRORS: { SIGN_IN: 's', FORBIDDEN: 'f' } } } }) } }) : { authenticateMcp: async () => ({ ok: true, user: TEST_USER }) },
    'zod': nodeRequire('zod'),
    '@modelcontextprotocol/sdk/server/mcp.js': sdk('server/mcp.js'),
    '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js': sdk('server/webStandardStreamableHttp.js'),
    '@modelcontextprotocol/sdk/types.js': sdk('types.js'),
    'next/cache': { unstable_cache: (fn, keys, options) => { state.cached.push({ keys, options }); return fn; } },
    '@/lib/db/projects': {
      listOpenProjects: async () => { if (state.readError) throw new Error('firestore password=hunter2 at /srv/db.ts:9'); return state.projects; },
      getDiscoverableProject: async slug => (state.details ?? state.projects).find(item => item.slug === slug) ?? null,
    },
    '@/lib/db/external-projects': { listExternalProjectsForMcp: async () => { state.externalReads += 1; return state.external; } },
    '@/lib/seo/headhunters': { indexableHeadhunterPages: async () => { state.agencyReads += 1; return state.agencies; } },
    '@/lib/security/runtime-switch': { featureEnabled: async feature => feature === 'mcp' && state.enabled },
    '@/lib/security/burst-limit': burst,
    '@/lib/security/rate-limit': { enforceActionLimit: async () => null, enforceAnonymousLimit: async () => null, enforceGlobalBudget: async () => null },
  };
  const policy = loadPolicy({ '@/lib/auth/session': { getCurrentUser: async () => null, isSameOrigin: () => true }, '@/lib/security/burst-limit': burst }, siteEnv);
  const route = loadModule('src/app/mcp/route.ts', { env: siteEnv, stubs: { ...stubs, '@/lib/security/policy': policy } });
  return { route, state, burst };
}

/** A POST to the endpoint with the headers a streamable-HTTP client sends. `body` may be an object, an array or raw text. */
export function post(body, { headers = {}, origin, address = CLIENT_ADDRESS } = {}) {
  return new Request(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-forwarded-for': `${address}, 130.211.0.1`,
      ...(origin === undefined ? {} : { origin }), ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
export const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });

/** Sends one JSON-RPC request and returns the response with its parsed body. */
export async function send(mcp, method, params, options) {
  const response = await mcp.route.POST(post(rpc(method, params), options));
  const text = await response.text();
  return { response, text, json: text ? JSON.parse(text) : null };
}
export async function result(mcp, method, params, options) {
  const { response, json } = await send(mcp, method, params, options);
  if (response.status !== 200 || json?.error) throw new Error(`${method}: ${response.status} ${JSON.stringify(json)}`);
  return json.result;
}
/** tools/call returning the MCP tool result; `data` is the structured content. */
export async function callTool(mcp, name, args = {}) {
  const tool = await result(mcp, 'tools/call', { name, arguments: args });
  return { ...tool, data: tool.structuredContent };
}

/** Captures the structured log lines of a block of code. */
export async function captureLogs(work) {
  const lines = [];
  const original = { info: console.info, warn: console.warn, error: console.error };
  for (const level of ['info', 'warn', 'error']) console[level] = line => lines.push({ level, ...JSON.parse(line) });
  try { return { value: await work(), lines }; } finally { Object.assign(console, original); }
}

/** Every key of a JSON value, at any depth. */
export const keysDeep = value => (value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysDeep(inner)]) : []);

/**
 * Calls every tool (with and without filters), every resource and every prompt, and returns what came back, so a test can
 * look for something that must never appear anywhere. `slugs` are extra project slugs to ask get_project about.
 */
export async function exerciseEverything(mcp, { slugs = [], queries = [] } = {}) {
  const outputs = [];
  const keep = (label, value) => outputs.push({ label, value });
  keep('initialize', await result(mcp, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } }));
  keep('tools/list', await result(mcp, 'tools/list'));
  const search = [{}, { limit: 20 }, { limit: 20, offset: 1 }, { skills: ['React', 'Figma', 'After Effects'] }, { category: 'design' }, { employment: 'employee' }, { posted_within: 'month' }, { min_budget_ils: 1 }, ...queries.map(query => ({ query }))];
  for (const args of search) keep(`search_projects ${JSON.stringify(args)}`, await callTool(mcp, 'search_projects', args));
  const listed = (await callTool(mcp, 'search_projects', { limit: 20 })).data?.projects ?? [];
  for (const slug of [...listed.map(item => item.slug), ...slugs]) keep(`get_project ${slug}`, await callTool(mcp, 'get_project', { slug }));
  for (const [name, args] of [['list_categories', {}], ['list_skills', {}], ['list_skills', { category: 'design' }], ['list_guides', {}], ['get_platform_facts', {}], ['list_agencies', {}], ['search_external_projects', {}]]) keep(name, await callTool(mcp, name, args));
  const guides = (await callTool(mcp, 'list_guides')).data.guides;
  for (const guide of guides) keep(`get_guide ${guide.slug}`, await callTool(mcp, 'get_guide', { slug: guide.slug }));
  const resources = (await result(mcp, 'resources/list')).resources;
  keep('resources/list', resources);
  keep('resources/templates/list', await result(mcp, 'resources/templates/list'));
  for (const resource of resources) keep(`resources/read ${resource.uri}`, await result(mcp, 'resources/read', { uri: resource.uri }));
  keep('prompts/list', await result(mcp, 'prompts/list'));
  keep('prompts/get find_work', await result(mcp, 'prompts/get', { name: 'find_work_for_my_skills', arguments: { skills: 'React, Figma', category: 'design' } }));
  keep('prompts/get draft_brief', await result(mcp, 'prompts/get', { name: 'draft_project_brief', arguments: { need: 'אתר תדמית לעסק קטן' } }));
  return outputs;
}

// ---------------------------------------------------------------------------------------------------------------------
// The OAuth authorization server of /mcp (src/app/oauth, src/app/.well-known, src/app/api/oauth) over an in-memory Firestore.
// The adapter, the OAuth code, the SDK's schemas and errors and the site's own membership rule (`accessFromRecord`) are real;
// only the session, the runtime switch and the Firestore client are stubs.
// ---------------------------------------------------------------------------------------------------------------------

const ROUTES = {
  register: 'src/app/oauth/register/route.ts',
  authorize: 'src/app/oauth/authorize/route.ts',
  token: 'src/app/oauth/token/route.ts',
  consent: 'src/app/api/oauth/consent/route.ts',
  grants: 'src/app/api/oauth/grants/route.ts',
  grant: 'src/app/api/oauth/grants/[id]/route.ts',
  resourceMetadata: 'src/app/.well-known/oauth-protected-resource/[[...path]]/route.ts',
  serverMetadata: 'src/app/.well-known/oauth-authorization-server/route.ts',
};

export const DAY = 24 * 3_600_000;
/** Membership records as the site stores them (milliseconds), by the state a test wants. */
export const RECORDS = {
  trial: () => ({ state: 'trial', trialStartedAt: Date.now() - 5 * DAY, trialEndsAt: Date.now() + 55 * DAY }),
  trialEnded: () => ({ state: 'trial', trialStartedAt: Date.now() - 70 * DAY, trialEndsAt: Date.now() - 10 * DAY }),
  paid: () => ({ state: 'trial', trialStartedAt: Date.now() - 90 * DAY, trialEndsAt: Date.now() - 30 * DAY, paidUntil: Date.now() + 20 * DAY }),
  paidEnded: () => ({ state: 'trial', trialStartedAt: Date.now() - 90 * DAY, trialEndsAt: Date.now() - 30 * DAY, paidUntil: Date.now() - DAY }),
  legacy: () => ({ state: 'legacy' }),
  preview: () => ({ state: 'preview' }),
};

export const b64url = bytes => Buffer.from(bytes).toString('base64url');
export const newPkce = () => { const verifier = b64url(randomBytes(32)); return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) }; };

export function loadOAuth({ enabled = true, records = {}, user = { uid: 'uid-member-1', email: 'member@example.com', name: 'Member', picture: null }, env = {} } = {}) {
  const db = createFakeFirestore();
  const state = { enabled, user, records: { 'uid-member-1': RECORDS.trial(), ...records }, membershipReads: [] };
  const siteEnv = { NEXT_PUBLIC_SITE_URL: SITE, ...env };
  const state_ = loadModule('src/lib/membership/state.ts');
  // The site's own rule over the stored record; a missing record is a user that never started (the real reader creates one).
  const membership = uid => { state.membershipReads.push(uid); return state_.accessFromRecord(state.records[uid] ?? { state: 'preview' }); };
  const burst = loadModule('src/lib/security/burst-limit.ts');
  const registry = loadModule('src/lib/security/operations.ts', { env: siteEnv, stubs: { '@/lib/headhunters/messages': { HEADHUNTER_API_ERRORS: { SIGN_IN: 's', FORBIDDEN: 'f' } } } });
  const limits = [];
  const policy = loadPolicy({
    '@/lib/auth/session': { getCurrentUser: async () => state.user, isSameOrigin: request => request.headers.get('origin') === SITE },
    '@/lib/security/burst-limit': burst,
    '@/lib/security/rate-limit': { enforceActionLimit: async (uid, action) => { limits.push(['account', uid, action]); return null; }, enforceAnonymousLimit: async (ip, action) => { limits.push(['address', ip, action]); return null; }, enforceGlobalBudget: async () => null },
  }, siteEnv);
  const json = (body, init) => Response.json(body, init);
  const stubs = {
    ...oauthStubs(db, membership),
    '@/lib/security/operations': registry,
    '@/lib/security/policy': policy,
    '@/lib/security/runtime-switch': { featureEnabled: async feature => feature === 'mcp' && state.enabled },
    'next/server': { NextResponse: { json, redirect: (url, init) => new Response(null, { status: (typeof init === 'number' ? init : init?.status) ?? 307, headers: { Location: String(url), ...(typeof init === 'object' ? init.headers : {}) } }) } },
  };
  const routes = Object.fromEntries(Object.entries(ROUTES).map(([name, file]) => [name, loadModule(file, { env: siteEnv, stubs })]));
  const mcp = loadMcp({ oauth: { db, membership }, env });
  const origin = { origin: SITE };
  const post = (path, body, headers = {}) => new Request(`${SITE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.7', ...headers }, body: JSON.stringify(body) });
  const form = (fields, headers = {}) => new Request(`${SITE}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '198.51.100.7', ...headers }, body: new URLSearchParams(fields).toString() });
  const get = (path, headers = {}) => new Request(`${SITE}${path}`, { headers: { 'x-forwarded-for': '198.51.100.7', ...headers } });

  const api = {
    db, state, routes, mcp, limits, burst,
    post, form, get,
    async register(metadata = {}) {
      const response = await routes.register.POST(post('/oauth/register', { client_name: 'Test Assistant', redirect_uris: ['https://assistant.example/callback'], token_endpoint_auth_method: 'none', ...metadata }));
      return { response, body: await response.json() };
    },
    authorizeUrl(client, pkce, extra = {}) {
      const params = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: client.redirect_uris[0], code_challenge: pkce.challenge, code_challenge_method: 'S256', state: 'xyz-state', resource: `${SITE}/mcp`, ...extra });
      for (const [key, value] of [...params]) if (value === '') params.delete(key);
      return `/oauth/authorize?${params}`;
    },
    /** Walks authorize and consent; resolves to the code the client would receive, or the refusal. */
    async connect(client, pkce, { approve = true, authorizeExtra = {} } = {}) {
      const authorized = await routes.authorize.GET(get(api.authorizeUrl(client, pkce, authorizeExtra)));
      const location = authorized.headers.get('location') ?? '';
      const requestId = new URL(location, SITE).searchParams.get('request');
      if (authorized.status !== 302 || !requestId) return { authorized };
      const decided = await routes.consent.POST(post('/api/oauth/consent', { request: requestId, decision: approve ? 'approve' : 'deny' }, origin));
      const body = await decided.json();
      const redirect = body.redirectTo ? new URL(body.redirectTo) : null;
      return { authorized, requestId, decided, body, redirect, code: redirect?.searchParams.get('code') ?? null };
    },
    async exchange(client, pkce, code, extra = {}) {
      const response = await routes.token.POST(form({ grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: client.redirect_uris[0], code_verifier: pkce.verifier, ...extra }));
      return { response, body: await response.json() };
    },
    async refresh(client, refreshToken, extra = {}) {
      const response = await routes.token.POST(form({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: client.client_id, ...extra }));
      return { response, body: await response.json() };
    },
    /** Registers, connects as the signed-in user and returns working tokens. */
    async signIn(metadata) {
      const { body: client } = await api.register(metadata);
      const pkce = newPkce();
      const { code } = await api.connect(client, pkce);
      const { body: tokens } = await api.exchange(client, pkce, code);
      return { client, pkce, tokens };
    },
    /** A tools/list call to /mcp with the given bearer token (none when null). */
    callMcp(token, method = 'tools/list', params, headers = {}) {
      return mcp.route.POST(post_('/mcp', { jsonrpc: '2.0', id: 1, method, ...(params === undefined ? {} : { params }) }, { accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }));
    },
  };
  return api;
}
const post_ = (path, body, headers) => new Request(`${SITE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers }, body: JSON.stringify(body) });

import 'server-only';
import { randomBytes } from 'node:crypto';
import { buildGitHubSourceText, fetchGitHubDeveloperProfile, gitHubSkills } from '@/lib/integrations/github-profile';

// Direct OAuth for the GitHub and LinkedIn profile imports. The server exchanges the authorization code once, reads the
// member's own public profile fields with the short-lived access token, stores only those fields, and discards the token.

/** A failure of the connect flow with the stage it happened in and the provider's HTTP status, so a log line says what broke. */
export type IntegrationStage = 'config' | 'token_exchange' | 'token_response' | 'profile_fetch' | 'profile_response';
export class IntegrationError extends Error {
  constructor(message: string, readonly stage: IntegrationStage, readonly providerStatus?: number, readonly providerError?: string) {
    super(message);
    this.name = 'IntegrationError';
  }
}

export type SocialProvider = 'github' | 'linkedin';
export const SOCIAL_PROVIDERS: readonly SocialProvider[] = ['github', 'linkedin'];
export const SOCIAL_STATE_TTL_SECONDS = 10 * 60;

export type SocialImport = {
  provider: SocialProvider;
  sourceText: string;
  profile: { name: string; headline: string; bio: string; skills: string[]; portfolio: string; experience: string; education: string };
  url: string;
};

type ProviderSpec = {
  label: string;
  envPrefix: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
};

const SPECS: Record<SocialProvider, ProviderSpec> = {
  // Minimum scopes: GitHub `read:user` (public profile fields); LinkedIn OpenID Connect `openid profile`.
  github: { label: 'GitHub', envPrefix: 'GITHUB', authorizeUrl: 'https://github.com/login/oauth/authorize', tokenUrl: 'https://github.com/login/oauth/access_token', scope: 'read:user' },
  linkedin: { label: 'LinkedIn', envPrefix: 'LINKEDIN', authorizeUrl: 'https://www.linkedin.com/oauth/v2/authorization', tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken', scope: 'openid profile' },
};

export function isSocialProvider(value: unknown): value is SocialProvider {
  return value === 'github' || value === 'linkedin';
}

export const socialStateCookie = (provider: SocialProvider) => `${provider}_oauth_state`;
export const socialCallbackPath = (provider: SocialProvider) => `/api/integrations/${provider}/callback`;

export type SocialConfig = { clientId: string; clientSecret: string; redirectUri: string };

export function socialConfig(provider: SocialProvider): SocialConfig | null {
  const { envPrefix } = SPECS[provider];
  const clientId = process.env[`${envPrefix}_CLIENT_ID`]?.trim();
  const clientSecret = process.env[`${envPrefix}_CLIENT_SECRET`]?.trim();
  const redirectUri = process.env[`${envPrefix}_REDIRECT_URI`]?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  try {
    const url = new URL(redirectUri);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if ((!localHttp && url.protocol !== 'https:') || url.pathname !== socialCallbackPath(provider) || url.search || url.hash || url.username || url.password) return null;
  } catch {
    return null;
  }
  return { clientId, clientSecret, redirectUri };
}

type OAuthState = { state: string; uid: string; expiresAt: number };

export function createSocialOAuthState(uid: string) {
  const state = randomBytes(32).toString('base64url');
  const payload: OAuthState = { state, uid, expiresAt: Date.now() + SOCIAL_STATE_TTL_SECONDS * 1000 };
  return { state, cookieValue: Buffer.from(JSON.stringify(payload)).toString('base64url') };
}

export function validateSocialOAuthState(cookieValue: string | undefined, state: string | null, uid: string): boolean {
  if (!cookieValue || !state || state.length > 200) return false;
  try {
    const payload = JSON.parse(Buffer.from(cookieValue, 'base64url').toString('utf8')) as Partial<OAuthState>;
    return payload.state === state && payload.uid === uid && typeof payload.expiresAt === 'number' && payload.expiresAt > Date.now();
  } catch {
    return false;
  }
}

export function socialAuthorizeUrl(provider: SocialProvider, config: SocialConfig, state: string) {
  const spec = SPECS[provider];
  const url = new URL(spec.authorizeUrl);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('scope', spec.scope);
  url.searchParams.set('state', state);
  if (provider === 'linkedin') url.searchParams.set('response_type', 'code');
  return url;
}

export async function exchangeSocialCode(provider: SocialProvider, code: string): Promise<string> {
  const config = socialConfig(provider);
  if (!config || !code || code.length > 2048) throw new IntegrationError(`${SPECS[provider].label} OAuth is not configured`, 'config');
  const body = new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, code, redirect_uri: config.redirectUri });
  if (provider === 'linkedin') body.set('grant_type', 'authorization_code');
  const response = await fetch(SPECS[provider].tokenUrl, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  }).catch((error: unknown) => { throw new IntegrationError(`${SPECS[provider].label} token request did not complete (${error instanceof Error ? error.name : 'error'})`, 'token_exchange'); });
  if (!response.ok) throw new IntegrationError(`${SPECS[provider].label} token exchange failed (${response.status})`, 'token_exchange', response.status);
  // GitHub answers 200 with an `error` field for a bad or reused code.
  const result = await response.json().catch(() => null) as { access_token?: unknown; error?: unknown } | null;
  if (typeof result?.access_token !== 'string' || !result.access_token || result.access_token.length > 4096) {
    const providerError = typeof result?.error === 'string' ? result.error.slice(0, 80) : undefined;
    throw new IntegrationError(`${SPECS[provider].label} returned no access token${providerError ? ` (${providerError})` : ''}`, 'token_response', response.status, providerError);
  }
  return result.access_token;
}

export function safeText(value: unknown, max = 4000): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').trim().slice(0, max) : '';
}

function httpsUrl(value: unknown, hosts: string[]): string {
  if (typeof value !== 'string' || value.length > 2000) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && hosts.includes(url.hostname) ? `${url.origin}${url.pathname}`.slice(0, 600) : '';
  } catch {
    return '';
  }
}

async function providerGet(url: string, accessToken: string, headers: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'User-Agent': 'freelance-place', ...headers },
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  }).catch((error: unknown) => { throw new IntegrationError(`Profile request did not complete (${error instanceof Error ? error.name : 'error'})`, 'profile_fetch'); });
  if (!response.ok) throw new IntegrationError(`Profile request failed (${response.status})`, 'profile_fetch', response.status);
  const data = await response.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new IntegrationError('Profile response is invalid', 'profile_response', response.status);
  return data as Record<string, unknown>;
}

export async function fetchSocialImport(provider: SocialProvider, accessToken: string): Promise<SocialImport> {
  if (provider === 'github') {
    const user = await providerGet('https://api.github.com/user', accessToken, { Accept: 'application/vnd.github+json' });
    const login = safeText(user.login, 80);
    const fallbackUrl = /^[A-Za-z0-9-]+$/.test(login) ? `https://github.com/${login}` : '';
    const url = httpsUrl(user.html_url, ['github.com']) || fallbackUrl;
    // The developer profile reads public repositories, languages, READMEs and activity with this same short-lived token.
    const developer = await fetchGitHubDeveloperProfile(accessToken, user);
    const sourceText = buildGitHubSourceText(developer, url);
    return { provider, sourceText, profile: { name: developer.name, headline: '', bio: developer.bio, skills: gitHubSkills(developer), portfolio: '', experience: '', education: '' }, url };
  }
  // LinkedIn's open OpenID Connect `userinfo` returns only identity fields (name, picture, locale); headline, positions
  // and skills need partner-only APIs. Career data comes from the member's own data export upload instead
  // (src/lib/imports/linkedin/export.ts).
  const info = await providerGet('https://api.linkedin.com/v2/userinfo', accessToken);
  const name = [safeText(info.given_name, 100), safeText(info.family_name, 100)].filter(Boolean).join(' ') || safeText(info.name, 200);
  const url = httpsUrl(info.profile, ['linkedin.com', 'www.linkedin.com']);
  const locale = info.locale && typeof info.locale === 'object' ? info.locale as Record<string, unknown> : {};
  const country = /^[A-Z]{2}$/.test(String(locale.country || '')) ? String(locale.country) : '';
  const language = /^[a-z]{2}$/.test(String(locale.language || '')) ? String(locale.language) : '';
  const sourceText = [
    `LinkedIn sign-in: ${name}`,
    url && `Profile URL: ${url}`,
    (country || language) && `Account locale: ${[language, country].filter(Boolean).join('-')}`,
    'LinkedIn\'s open sign-in shares only the name. Positions, education and skills come only from an uploaded LinkedIn data export or profile PDF.',
  ].filter(Boolean).join('\n').slice(0, 4000);
  return { provider, sourceText, profile: { name, headline: '', bio: '', skills: [], portfolio: url, experience: '', education: '' }, url };
}

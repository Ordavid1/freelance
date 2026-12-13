// Source policy as data (plan 6.1, 6.2). A deny-list lookup: hostPolicy says whether a host is ever
// usable; the per-adapter allow-list is a separate check (isHostAllowedForSource applies both).

export type HostPolicy = 'blocked' | 'approval-required' | 'allowed';
export type SourcePolicyEntry = { id: string; hosts: string[]; reason: string };

export const BLOCKED_SOURCES: readonly SourcePolicyEntry[] = [
  { id: 'xplace', hosts: ['xplace.com', 'www.xplace.com'], reason: 'Private-message marketplace: a response we cannot serve, and no feed.' },
  { id: 'scholargigs', hosts: ['scholargigs.com', 'www.scholargigs.com'], reason: 'Private-message marketplace: responses happen behind its login.' },
  { id: 'zehmizeh', hosts: ['zehmizeh.com', 'www.zehmizeh.com'], reason: 'Private-message marketplace: responses happen behind its login.' },
  { id: 'upwork', hosts: ['upwork.com', 'www.upwork.com'], reason: 'Terms ban bots and aggregators; bids are private messages.' },
  { id: 'freelancer', hosts: ['freelancer.com', 'www.freelancer.com'], reason: 'Terms ban scraping; bids are private messages.' },
  { id: 'linkedin', hosts: ['linkedin.com', 'www.linkedin.com', 'lnkd.in'], reason: 'Login wall and an explicit ban on automated collection.' },
  { id: 'facebook', hosts: ['facebook.com', 'www.facebook.com', 'fb.com', 'fb.me', 'fbcdn.net'], reason: 'Login wall and an explicit ban on automated collection.' },
  { id: 'careerjet', hosts: ['careerjet.com', 'careerjet.co.il'], reason: 'Terms forbid aggregation of its listings.' },
  { id: 'indeed', hosts: ['indeed.com', 'www.indeed.com', 'il.indeed.com'], reason: 'Terms and robots.txt forbid aggregation and scraping.' },
  { id: 'glassdoor', hosts: ['glassdoor.com', 'www.glassdoor.com', 'glassdoor.co.il'], reason: 'Login wall and an explicit ban on bots.' },
  { id: 'google-jobs', hosts: ['google.com', 'jobs.google.com'], reason: 'Search-result surface with no licence to reuse its listings.' },
  { id: 'whatsapp', hosts: ['whatsapp.com', 'wa.me', 'chat.whatsapp.com'], reason: 'Private groups: no consent from members, no public source.' },
  { id: 'telegram', hosts: ['telegram.org', 't.me', 'telegram.me'], reason: 'Public web preview and user-account access are out; only a written channel-admin bot pilot could change that.' },
];

export const APPROVAL_REQUIRED_SOURCES: readonly SourcePolicyEntry[] = [
  { id: 'drushim', hosts: ['drushim.co.il', 'www.drushim.co.il'], reason: 'Israeli board with no feed: off until the owner records an approval for this one source.' },
  { id: 'alljobs', hosts: ['alljobs.co.il', 'www.alljobs.co.il'], reason: 'Israeli board with no feed: off until the owner records an approval for this one source.' },
  { id: 'jobmaster', hosts: ['jobmaster.co.il', 'www.jobmaster.co.il'], reason: 'Israeli board with no feed: off until the owner records an approval for this one source.' },
  { id: 'jobnet', hosts: ['jobnet.co.il', 'www.jobnet.co.il'], reason: 'Israeli board with no feed: off until the owner records an approval for this one source.' },
];

/**
 * Canonical lower-case hostname, or null when the input cannot be trusted as a host:
 * empty, malformed, an IP address (v4 in any spelling, or v6), a single-label name, or containing
 * path/space characters. A port, credentials, one trailing dot and (when given a URL) the scheme and
 * path are dropped, so a deny-list lookup cannot be dodged by decoration.
 */
export function normaliseHost(input: string): string | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;
  let url: URL;
  try {
    if (raw.includes('://')) url = new URL(raw);
    else if (/[\/?#\\\s]/.test(raw)) return null;
    else url = new URL(`https://${raw}`);
  } catch {
    return null;
  }
  let host = url.hostname.toLowerCase();
  if (!host || host.startsWith('[')) return null; // IPv6 literal
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (!host || host.includes('..') || host.startsWith('.')) return null;
  const labels = host.split('.');
  if (labels.length < 2) return null; // no internal / single-label names
  if (/^\d+$/.test(labels[labels.length - 1])) return null; // IPv4 in any spelling: a TLD is never numeric
  if (!labels.every((l) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(l))) return null;
  return host;
}

function matches(host: string, entry: string): boolean {
  return host === entry || host.endsWith('.' + entry);
}

/**
 * Deny-list lookup. An unparseable host or an IP address is 'blocked', never 'allowed': we cannot
 * prove it is not a listed source, and we never fetch by IP. Dot-boundary suffix match only, so
 * drushimavodot.co.il, notdrushim.co.il and drushim.co.il.evil.example are not mistaken for drushim.co.il,
 * while any subdomain of a listed host is covered.
 */
export function hostPolicy(host: string): HostPolicy {
  const h = normaliseHost(host);
  if (h === null) return 'blocked';
  if (BLOCKED_SOURCES.some((s) => s.hosts.some((e) => matches(h, e)))) return 'blocked';
  if (APPROVAL_REQUIRED_SOURCES.some((s) => s.hosts.some((e) => matches(h, e)))) return 'approval-required';
  return 'allowed';
}

/**
 * True only for an https URL without credentials or port whose hostname is exactly one of
 * `allowedHosts` AND which the deny-list calls 'allowed'. A blocked host stays refused even if an
 * adapter lists it.
 */
export function isHostAllowedForSource(url: string, allowedHosts: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  if (u.port) return false;
  const host = u.hostname.toLowerCase();
  if (!allowedHosts.some((h) => h.toLowerCase() === host)) return false;
  return hostPolicy(host) === 'allowed';
}

export type ExternalOrigin = 'native' | 'showcase' | 'external';
export type OriginSurface =
  | 'workspaceFeed'
  | 'availableCounters'
  | 'proposalsMessages'
  | 'detailPage'
  | 'discovery' // sitemap, IndexNow, llms, JSON-LD
  | 'mcp'
  | 'notificationDigests'
  | 'headhunterCounters'
  | 'marketMarker'
  | 'applyFlow';

export type OriginRule = { may: boolean; note: string };

/** Plan 6.1 table as data. `may` is false where the cell says no, 404, none or demo only. */
export const ORIGIN_POLICY: Readonly<Record<OriginSurface, Readonly<Record<ExternalOrigin, OriginRule>>>> = {
  workspaceFeed: {
    native: { may: true, note: 'yes' },
    showcase: { may: true, note: 'yes, closed, labelled' },
    external: { may: true, note: 'own section, link-out card' },
  },
  availableCounters: {
    native: { may: true, note: 'open ones' },
    showcase: { may: false, note: 'no' },
    external: { may: false, note: 'no' },
  },
  proposalsMessages: {
    native: { may: true, note: 'yes' },
    showcase: { may: false, note: 'demo only' },
    external: { may: false, note: 'none (no projects document)' },
  },
  detailPage: {
    native: { may: true, note: 'yes' },
    showcase: { may: false, note: '404' },
    external: { may: false, note: 'none (no page exists)' },
  },
  discovery: {
    native: { may: true, note: 'discoverable ones' },
    showcase: { may: false, note: 'no' },
    external: { may: false, note: 'no' },
  },
  mcp: {
    native: { may: true, note: 'yes' },
    showcase: { may: false, note: 'no' },
    external: { may: true, note: 'own tool, marked by origin and market' },
  },
  notificationDigests: {
    native: { may: true, note: 'yes' },
    showcase: { may: false, note: 'no' },
    external: { may: false, note: 'no (MVP)' },
  },
  headhunterCounters: {
    native: { may: true, note: 'yes' },
    showcase: { may: false, note: 'no' },
    external: { may: false, note: 'no' },
  },
  marketMarker: {
    native: { may: false, note: 'not stored; counted as Israeli-market' },
    showcase: { may: false, note: 'no' },
    external: { may: true, note: 'always: israel or abroad' },
  },
  applyFlow: {
    native: { may: true, note: 'proposal in the platform' },
    showcase: { may: false, note: 'demo only' },
    external: { may: true, note: 'link out only; applyMode decides whether a card is published' },
  },
};

export function originMay(origin: ExternalOrigin, surface: OriginSurface): boolean {
  return ORIGIN_POLICY[surface][origin].may;
}

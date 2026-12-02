import 'server-only';
import { fitSections, SOURCE_TEXT_MAX, type SourceSection } from '@/lib/imports/source-text';

// Builds a developer profile from a member's PUBLIC GitHub activity at connect time, with the one-time OAuth token.
// No code is read: only account fields, public repository metadata, language byte counts, README prose (code blocks
// removed), public organisations and the contribution calendar. Private repositories are never requested
// (`/users/{login}/repos` lists public repositories only) and are filtered again wherever the API could mix them in.
// The result is labelled plain text for the profile-generation prompt plus a few structured fields; the token is not kept.

const API = 'https://api.github.com';
/** Per-request deadline; requests run in parallel, so the whole import stays within a few of these. */
const REQUEST_TIMEOUT_MS = 8_000;
const REPOS_PAGE = 100;
const TOP_REPOS = 8;
const README_REPOS = 5;
const README_RAW_MAX = 40_000;
const README_EXCERPT = 900;
const CONTRIBUTED_REPOS = 10;

export type GitHubRepo = {
  name: string; fullName: string; description: string; language: string; topics: string[];
  stars: number; forks: number; fork: boolean; archived: boolean; pushedAt: string; createdAt: string; homepage: string; ownerLogin: string;
};

export type GitHubActivity = {
  totalContributions: number; commits: number; pullRequests: number; reviews: number; issues: number;
  restricted: number; activeDays: number; activeWeeks: number; longestStreak: number; activeDaysLast90: number;
  contributedTo: { repo: string; commits: number; pullRequests: number; reviews: number }[];
  pinned: string[];
};

export type GitHubDeveloperProfile = {
  login: string; name: string; bio: string; company: string; location: string; blog: string;
  hireable: boolean | null; followers: number; publicRepos: number; accountYear: string; twitter: string;
  repos: GitHubRepo[];
  languages: { name: string; share: number }[];
  orgs: string[];
  readmes: { repo: string; excerpt: string }[];
  activity: GitHubActivity | null;
};

export function cleanText(value: unknown, max = 600): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
const safeName = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(value) ? value : '';
const safeFullName = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(value) ? value : '';

function safeHttpsUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 300) return '';
  const raw = /^[a-z][a-z0-9+.-]*:/i.test(value.trim()) ? value.trim() : `https://${value.trim()}`;
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.')) return '';
    return `${url.origin}${url.pathname === '/' ? '' : url.pathname}`.slice(0, 300);
  } catch { return ''; }
}

/**
 * README markdown to prose: drops fenced and indented code, images, badges, HTML tags, link targets and tables,
 * keeping headings and sentences. Bounded input and linear regexes only (no HTML parser: a README is markdown).
 */
export function readmeExcerpt(markdown: string, max = README_EXCERPT): string {
  const text = markdown.slice(0, README_RAW_MAX)
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/~~~[\s\S]*?(~~~|$)/g, ' ')
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/<(script|style|pre|code)\b[^>]{0,500}>[\s\S]*?(<\/\1\s*>|$)/gi, ' ')
    .replace(/<[^>]{0,500}>/g, ' ')
    .replace(/!\[[^\]]{0,500}\]\([^)]{0,2000}\)/g, ' ')
    .replace(/\[!\[[^\]]{0,500}\]\([^)]{0,2000}\)\]\([^)]{0,2000}\)/g, ' ')
    .replace(/\[([^\]]{0,500})\]\([^)]{0,2000}\)/g, '$1')
    .replace(/^\s*\[[^\]]{1,200}\]:\s*\S+.*$/gm, ' ')
    .replace(/^(?: {4}|\t).*$/gm, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/`[^`\n]{0,200}`/g, (code) => code.slice(1, -1))
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/[*_]{1,3}([^*_\n]{1,500})[*_]{1,3}/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ');
  return cleanText(text, max);
}

function parseRepo(item: unknown): GitHubRepo | null {
  if (!item || typeof item !== 'object') return null;
  const repo = item as Record<string, unknown>;
  if (repo.private === true || (typeof repo.visibility === 'string' && repo.visibility !== 'public')) return null;
  const fullName = safeFullName(repo.full_name);
  const name = safeName(repo.name);
  if (!fullName || !name) return null;
  const owner = repo.owner && typeof repo.owner === 'object' ? safeName((repo.owner as Record<string, unknown>).login) : '';
  return {
    name, fullName, ownerLogin: owner,
    description: cleanText(repo.description, 300),
    language: cleanText(repo.language, 40),
    topics: Array.isArray(repo.topics) ? repo.topics.map((topic) => cleanText(topic, 50)).filter(Boolean).slice(0, 10) : [],
    stars: num(repo.stargazers_count), forks: num(repo.forks_count),
    fork: repo.fork === true, archived: repo.archived === true,
    pushedAt: cleanText(repo.pushed_at, 30), createdAt: cleanText(repo.created_at, 30),
    homepage: safeHttpsUrl(repo.homepage),
  };
}

/** Ranks the member's own non-fork repositories: pinned first, then stars, forks and recent activity. */
export function rankRepos(repos: GitHubRepo[], pinned: string[], now = Date.now()): GitHubRepo[] {
  const pinnedIndex = new Map(pinned.map((name, index) => [name.toLowerCase(), index]));
  const score = (repo: GitHubRepo) => {
    const pushed = Date.parse(repo.pushedAt);
    const ageDays = Number.isFinite(pushed) ? (now - pushed) / 86_400_000 : 3650;
    const recency = ageDays < 90 ? 6 : ageDays < 365 ? 3 : 0;
    const documented = (repo.description ? 2 : 0) + (repo.topics.length ? 1 : 0);
    return Math.log2(1 + repo.stars) * 4 + Math.log2(1 + repo.forks) * 2 + recency + documented - (repo.archived ? 2 : 0);
  };
  return repos.filter((repo) => !repo.fork).sort((a, b) => {
    const pa = pinnedIndex.get(a.fullName.toLowerCase()) ?? Infinity;
    const pb = pinnedIndex.get(b.fullName.toLowerCase()) ?? Infinity;
    if (pa !== pb) return pa - pb;
    return score(b) - score(a);
  });
}

/** Language shares: byte counts of the top repositories when available, else primary languages across all own repositories. */
export function languageShares(bytesByRepo: Record<string, number>[], repos: GitHubRepo[]): { name: string; share: number }[] {
  const totals = new Map<string, number>();
  for (const languages of bytesByRepo) for (const [name, bytes] of Object.entries(languages)) totals.set(name, (totals.get(name) || 0) + bytes);
  if (!totals.size) for (const repo of repos) if (!repo.fork && repo.language) totals.set(repo.language, (totals.get(repo.language) || 0) + 1);
  const sum = [...totals.values()].reduce((a, b) => a + b, 0);
  if (!sum) return [];
  return [...totals.entries()].map(([name, value]) => ({ name: cleanText(name, 40), share: Math.round((value / sum) * 1000) / 10 }))
    .filter((item) => item.name && item.share >= 1).sort((a, b) => b.share - a.share).slice(0, 10);
}

type CalendarDay = { contributionCount?: unknown; date?: unknown };

/** Cadence from the contribution calendar: active days and weeks, the longest run of consecutive active days, and the last 90 days. */
export function calendarCadence(weeks: { contributionDays?: CalendarDay[] }[], now = Date.now()) {
  const days = weeks.flatMap((week) => Array.isArray(week?.contributionDays) ? week.contributionDays : [])
    .map((day) => ({ count: num(day?.contributionCount), date: typeof day?.date === 'string' ? Date.parse(day.date) : NaN }))
    .filter((day) => Number.isFinite(day.date)).sort((a, b) => a.date - b.date);
  let longest = 0; let run = 0;
  for (const day of days) { run = day.count > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  const activeWeeks = weeks.filter((week) => (week?.contributionDays || []).some((day) => num(day?.contributionCount) > 0)).length;
  return {
    activeDays: days.filter((day) => day.count > 0).length,
    activeWeeks,
    longestStreak: longest,
    activeDaysLast90: days.filter((day) => day.count > 0 && now - day.date <= 90 * 86_400_000).length,
  };
}

const ACTIVITY_QUERY = `query {
  viewer {
    pinnedItems(first: 6, types: REPOSITORY) { nodes { ... on Repository { nameWithOwner isPrivate } } }
    contributionsCollection {
      totalCommitContributions totalPullRequestContributions totalPullRequestReviewContributions totalIssueContributions restrictedContributionsCount
      contributionCalendar { totalContributions weeks { contributionDays { contributionCount date } } }
      commitContributionsByRepository(maxRepositories: ${CONTRIBUTED_REPOS}) { repository { nameWithOwner isPrivate } contributions { totalCount } }
      pullRequestContributionsByRepository(maxRepositories: ${CONTRIBUTED_REPOS}) { repository { nameWithOwner isPrivate } contributions { totalCount } }
      pullRequestReviewContributionsByRepository(maxRepositories: ${CONTRIBUTED_REPOS}) { repository { nameWithOwner isPrivate } contributions { totalCount } }
    }
  }
}`;

type ByRepo = { repository?: { nameWithOwner?: unknown; isPrivate?: unknown }; contributions?: { totalCount?: unknown } }[];

export function parseActivity(data: unknown, now = Date.now()): GitHubActivity | null {
  const viewer = (data as { data?: { viewer?: Record<string, unknown> } } | null)?.data?.viewer;
  if (!viewer || typeof viewer !== 'object') return null;
  const collection = viewer.contributionsCollection as Record<string, unknown> | undefined;
  const pinnedNodes = ((viewer.pinnedItems as { nodes?: unknown[] } | undefined)?.nodes || []) as { nameWithOwner?: unknown; isPrivate?: unknown }[];
  const pinned = pinnedNodes.filter((node) => node && node.isPrivate === false).map((node) => safeFullName(node.nameWithOwner)).filter(Boolean);
  if (!collection) return { totalContributions: 0, commits: 0, pullRequests: 0, reviews: 0, issues: 0, restricted: 0, activeDays: 0, activeWeeks: 0, longestStreak: 0, activeDaysLast90: 0, contributedTo: [], pinned };
  const calendar = collection.contributionCalendar as { totalContributions?: unknown; weeks?: { contributionDays?: CalendarDay[] }[] } | undefined;
  const merged = new Map<string, { repo: string; commits: number; pullRequests: number; reviews: number }>();
  const add = (list: unknown, key: 'commits' | 'pullRequests' | 'reviews') => {
    for (const item of (Array.isArray(list) ? list : []) as ByRepo) {
      if (item?.repository?.isPrivate !== false) continue;
      const repo = safeFullName(item.repository.nameWithOwner);
      if (!repo) continue;
      const entry = merged.get(repo) || { repo, commits: 0, pullRequests: 0, reviews: 0 };
      entry[key] += num(item.contributions?.totalCount);
      merged.set(repo, entry);
    }
  };
  add(collection.commitContributionsByRepository, 'commits');
  add(collection.pullRequestContributionsByRepository, 'pullRequests');
  add(collection.pullRequestReviewContributionsByRepository, 'reviews');
  return {
    totalContributions: num(calendar?.totalContributions),
    commits: num(collection.totalCommitContributions), pullRequests: num(collection.totalPullRequestContributions),
    reviews: num(collection.totalPullRequestReviewContributions), issues: num(collection.totalIssueContributions),
    restricted: num(collection.restrictedContributionsCount),
    ...calendarCadence(Array.isArray(calendar?.weeks) ? calendar.weeks : [], now),
    contributedTo: [...merged.values()].sort((a, b) => (b.commits + b.pullRequests + b.reviews) - (a.commits + a.pullRequests + a.reviews)).slice(0, CONTRIBUTED_REPOS),
    pinned,
  };
}

type Get = (path: string, accept?: string) => Promise<Response | null>;

function requester(accessToken: string): { get: Get; graphql: (query: string) => Promise<unknown> } {
  const headers = (accept: string) => ({ Authorization: `Bearer ${accessToken}`, Accept: accept, 'User-Agent': 'freelance-place', 'X-GitHub-Api-Version': '2022-11-28' });
  // Enrichment calls never fail the connect: a refused, slow or rate-limited request just leaves its part out.
  const get: Get = (path, accept = 'application/vnd.github+json') => fetch(`${API}${path}`, { headers: headers(accept), cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    .then((response) => response.ok ? response : null).catch(() => null);
  const graphql = (query: string) => fetch(`${API}/graphql`, { method: 'POST', headers: { ...headers('application/json'), 'Content-Type': 'application/json' }, body: JSON.stringify({ query }), cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    .then((response) => response.ok ? response.json() : null).catch(() => null);
  return { get, graphql };
}

const json = async (response: Response | null) => response ? response.json().catch(() => null) : null;

/**
 * Fetches the public developer profile behind `user` (the already-read `/user` object). About 15 requests:
 * repos (1), orgs (1), GraphQL activity and pinned repos (1), languages of the top repositories (up to 8), READMEs (up to 5).
 */
export async function fetchGitHubDeveloperProfile(accessToken: string, user: Record<string, unknown>, now = Date.now()): Promise<GitHubDeveloperProfile> {
  const login = safeName(user.login);
  const { get, graphql } = requester(accessToken);
  const [reposData, orgsData, activityData] = login ? await Promise.all([
    get(`/users/${login}/repos?type=owner&sort=pushed&per_page=${REPOS_PAGE}`).then(json),
    get(`/users/${login}/orgs?per_page=30`).then(json),
    graphql(ACTIVITY_QUERY),
  ]) : [null, null, null];
  const allRepos = (Array.isArray(reposData) ? reposData : []).map(parseRepo).filter((repo): repo is GitHubRepo => Boolean(repo));
  const activity = parseActivity(activityData, now);
  const ranked = rankRepos(allRepos, activity?.pinned || [], now);
  const top = ranked.slice(0, TOP_REPOS);
  const [languageBytes, readmes] = await Promise.all([
    Promise.all(top.map((repo) => get(`/repos/${repo.fullName}/languages`).then(json))),
    Promise.all(top.slice(0, README_REPOS).map(async (repo) => {
      const response = await get(`/repos/${repo.fullName}/readme`, 'application/vnd.github.raw+json');
      const raw = response ? await response.text().catch(() => '') : '';
      return { repo: repo.name, excerpt: readmeExcerpt(raw) };
    })),
  ]);
  const bytes = languageBytes.filter((item): item is Record<string, number> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map((item) => Object.fromEntries(Object.entries(item).filter(([, value]) => typeof value === 'number' && value > 0)));
  const created = cleanText(user.created_at, 30);
  return {
    login, name: cleanText(user.name, 120) || login, bio: cleanText(user.bio, 1500), company: cleanText(user.company, 200),
    location: cleanText(user.location, 200), blog: safeHttpsUrl(user.blog), hireable: typeof user.hireable === 'boolean' ? user.hireable : null,
    followers: num(user.followers), publicRepos: num(user.public_repos), accountYear: /^\d{4}/.test(created) ? created.slice(0, 4) : '',
    twitter: safeName(user.twitter_username),
    repos: ranked, languages: languageShares(bytes, allRepos),
    orgs: (Array.isArray(orgsData) ? orgsData : []).map((org) => safeName((org as Record<string, unknown>)?.login)).filter(Boolean).slice(0, 15),
    readmes: readmes.filter((item) => item.excerpt.length >= 40),
    activity,
  };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** Topic frequency across own repositories: the specialties the member labels their work with. */
export function topTopics(repos: GitHubRepo[], limit = 15): string[] {
  const counts = new Map<string, number>();
  for (const repo of repos) if (!repo.fork) for (const topic of repo.topics) counts.set(topic, (counts.get(topic) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([topic]) => topic);
}

/** Labelled source text in priority order under the shared budget. English labels, like the other imports. */
export function buildGitHubSourceText(profile: GitHubDeveloperProfile, url: string, now = Date.now()): string {
  const own = profile.repos;
  const forks = Math.max(0, profile.publicRepos - own.length);
  const year = new Date(now).getUTCFullYear();
  const recentRepos = own.filter((repo) => { const pushed = Date.parse(repo.pushedAt); return Number.isFinite(pushed) && now - pushed <= 365 * 86_400_000; }).length;
  const activity = profile.activity;
  const external = activity?.contributedTo.filter((item) => profile.login && !item.repo.toLowerCase().startsWith(`${profile.login.toLowerCase()}/`)) || [];
  const sections: SourceSection[] = [
    { lines: [
      'GitHub developer profile (public data only, read with the owner\'s permission; derived signals, not claims)',
      `Name: ${profile.name}`, `Username: ${profile.login}`, url && `Profile URL: ${url}`,
      profile.bio && `Bio: ${profile.bio}`, profile.company && `Company (as written by the owner): ${profile.company}`,
      profile.location && `Location: ${profile.location}`, profile.blog && `Website: ${profile.blog}`,
      profile.hireable === true ? 'Marked as available for hire on GitHub' : '',
      profile.accountYear && `GitHub account since: ${profile.accountYear}`,
      `Public repositories: ${own.length} original${forks ? `, ${forks} forks or other` : ''}; ${recentRepos} updated in the last 12 months`,
      profile.orgs.length ? `Public organisations: ${profile.orgs.join(', ')}` : '',
    ].filter(Boolean) },
    { heading: 'Language distribution (share of code in the top repositories):', lines: profile.languages.length ? [profile.languages.map((item) => `${item.name} ${item.share}%`).join(', ')] : [] },
    { heading: 'Topics the owner tags their repositories with:', lines: topTopics(own).length ? [topTopics(own).join(', ')] : [] },
    { heading: `Contribution activity (last 12 months, to ${year}):`, lines: activity ? [
      `${plural(activity.totalContributions, 'contribution')}: ${plural(activity.commits, 'commit')}, ${plural(activity.pullRequests, 'pull request')}, ${plural(activity.reviews, 'code review')}, ${plural(activity.issues, 'issue')}${activity.restricted ? ` (+${activity.restricted} in private work, not described)` : ''}`,
      `Cadence: active on ${activity.activeDays} days across ${activity.activeWeeks} of 52 weeks; longest streak ${plural(activity.longestStreak, 'day')}; ${activity.activeDaysLast90} active days in the last 90 days`,
      external.length ? `Contributes to other people's or organisations' projects: ${external.map((item) => `${item.repo} (${[item.commits && plural(item.commits, 'commit'), item.pullRequests && plural(item.pullRequests, 'PR'), item.reviews && plural(item.reviews, 'review')].filter(Boolean).join(', ')})`).join('; ')}` : '',
    ].filter(Boolean) : [] },
    { heading: 'Notable own repositories (pinned first; name · language · stars/forks · topics · description):', lines: own.slice(0, 12).map((repo) => [
      repo.name, repo.language, (repo.stars || repo.forks) ? `${repo.stars}★ ${repo.forks} forks` : '',
      repo.topics.length ? repo.topics.join('/') : '', repo.archived ? 'archived' : '',
      activity?.pinned.includes(repo.fullName) ? 'pinned' : '', repo.description,
    ].filter(Boolean).join(' · ')) },
    { heading: 'README summaries of the top repositories (prose only, no code):', lines: profile.readmes.map((item) => `${item.repo}: ${item.excerpt}`) },
  ];
  return fitSections(sections, SOURCE_TEXT_MAX).text;
}

/** Structured hints for the source card and editor; the prompt still decides what the profile says. */
export function gitHubSkills(profile: GitHubDeveloperProfile): string[] {
  return [...new Set([...profile.languages.map((item) => item.name), ...topTopics(profile.repos, 10)])].slice(0, 20);
}

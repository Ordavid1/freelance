// Synthetic stored listings and sources for the external listings store, public view and reader tests.
export const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
export const DAY = 86_400_000;

export function storedListing(overrides = {}) {
  return {
    origin: 'external', sourceId: 'drushimavodot', externalId: 'ext-1', sourceUrl: 'https://example.test/job/1',
    title: 'Freelance designer', organisation: 'Example Studio', location: 'Tel Aviv', excerpt: 'A short verbatim excerpt.',
    employmentKind: 'freelance', workMode: 'hybrid', category: 'design', skills: [], market: 'israel', applyMode: 'external-link',
    postedAt: NOW - DAY, fetchedAt: NOW - DAY, lastSeenAt: NOW, expiresAt: NOW + 10 * DAY, status: 'active',
    hold: null, classification: null, classifyAttempts: 0, reviewed: null, audit: null, contentHash: 'hash-1', fingerprint: 'fp-1',
    ...overrides,
  };
}

export function storedSource(overrides = {}) {
  return {
    enabled: true, lease: null, lastCompletePullAt: NOW - 30 * 60_000, lastCompleteCount: 100, failures: 0,
    attribution: { name: 'Example Board', url: 'https://example.test/' }, surfaces: { feed: true, mcp: false }, trust: { reviewed: 0, autoPublish: false },
    ...overrides,
  };
}

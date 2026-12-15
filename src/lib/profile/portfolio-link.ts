/** An editable portfolio entry can contain prose and one public HTTP(S) link. */
export function portfolioLink(entry: string): URL | null {
  const candidate = entry.match(/https?:\/\/[^\s)<>"']+/i)?.[0];
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function hrefOf(value: string): string | null {
  try { return new URL(value.trim()).href; } catch { return null; }
}

/** True when the entry is nothing but this link (prose around a link makes it the member's own entry). */
function isBareLink(entry: string, website: string) {
  const a = hrefOf(entry), b = hrefOf(website);
  return Boolean(a && b && a === b);
}

/**
 * Keeps the approved website as one portfolio entry without touching the member's other entries.
 * `previous` (the website the editor held before) is dropped where it stood alone on a line; `next` is added once, first.
 */
export function withPortfolioWebsite(portfolio: string, previous: string | undefined, next: string | undefined): string {
  const entries = portfolio.split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean)
    .filter((entry) => !(previous && isBareLink(entry, previous)));
  const target = next?.trim();
  if (target && !entries.some((entry) => isBareLink(entry, target))) entries.unshift(target);
  return entries.join('\n');
}

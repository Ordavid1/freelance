'use client';

// Browser half of opening a site session from a Firebase sign-in, shared by every sign-in surface (the sign-in page, the header panel,
// the settings screen): fetch the one-time CSRF token, send the fresh ID token, and let the server set the session cookie.
// Firebase's own client state is in memory only and the caller signs it out afterwards.

type TokenSource = { getIdToken(forceRefresh?: boolean): Promise<string> };

export async function createSiteSession(user: TokenSource, profile?: { givenName?: string; familyName?: string }): Promise<void> {
  const csrfResponse = await fetch('/api/auth/csrf', { cache: 'no-store' });
  if (!csrfResponse.ok) throw new Error('לא ניתן להתחיל התחברות מאובטחת.');
  const { csrfToken } = await csrfResponse.json();
  const response = await fetch('/api/auth/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: await user.getIdToken(true), csrfToken, ...(profile ? { profile } : {}) }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'ההתחברות נכשלה.');
  }
}

/** POST a JSON body to one of the email-and-password routes. Resolves with the status and the parsed answer (an empty object when unreadable). */
export async function postPasswordApi(path: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, data };
}

/**
 * Tells the server the signed-in person just added (`added`) or changed (`changed`) their password. A change is what ends the account's other
 * sign-ins, so the call matters: it is tried once more (with a fresh ID token) after a network error or a 5xx answer. Resolves `true` once the
 * server confirmed it, `false` when both attempts failed (never throws), so the caller can warn that other devices may still be signed in.
 */
export async function reportPasswordUpdated(change: 'added' | 'changed', user: TokenSource): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { ok, status } = await postPasswordApi('/api/auth/password/updated', { change, idToken: await user.getIdToken(true) });
      if (ok) return true;
      if (status < 500) return false;
    } catch { /* network error or token refresh failure: try once more */ }
  }
  return false;
}

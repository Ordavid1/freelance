'use client';

let known: Promise<boolean> | null = null;

/**
 * Whether email-and-password sign-in is on (runtime switch `passwordSignIn`), read from the public Firebase config. One request per page load;
 * a failed read counts as "off" (the plain /signin link keeps working) and is retried next time.
 */
export function passwordSignInAvailable(): Promise<boolean> {
  known ??= fetch('/api/config/firebase', { cache: 'no-store' })
    .then(async (response) => (response.ok ? (await response.json()).passwordSignInEnabled === true : Promise.reject(new Error('config'))))
    .catch(() => { known = null; return false; });
  return known;
}

'use client';

import { getApp, getApps, initializeApp } from '@firebase/app';
import { getAuth, inMemoryPersistence } from '@firebase/auth';

type ClientAuth = Awaited<ReturnType<typeof loadClientAuth>>;
let clientAuth: Promise<ClientAuth> | null = null;

/** One config fetch per page: every caller shares it, and a failed load is retried on the next call. */
export function getClientAuth(): Promise<ClientAuth> {
  clientAuth ??= loadClientAuth().catch((cause) => { clientAuth = null; throw cause; });
  return clientAuth;
}

async function loadClientAuth() {
  const response = await fetch('/api/config/firebase', { cache: 'no-store' });
  if (!response.ok) throw new Error('Authentication is not configured yet.');
  const publicConfig = await response.json();
  const app = getApps().length ? getApp() : initializeApp(publicConfig);
  const auth = getAuth(app);
  // Email-and-password sign-in is on only while the server says so (runtime switch 'passwordSignIn').
  return { auth, persistence: inMemoryPersistence, googleSignInEnabled: true, passwordSignInEnabled: publicConfig.passwordSignInEnabled === true };
}

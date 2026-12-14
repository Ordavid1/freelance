'use client';

import { useEffect, useState } from 'react';
import { hasPendingHandoff, safeNextPath } from '@/lib/auth/safe-next';
import { SignInOptions } from './sign-in-options';
import { PendingImportNotice } from './xplace-pending-notice';

// The /signin page: the shared sign-in choices, then a redirect to the (allow-listed) `next=` path.
export function SignInForm() {
  const [importPending, setImportPending] = useState(false);
  useEffect(() => { setImportPending(hasPendingHandoff(new URLSearchParams(window.location.search).get('next'))); }, []);

  function goNext() {
    const next = new URLSearchParams(window.location.search).get('next');
    window.location.assign(safeNextPath(next));
  }

  return <section className="signin-panel"><SignInOptions onSignedIn={goNext} top={importPending ? <PendingImportNotice/> : null} /></section>;
}

'use client';

import { useState, type MouseEvent, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { passwordSignInAvailable } from '@/lib/auth/password-switch-client';

const loadDialog = () => import('./sign-in-dialog').then((module) => module.SignInDialog);
const SignInDialog = dynamic(loadDialog);

/**
 * A link to /signin. While email-and-password sign-in is on, a plain click opens the sign-in dialog on the current page instead of
 * navigating; with the switch off (or a modified click, or no JavaScript) it is the ordinary link.
 */
export function SignInLink({ href = '/signin', className, children }: { href?: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const warm = () => { void passwordSignInAvailable().then((on) => { if (on) void loadDialog(); }); };

  async function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (await passwordSignInAvailable()) setOpen(true);
    else window.location.assign(href);
  }

  return <>
    <Link href={href} className={className} onClick={onClick} onPointerEnter={warm} onFocus={warm} onTouchStart={warm}>{children}</Link>
    {open && <SignInDialog onClose={() => setOpen(false)} />}
  </>;
}

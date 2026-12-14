'use client';

import { useEffect, useId, useRef, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { passwordCopy } from '@/lib/auth/password-copy';
import { SignInOptions } from './sign-in-options';
import styles from './sign-in-dialog.module.css';

/**
 * The in-page sign-in dialog (email-and-password switch on): the same choices as /signin, in a native modal <dialog>. The browser traps focus,
 * closes on Esc and gives focus back to whatever opened it. Clicking the backdrop closes it. After signing in the current page reloads,
 * so the session shows without leaving the page.
 * It renders in a portal on <body>, outside any page panel whose button rules would restyle its buttons.
 */
export function SignInDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Whatever had focus (the button or link that opened the dialog) gets it back when the dialog goes away.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    return () => { opener?.focus(); };
  }, []);

  function onBackdrop(event: MouseEvent<HTMLDialogElement>) { if (event.target === event.currentTarget) onClose(); }

  return createPortal(
    <dialog ref={ref} className={styles.dialog} dir="rtl" aria-labelledby={titleId} onClose={onClose} onClick={onBackdrop}>
      <div className={styles.sheet}>
        <div className={styles.head}>
          <h2 id={titleId} className={styles.title}>{passwordCopy.header.panelLabel}</h2>
          <button type="button" className={styles.dialogClose} onClick={() => ref.current?.close()}>{passwordCopy.header.close}</button>
        </div>
        <div className="signin-panel signin-panel-bare">
          <SignInOptions onSignedIn={() => window.location.reload()} />
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

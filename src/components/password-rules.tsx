'use client';

import { passwordCopy } from '@/lib/auth/password-copy';
import { PASSWORD_RULES, checkPassword } from '@/lib/auth/password-policy';
import styles from './password-auth.module.css';

/** The password rules, ticked live as the person types. The same module validates on the server. */
export function PasswordRules({ password, id }: { password: string; id: string }) {
  const { rules } = checkPassword(password);
  return <section className={styles.rules} aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>{passwordCopy.rulesHeading}</h3>
    <p>{passwordCopy.rulesIntro}</p>
    <ul aria-live="polite">
      {PASSWORD_RULES.map((rule) => <li key={rule.id} className={`${styles.rule} ${rules[rule.id] ? styles.met : ''}`}>
        {passwordCopy.rules[rule.id]}<span className={styles.sr}>{rules[rule.id] ? ' (התקיים)' : ' (טרם התקיים)'}</span>
      </li>)}
    </ul>
  </section>;
}

import { INSTAGRAM_PROFILE_URL } from '@/lib/seo/profiles';
import styles from './instagram-link.module.css';

/** Outline pill (icon + "Instagram") to the Freelance Place Instagram account, last in the row so it sits left of the MCP pill (RTL). */
export function InstagramLink() {
  return <a className={`${styles.link} ${styles.pill}`} href={INSTAGRAM_PROFILE_URL} target="_blank" rel="noopener noreferrer" aria-label="Freelance Place באינסטגרם" title="Freelance Place באינסטגרם">
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.3" cy="6.7" r="1.3" fill="currentColor" stroke="none" />
    </svg>
    <span>Instagram</span>
  </a>;
}

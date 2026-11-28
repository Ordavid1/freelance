import Link from 'next/link';
import styles from './mcp-entry-link.module.css';

/** The public page about connecting AI assistants to the read-only MCP server. Server pages import this constant to ask the registry whether the page is served. */
export const MCP_ENTRY_PATH = '/ai';

/** Outline pill beside the "מה חדש" pill. Render it only while MCP_ENTRY_PATH is served (the page answers 404 otherwise). */
export function McpEntryLink() {
  return <Link className={`${styles.link} ${styles.pill}`} href={MCP_ENTRY_PATH} aria-label="MCP: חיבור לעוזרי AI">MCP</Link>;
}

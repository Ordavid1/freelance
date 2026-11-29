import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';
import { signInHref } from '@/lib/auth/safe-next';
import { loadPendingRequest } from '@/lib/oauth/authorize';
import { redirectLabel } from '@/lib/oauth/clients';
import { getMembershipAccess } from '@/lib/membership/access';
import { featureEnabled } from '@/lib/security/runtime-switch';
import { noIndex } from '@/lib/seo/site';
import { ConsentForm } from './consent-form';
import styles from './consent.module.css';

// The consent screen of the MCP authorization server. It needs the site session (the existing Google sign-in): a signed-out visitor
// is sent to sign in and comes back here. The pending request was validated by /oauth/authorize; this page only shows it.
export const metadata: Metadata = { robots: noIndex, title: 'חיבור אפליקציה' };
export const dynamic = 'force-dynamic';

export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ request?: string | string[] }> }) {
  if (!(await featureEnabled('mcp'))) notFound();
  const { request } = await searchParams;
  const requestId = typeof request === 'string' ? request : '';
  const user = await getCurrentUser();
  if (!user) redirect(signInHref(`/oauth/consent?request=${requestId}`));

  let pending: Awaited<ReturnType<typeof loadPendingRequest>> = null;
  let canConnect = false;
  try {
    pending = await loadPendingRequest(requestId);
    canConnect = pending ? (await getMembershipAccess(user.uid)).canUseMarketplace : false;
  } catch { /* shown as the expired state below */ }

  if (!pending) {
    return <main className={styles.page} dir="rtl"><div className={styles.card}><span className={styles.brand}>Freelance Place</span><h1>הבקשה אינה זמינה</h1><p>הבקשה לחבר אפליקציה פגה או שאינה תקפה. חזרו לאפליקציה והתחילו את החיבור מחדש.</p></div></main>;
  }
  const where = redirectLabel(pending.request.redirectUri);
  const appName = pending.client.name || where;
  return <main className={styles.page} dir="rtl"><div className={styles.card}>
    <span className={styles.brand}>Freelance Place</span>
    <h1>לחבר את האפליקציה לחשבון שלך?</h1>
    <p><span className={styles.app}>{appName}</span> מבקשת להתחבר לחשבון ה־Freelance Place שלך ולקבל גישת קריאה.</p>
    <p className={styles.where}>היא תחזור אל: {where}</p>
    <div className={styles.lists}>
      <div><h2>מה האפליקציה תוכל לעשות</h2><ul><li>לקרוא מידע בלבד: פרויקטים פתוחים, תחומים, כישורים, מדריכים וסוכנויות.</li></ul></div>
      <div><h2>מה היא לא תוכל לעשות</h2><ul><li>להגיש הצעות או לפרסם פרויקטים.</li><li>לקרוא הודעות, פרופילים או פרטי חשבון.</li></ul></div>
    </div>
    <p className={styles.warning}>כל אחד יכול לרשום אפליקציה בשם כלשהו. אשרו רק אם התחלתם את החיבור בעצמכם, מאפליקציה שאתם מכירים.</p>
    <ConsentForm requestId={requestId} appName={appName} where={where} canConnect={canConnect} />
  </div></main>;
}

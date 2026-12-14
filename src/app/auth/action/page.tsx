import { notFound } from 'next/navigation';
import Link from 'next/link';
import { noIndex } from '@/lib/seo/site';
import { featureEnabled } from '@/lib/security/runtime-switch';
import { SupportHeaderActions } from '@/components/support-chat';
import { ActionHandler } from '@/components/auth-action';

// The page the emailed links land on (choose a password after sign-up, password reset, Google-account merge). It exists only while the password sign-in switch is on.
// The one-time code is in the query string, so the page is never indexed and never sends a referrer.
export const metadata = { robots: noIndex, title: 'אימות וסיסמה', referrer: 'no-referrer' as const };
export const dynamic = 'force-dynamic';

export default async function AuthActionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await featureEnabled('passwordSignIn'))) notFound();
  const params = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  return <main className="signin-page" dir="rtl"><SupportHeaderActions><Link href="/" className="signin-brand">Freelance Place</Link></SupportHeaderActions>
    <div className="signin-copy"><span className="eyebrow">Freelance Place</span><h1>אימות וסיסמה</h1></div>
    <ActionHandler mode={first(params.mode) ?? ''} oobCode={first(params.oobCode) ?? ''} flow={first(params.flow) ?? ''} />
  </main>;
}

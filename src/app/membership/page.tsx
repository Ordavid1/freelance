import type { Metadata } from 'next';
import { AppShell, PageHeading } from '@/components/marketplace';
import { ConnectedApps } from '@/components/connected-apps';
import { SignInMethods } from '@/components/sign-in-methods';
import { TrialStatus } from '@/components/trial-status';
export const metadata: Metadata = { title: 'מנוי ותשלומים' };
export default function MembershipPage() { return <AppShell active="membership"><div className="page-body"><PageHeading title="החברות שלך, ברור ופשוט." description="פרסום פרויקטים חינם תמיד. לפרילנסרים: חודשיים להגשת הצעות אחרי הקמת הפרופיל, ולאחר מכן ₪19.99 לחודש."/><TrialStatus full/><SignInMethods/><ConnectedApps/></div></AppShell>; }

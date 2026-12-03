import { NextResponse } from 'next/server';
import { decideAuthorization } from '@/lib/oauth/authorize';
import { mcpSwitchGate } from '@/lib/oauth/http';
import { endpoints } from '@/lib/oauth/config';
import { getMembershipAccess } from '@/lib/membership/access';
import { route } from '@/lib/security/policy';

// The signed-in user's answer on the consent page. The answer is the URL to send the browser to (the client's redirect URI with a
// code, or access_denied): the page navigates there itself, because a form post that is redirected to another origin is blocked by
// the site's form-action policy.
export const runtime = 'nodejs';

const MEMBERSHIP_ENDED = 'תקופת הניסיון או החברות שלך הסתיימו, ולכן אי אפשר לחבר אפליקציה. אפשר לחדש בעמוד החברות.';

export const POST = route('oauth.consent', { gate: mcpSwitchGate, body: { type: 'json', maxBytes: 1_000 } }, async ({ user, body }) => {
  const requestId = typeof body.request === 'string' ? body.request : '';
  const approve = body.decision === 'approve';
  if (!/^[0-9a-f]{32}$/.test(requestId) || (!approve && body.decision !== 'deny')) return NextResponse.json({ error: 'הבקשה אינה תקינה.' }, { status: 400 });
  try {
    // The same rule as the website, checked again at the moment of consent; /mcp checks it on every request as well.
    if (approve && !(await getMembershipAccess(user.uid)).canUseMarketplace) return NextResponse.json({ code: 'MEMBERSHIP_REQUIRED', error: MEMBERSHIP_ENDED, membershipUrl: endpoints().membership }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    const decision = await decideAuthorization({ uid: user.uid, requestId, approve });
    if (!decision.ok) return NextResponse.json({ code: 'EXPIRED', error: 'הבקשה פגה. חזרו לאפליקציה והתחילו את החיבור מחדש.' }, { status: 410, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json({ redirectTo: decision.redirectTo }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'לא ניתן להשלים את החיבור כרגע. נסו שוב.' }, { status: 503 });
  }
});

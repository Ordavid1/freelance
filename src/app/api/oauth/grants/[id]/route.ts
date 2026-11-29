import { NextResponse } from 'next/server';
import { revokeGrant } from '@/lib/oauth/grants';
import { mcpSwitchGate } from '@/lib/oauth/http';
import { route } from '@/lib/security/policy';

// Disconnects one app: its access and refresh tokens stop working at once.
export const runtime = 'nodejs';

export const DELETE = route('oauth.grants.revoke', { gate: mcpSwitchGate }, async ({ request, user }) => {
  const id = new URL(request.url).pathname.split('/').pop() ?? '';
  try {
    if (!(await revokeGrant(user.uid, id))) return NextResponse.json({ error: 'האפליקציה לא נמצאה בחשבון הזה.' }, { status: 404 });
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'לא הצלחנו לנתק את האפליקציה כרגע.' }, { status: 503 });
  }
});

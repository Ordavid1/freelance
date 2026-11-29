import { NextResponse } from 'next/server';
import { listGrants } from '@/lib/oauth/grants';
import { mcpSwitchGate } from '@/lib/oauth/http';
import { route } from '@/lib/security/policy';

// The signed-in user's connected apps (their active MCP grants).
export const runtime = 'nodejs';

export const GET = route('oauth.grants.list', { gate: mcpSwitchGate }, async ({ user }) => {
  try {
    return NextResponse.json({ apps: await listGrants(user.uid) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'לא הצלחנו לטעון את האפליקציות המחוברות.' }, { status: 503 });
  }
});

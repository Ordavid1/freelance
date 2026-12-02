import { NextResponse } from 'next/server';
import { firestore } from '@/lib/db/firestore';
import { route } from '@/lib/security/policy';
import type { SocialImport } from '@/lib/integrations/social-oauth';
import { providerOf } from './provider';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

export const GET = route('social.read', {}, async ({ request, user }) => {
  const provider = providerOf(request);
  if (!provider) return NextResponse.json({ error: 'ספק החיבור לא תקין.' }, { status: 404 });
  try {
    const snapshot = await firestore().collection('users').doc(user.uid).collection('profileSources').doc(provider).get();
    if (!snapshot.exists || snapshot.get('ownerUid') !== user.uid) return NextResponse.json({ import: null }, { headers: noStore });
    const imported = snapshot.get('import') as SocialImport | undefined;
    if (!imported || imported.provider !== provider || typeof imported.sourceText !== 'string' || imported.sourceText.length > 14_000 || typeof imported.url !== 'string' || !imported.profile || typeof imported.profile !== 'object') {
      return NextResponse.json({ import: null }, { headers: noStore });
    }
    return NextResponse.json({ import: imported }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: 'לא הצלחנו לטעון את הייבוא.' }, { status: 503 });
  }
});

export const DELETE = route('social.disconnect', {}, async ({ request, user }) => {
  const provider = providerOf(request);
  if (!provider) return NextResponse.json({ error: 'ספק החיבור לא תקין.' }, { status: 404 });
  const ref = firestore().collection('users').doc(user.uid).collection('profileSources').doc(provider);
  try {
    const snapshot = await ref.get();
    if (!snapshot.exists) return NextResponse.json({ ok: true });
    if (snapshot.get('ownerUid') !== user.uid) return NextResponse.json({ error: 'הייבוא אינו שייך לחשבון הזה.' }, { status: 403 });
    await ref.delete();
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'לא הצלחנו להסיר את הייבוא.' }, { status: 503 });
  }
});

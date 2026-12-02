import { createHash, randomUUID } from 'node:crypto';
import { buildSourcePrompt, groundDraftLinks, groundingIndex, MAX_SOCIAL_SOURCES, STORED_SOCIAL_PROVIDERS, profileResponseSchema, profileSystemInstruction, PROFILE_PROMPT_VERSION, SOCIAL_SOURCE_PROVIDERS, validateProfileDraft, type SocialSourceProvider } from '@/lib/profile-generation';
import { NextResponse } from 'next/server';
import { generateWithVertex, isVertexConfigured, safePublicUrl, type VertexDiagnostics } from '@/lib/ai';
import { firestore } from '@/lib/db/firestore';
import { userUploadsBucket } from '@/lib/db/storage';
import { getMembershipAccess } from '@/lib/membership/access';
import { AI_PROFILE_LIMIT_CODE, aiProfileLimitMessage } from '@/lib/membership/ai-quota';
import { readAiProfileQuota, releaseAiProfileUse, reserveAiProfileUse, type AiReservation } from '@/lib/membership/ai-usage';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';
export const maxDuration = 60;

const NO_STORE = { 'Cache-Control': 'no-store' };
/** Names the pages the model could not open, so the member knows which source added nothing and what to do instead. */
function unreadableUrlsWarning(urls: string[]) {
  const hosts = [...new Set(urls.map((url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }).filter(Boolean))];
  return `לא הצלחנו לקרוא את ${hosts.join(', ')}, ולכן המידע משם לא נכלל בטיוטה. אתרים שנטענים רק בדפדפן או חוסמים קריאה אוטומטית (כמו Behance) לא תמיד נקראים: אפשר לשמור את העמוד כ־PDF ולהעלות אותו.`;
}

const QUOTA_UNAVAILABLE = 'לא ניתן לבדוק את מכסת היצירות כרגע. נסו שוב.';

// What the builder still offers this account: the button label and its disabled state come from here.
export const GET = route('ai.profile.quota', {}, async ({ user }) => {
  try {
    const quota = await readAiProfileQuota(user.uid, await getMembershipAccess(user.uid));
    return NextResponse.json({ quota }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: QUOTA_UNAVAILABLE }, { status: 503, headers: NO_STORE });
  }
});

export const POST = route('ai.profile', { body: { type: 'form', maxBytes: 256 * 1024 } }, async ({ request, user, body: form }) => {
  if (!form) return NextResponse.json({ error: 'לא הצלחנו לקרוא את הקבצים.' }, { status: 400 });
  const uploaded = form.getAll('file').filter((f): f is File => f instanceof File && f.size > 0);
  if (uploaded.length) return NextResponse.json({ error: 'יש לשמור את המסמכים במקורות הפרופיל לפני עיבוד.' }, { status: 400 });
  const rawSourceIds = String(form.get('sourceIds') || '[]');
  let sourceIds: string[];
  try {
    const parsed: unknown = JSON.parse(rawSourceIds);
    if (!Array.isArray(parsed) || parsed.length > 5 || parsed.some((id) => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))) throw new Error('Invalid source IDs');
    sourceIds = [...new Set(parsed)];
  } catch { return NextResponse.json({ error: 'רשימת מסמכי המקור לא תקינה.' }, { status: 400 }); }
  let storedFiles: { mimeType: string; data: string }[] = [];
  if (sourceIds.length) {
    try {
      const refs = sourceIds.map((id) => firestore().collection('users').doc(user.uid).collection('profileSources').doc(id));
      const docs = await firestore().getAll(...refs);
      if (docs.some((doc) => !doc.exists || doc.get('ownerUid') !== user.uid)) return NextResponse.json({ error: 'חלק ממסמכי המקור אינם שייכים לחשבון הזה.' }, { status: 403 });
      const files = docs.map((doc) => ({ objectName: doc.get('objectName'), contentType: doc.get('contentType'), size: doc.get('size'), status: doc.get('status') }));
      if (files.some((file) => file.status !== 'ready' || typeof file.objectName !== 'string' || !file.objectName.startsWith(`users/${user.uid}/profile-sources/`) || !['application/pdf', 'text/plain'].includes(file.contentType) || typeof file.size !== 'number' || file.size > 8 * 1024 * 1024)) return NextResponse.json({ error: 'מסמך המקור אינו תקין או טרם הושלם.' }, { status: 400 });
      const total = files.reduce((sum, file) => sum + (file.size as number), 0);
      if (total > 24 * 1024 * 1024) return NextResponse.json({ error: 'אפשר לעבד עד 24MB של מסמכים בכל פעם.' }, { status: 413 });
      storedFiles = await Promise.all(files.map(async (file) => {
        const [bytes] = await userUploadsBucket().file(file.objectName as string).download();
        if (bytes.byteLength !== file.size) throw new Error('Stored source size mismatch');
        return { mimeType: file.contentType as string, data: bytes.toString('base64') };
      }));
    } catch {
      return NextResponse.json({ error: 'לא הצלחנו לקרוא מסמך שמור. בדקו שהקובץ קיים ונסו שוב.' }, { status: 503 });
    }
  }
  const fileParts: {mimeType:string;data:string}[] = [...storedFiles];
  const rawUrls = String(form.get('urls') || '').split('\n').map((u) => u.trim()).filter(Boolean);
  const rawSocialSources = String(form.get('socialSources') || '[]');
  if (rawSocialSources.length > 50_000) return NextResponse.json({ error: 'נתוני המקורות גדולים מדי.' }, { status: 413 });
  let socialSources: { provider: SocialSourceProvider; sourceText: string }[] = [];
  try {
    const parsed: unknown = JSON.parse(rawSocialSources);
    if (!Array.isArray(parsed) || parsed.length > MAX_SOCIAL_SOURCES || parsed.some((item) => !item || !(SOCIAL_SOURCE_PROVIDERS as readonly string[]).includes(item.provider) || typeof item.sourceText !== 'string' || item.sourceText.length > 14_000)) throw new Error('Invalid social sources');
    socialSources = parsed;
    if (new Set(socialSources.map(s => s.provider)).size !== socialSources.length) throw new Error('Duplicate social provider');
  } catch {
    if (rawSocialSources !== '[]') return NextResponse.json({ error: 'נתוני הפרופיל החברתי לא תקינים. נסו לייבא אותם שוב.' }, { status: 400 });
  }
  // Connected accounts are read from what the server stored at connect time, never from the browser's copy, so the
  // model always sees the full, current import (the GitHub developer profile, the Dribbble shots) exactly as fetched.
  const storedProviders = socialSources.filter((item) => (STORED_SOCIAL_PROVIDERS as readonly string[]).includes(item.provider)).map((item) => item.provider);
  if (storedProviders.length) {
    try {
      const refs = storedProviders.map((provider) => firestore().collection('users').doc(user.uid).collection('profileSources').doc(provider));
      const docs = await firestore().getAll(...refs);
      const stored = new Map(docs.flatMap((doc, index) => {
        const imported = doc.exists && doc.get('ownerUid') === user.uid ? doc.get('import') as { provider?: unknown; sourceText?: unknown } | undefined : undefined;
        return imported?.provider === storedProviders[index] && typeof imported.sourceText === 'string' && imported.sourceText && imported.sourceText.length <= 14_000 ? [[storedProviders[index], imported.sourceText]] : [];
      }));
      // A provider disconnected in another tab simply drops out of this generation.
      socialSources = socialSources.flatMap((item) => !storedProviders.includes(item.provider) ? [item] : stored.has(item.provider) ? [{ provider: item.provider, sourceText: stored.get(item.provider)! }] : []);
    } catch {
      return NextResponse.json({ error: 'לא הצלחנו לקרוא את החשבונות המחוברים. נסו שוב.' }, { status: 503 });
    }
  }
  if (rawUrls.length > 5 || rawUrls.some((url) => !safePublicUrl(url))) return NextResponse.json({ error: 'אפשר להוסיף עד 5 כתובות ציבוריות (HTTP או HTTPS).' }, { status: 400 });
  const filePart = fileParts[0];
  if (!filePart && !rawUrls.length && !socialSources.length) return NextResponse.json({ error: 'הוסיפו מסמך, חברו GitHub או LinkedIn, או הוסיפו כתובת אתר.' }, { status: 400 });
  if (!isVertexConfigured()) {
    if (process.env.NODE_ENV === 'production') return NextResponse.json({ error: 'Vertex AI לא הוגדר בסביבה הזו.' }, { status: 503 });
    return NextResponse.json({ demo: true, name: '', headline: '', bio: '', skills: [], facts: [], sources: rawUrls });
  }
  // The plan allowance (one generation for a free account, three a month for a paying one) is spent only by a request that
  // is valid and will reach the model; a failed generation gives it back below.
  let reservation: AiReservation;
  let quota;
  try {
    const reserved = await reserveAiProfileUse(user.uid, await getMembershipAccess(user.uid));
    if (!reserved.ok) return NextResponse.json({ code: AI_PROFILE_LIMIT_CODE, error: aiProfileLimitMessage(reserved.quota), quota: reserved.quota }, { status: 402, headers: NO_STORE });
    ({ reservation, quota } = reserved);
  } catch {
    return NextResponse.json({ error: QUOTA_UNAVAILABLE }, { status: 503, headers: NO_STORE });
  }
  const urls = [...new Set(rawUrls.map(url => { const parsed = new URL(url); parsed.hash = ''; return parsed.href; }))];
  const sourceManifest = [
    ...sourceIds.map((id, index) => ({ id: `document:${id}`, attachment: index + 1 })),
    ...urls.map(url => ({ id: url, url })),
    ...socialSources.map(item => ({ id: item.provider, excerpt: item.sourceText })),
  ];
  const allowedSources = new Set(sourceManifest.map(source => source.id));
  const requestId = randomUUID();
  const traceId = request.headers.get('x-cloud-trace-context')?.split('/')[0];
  const trace = traceId && /^[a-f0-9]{32}$/.test(traceId) ? `projects/${process.env.GOOGLE_CLOUD_PROJECT}/traces/${traceId}` : undefined;
  const startedAt = Date.now();
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  let diagnostics: VertexDiagnostics | undefined;
  let linkGuard: 'skipped_pdf' | { removed: number } | undefined;
  const log = (status: string, output?: unknown) => console.info(JSON.stringify({
    severity: status === 'success' ? 'INFO' : 'WARNING', 'logging.googleapis.com/trace': trace,
    event: 'profile_generation', requestId, status, promptVersion: PROFILE_PROMPT_VERSION,
    model: process.env.VERTEX_MODEL_ID || 'gemini-3.8-flash', durationMs: Date.now() - startedAt,
    input: { documents: sourceIds.length, attachmentBytes: fileParts.map(file => Buffer.byteLength(file.data, 'base64')), urls: urls.length, socialProviders: socialSources.map(s => s.provider), sha256: hash({ sourceManifest, files: fileParts }) },
    outputSha256: output ? hash(output) : undefined, linkGuard,
    vertex: diagnostics ? { ...diagnostics, urls: diagnostics.urls.map(item => ({ urlSha256: hash(item.url), status: item.status })) } : undefined,
  }));
  try {
    // A fresh random value per request (hashed to a fixed alphanumeric shape), so a source cannot predict its markers.
    const boundaryToken = createHash('sha256').update(`${randomUUID()}:${requestId}`).digest('hex').slice(0, 32);
    const result = await generateWithVertex(buildSourcePrompt(sourceManifest, boundaryToken), {
      files: fileParts, urls, systemInstruction: profileSystemInstruction,
      responseJsonSchema: profileResponseSchema([...allowedSources]), maxOutputTokens: 16384,
      onDiagnostics: value => { diagnostics = value; },
    });
    const validated = validateProfileDraft(result, allowedSources);
    // Links and e-mail addresses must come from a readable source. A PDF's text is only visible to the model, so its
    // links cannot be checked here; with a PDF attached the check is skipped rather than stripping the member's own links.
    const hasPdf = fileParts.some((file) => file.mimeType === 'application/pdf');
    const grounded = hasPdf ? { draft: validated, removed: 0 } : groundDraftLinks(validated, groundingIndex([
      ...socialSources.map((item) => item.sourceText), ...urls,
      ...fileParts.filter((file) => file.mimeType === 'text/plain').map((file) => Buffer.from(file.data, 'base64').toString('utf8')),
    ]));
    linkGuard = hasPdf ? 'skipped_pdf' : { removed: grounded.removed };
    const draft = grounded.draft;
    const retrieved = new Set((diagnostics?.urls || []).filter(item => item.status === 'URL_RETRIEVAL_STATUS_SUCCESS').map(item => { try { const url = new URL(item.url); url.hash = ''; return url.href; } catch { return ''; } }));
    const unavailableUrls = urls.filter(url => !retrieved.has(url));
    if (urls.length && unavailableUrls.length === urls.length && !fileParts.length && !socialSources.length) throw new Error('No requested URL was retrieved');
    draft.facts = draft.facts.filter(fact => !unavailableUrls.includes(fact.source));
    const response = { ...draft, demo: false, quota, sources: [...allowedSources], generationId: requestId,
      unreadableUrls: unavailableUrls,
      warnings: unavailableUrls.length ? [unreadableUrlsWarning(unavailableUrls)] : [] };
    log('success', response);
    return NextResponse.json(response, { headers: { 'Cache-Control': 'no-store', 'X-Profile-Generation-Id': requestId } });
  } catch {
    log('failed');
    await releaseAiProfileUse(user.uid, reservation).catch(() => console.warn('ai_profile_quota_release_failed'));
    return NextResponse.json({ error: 'לא הצלחנו ליצור טיוטה מאומתת מהמקורות. נסו שוב או הוסיפו מסמך.', generationId: requestId }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
});

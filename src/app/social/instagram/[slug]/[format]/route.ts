import { firestore } from '@/lib/db/firestore';
import { toPublicProject, type ProjectDocument } from '@/lib/db/projects';
import { instagramEnabled } from '@/lib/instagram/config';
import { isInstagramEligible, isProjectSlug, type InstagramProject } from '@/lib/instagram/content';
import { isImageFormat, renderInstagramImage } from '@/lib/instagram/render';
import { errorMessage, logFailure } from '@/lib/observability/failure-log';
import { route } from '@/lib/security/policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const notFound = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });

// GET /social/instagram/<slug>/<post|story>: the JPEG Instagram downloads when a post is created. Outside /api on
// purpose, because robots.txt closes /api and Meta's media fetcher may honour it. 404 while the feature is off and for
// every project that may not be posted.
export const GET = route('instagram.image', {}, async ({ request }) => {
  if (!instagramEnabled()) return notFound();
  const [slug, format] = new URL(request.url).pathname.split('/').slice(-2);
  if (!isProjectSlug(slug) || !isImageFormat(format)) return notFound();
  try {
    const record = (await firestore().collection('projects').doc(slug).get()).data() as ProjectDocument | undefined;
    if (!record || !isInstagramEligible(record)) return notFound();
    const jpeg = await renderInstagramImage(toPublicProject(slug, record) as InstagramProject, format);
    return new Response(new Uint8Array(jpeg), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex' } });
  } catch (error) {
    logFailure('instagram_image_failed', { slug, format, message: errorMessage(error) });
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
});

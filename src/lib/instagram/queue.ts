import 'server-only';
import { firestore } from '@/lib/db/firestore';
import { INSTAGRAM_COLLECTION } from './content';

// One document per project, `instagramPosts/<slug>`: the queue entry and the record of what was posted. It is created
// once (`create`), so a project can never be queued, and so never posted, twice. `nextAt` exists only while work is due.
export { INSTAGRAM_COLLECTION };
export const PUBLISH_DELAY_MS = 10 * 60_000;

export async function enqueueInstagramPost(slug: string, now = Date.now()): Promise<boolean> {
  try {
    await firestore().collection(INSTAGRAM_COLLECTION).doc(slug).create({ state: 'pending', attempts: 0, createdAt: now, nextAt: now + PUBLISH_DELAY_MS, steps: {} });
    return true;
  } catch (error) {
    // ALREADY_EXISTS (gRPC code 6) is the idempotency guard doing its job.
    if ((error as { code?: unknown }).code === 6 || /ALREADY_EXISTS/.test(String((error as Error).message))) return false;
    throw error;
  }
}

import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';
import { toPublicProject, type ProjectDocument } from '@/lib/db/projects';
import { errorMessage, logFailure } from '@/lib/observability/failure-log';
import { accountWriteDenied } from '@/lib/security/marketplace-policy';
import { absoluteUrl } from '@/lib/seo/site';
import { instagramClient, InstagramError, type InstagramClient } from './client';
import type { InstagramCredentials } from './config';
import { buildCaption, buildFirstComment, isBackfillEligible, isInstagramEligible, type InstagramProject } from './content';
import { INSTAGRAM_COLLECTION } from './queue';
import { currentAccessToken } from './token';

const MAX_ATTEMPTS = 5;
const LEASE_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;
// A post announces a *new* project: an entry that waited longer (the feature was off, the scheduler was down) is dropped.
const MAX_AGE_MS = 48 * 60 * 60_000;
const POLL_MS = 3_000;
const POLL_TRIES = 10;

type StepState = { containerId?: string; published?: boolean; mediaId?: string; commented?: boolean };
type Job = { state: string; attempts: number; createdAt: number; backfill?: boolean; scheduledAt?: number; nextAt?: number; leaseUntil?: number; steps?: Record<string, StepState> };
type Step = { name: string; params: (project: InstagramProject) => Record<string, string>; comment?: (project: InstagramProject) => string };

export const imageUrl = (slug: string, format: 'post' | 'story') => absoluteUrl(`/social/instagram/${encodeURIComponent(slug)}/${format}`);

// One entry per thing published for a project, each recorded on its own so a retry repeats only what is missing.
// A Reel would be one more entry (media_type REELS with a video_url).
const STEPS: Step[] = [
  { name: 'post', params: (project) => ({ image_url: imageUrl(project.slug, 'post'), caption: buildCaption(project) }), comment: buildFirstComment },
  { name: 'story', params: (project) => ({ image_url: imageUrl(project.slug, 'story'), media_type: 'STORIES' }) },
];

export type PublishDeps = { client?: InstagramClient; fetcher?: typeof fetch; sleep?: (ms: number) => Promise<unknown>; now?: () => number };
type Outcome = 'done' | 'retry' | 'failed' | 'skipped';
const jobRef = (slug: string) => firestore().collection(INSTAGRAM_COLLECTION).doc(slug);

async function claim(slug: string, now: number): Promise<Job | null> {
  const ref = jobRef(slug);
  return firestore().runTransaction(async (transaction) => {
    const job = (await transaction.get(ref)).data() as Job | undefined;
    if (!job || job.state !== 'pending' || (job.nextAt ?? Infinity) > now || (job.leaseUntil ?? 0) > now) return null;
    const attempts = job.attempts + 1;
    transaction.update(ref, { attempts, leaseUntil: now + LEASE_MS });
    return { ...job, attempts };
  });
}

async function runStep(slug: string, step: Step, state: StepState, project: InstagramProject, client: InstagramClient, sleep: (ms: number) => Promise<unknown>) {
  const save = async (patch: StepState) => {
    Object.assign(state, patch);
    await jobRef(slug).update(Object.fromEntries(Object.entries(patch).map(([key, value]) => [`steps.${step.name}.${key}`, value])));
  };
  if (!state.published) {
    let containerId = state.containerId;
    if (containerId) {
      // A previous run stopped half way: ask Instagram, so a publish whose answer was lost is not repeated.
      const status = await client.containerStatus(containerId);
      if (status === 'PUBLISHED') await save({ published: true });
      else if (status === 'ERROR' || status === 'EXPIRED') containerId = undefined;
    }
    if (!state.published) {
      if (!containerId) {
        containerId = await client.createContainer(step.params(project));
        await save({ containerId });
      }
      for (let attempt = 1; ; attempt++) {
        const status = await client.containerStatus(containerId);
        if (status === 'FINISHED') break;
        if (status !== 'IN_PROGRESS' || attempt >= POLL_TRIES) throw new InstagramError('status', 200, `Container is ${status}`);
        await sleep(POLL_MS);
      }
      const mediaId = await client.publish(containerId);
      await save({ published: true, mediaId });
    }
  }
  if (step.comment && !state.commented) {
    if (state.mediaId) {
      await client.comment(state.mediaId, step.comment(project));
      await save({ commented: true });
    } else logFailure('instagram_comment_skipped', { slug, step: step.name }, 'WARNING');
  }
}

export async function publishInstagramPost(slug: string, credentials: InstagramCredentials, deps: PublishDeps = {}): Promise<Outcome> {
  const now = (deps.now ?? Date.now)();
  const job = await claim(slug, now);
  if (!job) return 'skipped';
  const finish = async (state: 'done' | 'failed' | 'skipped', reason?: string) => {
    await jobRef(slug).update({ state, finishedAt: now, nextAt: FieldValue.delete(), leaseUntil: FieldValue.delete(), ...(reason ? { reason } : {}) });
  };
  const retry = async () => {
    if (job.attempts >= MAX_ATTEMPTS) { await finish('failed', 'attempts'); return 'failed' as const; }
    await jobRef(slug).update({ nextAt: now + Math.min(2 ** job.attempts * 60_000, MAX_BACKOFF_MS), leaseUntil: FieldValue.delete() });
    return 'retry' as const;
  };
  try {
    if (job.attempts > MAX_ATTEMPTS) { await finish('failed', 'attempts'); return 'failed'; }
    // A backfill entry is queued long before it is due, so its age counts from its scheduled time.
    if (now - (job.scheduledAt ?? job.createdAt) > MAX_AGE_MS) { await finish('skipped', 'expired'); return 'skipped'; }
    // Read fresh, not from the public cache: the project may have been closed or changed during the delay.
    const record = (await firestore().collection('projects').doc(slug).get()).data() as (ProjectDocument & { ownerUid?: string }) | undefined;
    if (!record || !(job.backfill === true ? isBackfillEligible(record) : isInstagramEligible(record))) { await finish('skipped', 'ineligible'); return 'skipped'; }
    if (record.ownerUid) {
      const denied = await accountWriteDenied(record.ownerUid);
      if (denied?.status === 503) return await retry();
      if (denied) { await finish('skipped', 'account-restricted'); return 'skipped'; }
    }
    // Only a backfill entry can reach this point with a closed project.
    const project: InstagramProject = { ...toPublicProject(slug, record) as InstagramProject, closed: record.status === 'closed' };
    const client = deps.client ?? instagramClient(credentials);
    const sleep = deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    let failed = false;
    // A failing post (or its comment) does not hold back the story.
    for (const step of STEPS) {
      try {
        await runStep(slug, step, { ...job.steps?.[step.name] }, project, client, sleep);
      } catch (error) {
        failed = true;
        const detail = error instanceof InstagramError ? { stage: error.stage, status: error.status, code: error.code } : {};
        logFailure('instagram_publish_failed', { slug, step: step.name, attempt: job.attempts, ...detail, message: errorMessage(error) }, job.attempts >= MAX_ATTEMPTS ? 'ERROR' : 'WARNING');
      }
    }
    if (failed) return await retry();
    await finish('done');
    return 'done';
  } catch (error) {
    logFailure('instagram_publish_failed', { slug, attempt: job.attempts, message: errorMessage(error) });
    // The lease expires by itself if this write fails too.
    return retry().catch(() => 'retry' as const);
  }
}

/** Sweep of due entries. Single-field query only (no composite index); finished entries drop out because nextAt is removed. */
export async function processDueInstagramPosts(credentials: InstagramCredentials, deps: PublishDeps = {}, limit = 5, budgetMs = 100_000) {
  const clock = deps.now ?? Date.now;
  const started = clock();
  // First, and even with nothing due: this is also what keeps the 60-day token alive.
  const current = { userId: credentials.userId, accessToken: await currentAccessToken(credentials.accessToken, deps.fetcher, started) };
  const snapshot = await firestore().collection(INSTAGRAM_COLLECTION).where('nextAt', '<=', started).orderBy('nextAt').limit(limit).get();
  const counts = { due: snapshot.docs.length, done: 0, retry: 0, failed: 0, skipped: 0 };
  for (const doc of snapshot.docs) {
    if (clock() - started > budgetMs) break;
    counts[await publishInstagramPost(doc.id, current, deps)]++;
  }
  return counts;
}

// Instagram API with Instagram Login (graph.instagram.com): the four calls content publishing needs.
// https://developers.facebook.com/docs/instagram-platform/content-publishing/
import type { InstagramCredentials } from './config.ts';

export const INSTAGRAM_GRAPH_ORIGIN = 'https://graph.instagram.com';
export const INSTAGRAM_API_VERSION = 'v25.0';
const TIMEOUT_MS = 20_000;

export class InstagramError extends Error {
  stage: string; status: number; code: number | undefined;
  constructor(stage: string, status: number, message: string, code?: number) {
    super(message);
    this.name = 'InstagramError';
    this.stage = stage; this.status = status; this.code = code;
  }
}

export type ContainerStatus = 'EXPIRED' | 'ERROR' | 'FINISHED' | 'IN_PROGRESS' | 'PUBLISHED';

export function instagramClient({ userId, accessToken }: InstagramCredentials, fetcher: typeof fetch = fetch) {
  async function call(stage: string, method: 'GET' | 'POST', path: string, params: Record<string, string> = {}) {
    const url = new URL(`${INSTAGRAM_GRAPH_ORIGIN}/${INSTAGRAM_API_VERSION}/${path}`);
    if (method === 'GET') for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    // The token travels in a header, never in a URL that could be logged.
    const response = await fetcher(url.toString(), {
      method, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store',
      headers: { authorization: `Bearer ${accessToken}`, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
      ...(method === 'POST' ? { body: JSON.stringify(params) } : {}),
    });
    const body = await response.json().catch(() => null) as { id?: unknown; status_code?: unknown; error?: { message?: string; code?: number } } | null;
    if (!response.ok || !body || body.error) throw new InstagramError(stage, response.status, body?.error?.message || 'Unexpected response', body?.error?.code);
    return body;
  }
  const idOf = (stage: string, body: { id?: unknown }) => {
    if (typeof body.id !== 'string' || !body.id) throw new InstagramError(stage, 200, 'Response without an id');
    return body.id;
  };
  return {
    createContainer: async (params: Record<string, string>) => idOf('create', await call('create', 'POST', `${userId}/media`, params)),
    containerStatus: async (containerId: string) => (await call('status', 'GET', encodeURIComponent(containerId), { fields: 'status_code' })).status_code as ContainerStatus,
    publish: async (containerId: string) => idOf('publish', await call('publish', 'POST', `${userId}/media_publish`, { creation_id: containerId })),
    comment: async (mediaId: string, message: string) => idOf('comment', await call('comment', 'POST', `${encodeURIComponent(mediaId)}/comments`, { message })),
  };
}
export type InstagramClient = ReturnType<typeof instagramClient>;

// Dark switch of the Instagram auto-post. Pure module. Nothing runs unless INSTAGRAM_AUTOPOST_ENABLED=true AND both
// credentials are present (production injects them from Secret Manager).

export const instagramEnabled = () => process.env.INSTAGRAM_AUTOPOST_ENABLED === 'true';

export type InstagramCredentials = { userId: string; accessToken: string };

export function instagramCredentials(): InstagramCredentials | null {
  if (!instagramEnabled()) return null;
  const userId = process.env.INSTAGRAM_IG_USER_ID?.trim() || '';
  const accessToken = process.env.INSTAGRAM_ACCESS_TOKEN?.trim() || '';
  return /^\d{1,32}$/.test(userId) && accessToken ? { userId, accessToken } : null;
}

import { isSocialProvider, type SocialProvider } from '@/lib/integrations/social-oauth';

// Route handlers receive only the request (see policy.ts), so the provider is read from the path:
// /api/integrations/<provider>/<action>. Static siblings such as /dribbble win over this dynamic segment.
export function providerOf(request: Request): SocialProvider | null {
  const segment = new URL(request.url).pathname.split('/')[3];
  return isSocialProvider(segment) ? segment : null;
}

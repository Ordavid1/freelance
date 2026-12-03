import { SOCIAL_PROVIDERS, socialConfig } from '@/lib/integrations/social-oauth';
import { dribbbleConfig } from '@/lib/integrations/dribbble';

// Daily check that what each integration needs at runtime is actually present in this deployment. Reports names only,
// never values. A deployment that loses an env var or secret mount (a drifted revision, a rotated secret) otherwise stays
// invisible until a visitor's button silently does nothing.

export type IntegrationCheck = { id: string; ok: boolean; missing: string[] };

const present = (name: string) => Boolean(process.env[name]?.trim());

/** Required env names for a group; `when` skips a group that this deployment has switched off on purpose. */
// VERTEX_MODEL_ID is an optional override (the AI client has a default), so it is not required here.
const GROUPS: { id: string; required: string[]; when?: () => boolean }[] = [
  { id: 'vertex_ai', required: ['GOOGLE_CLOUD_PROJECT'] },
  { id: 'firebase_web', required: ['FIREBASE_WEB_API_KEY', 'FIREBASE_AUTH_DOMAIN', 'FIREBASE_WEB_APP_ID'] },
  { id: 'resend', required: ['RESEND_API_KEY'] },
  { id: 'cardcom', required: ['CARDCOM_TERMINAL_NUMBER', 'CARDCOM_API_NAME', 'CARDCOM_API_PASSWORD'], when: () => process.env.BILLING_ENABLED === 'true' },
];

export function checkIntegrations(): IntegrationCheck[] {
  const checks: IntegrationCheck[] = GROUPS.filter((group) => !group.when || group.when()).map((group) => {
    const missing = group.required.filter((name) => !present(name));
    return { id: group.id, ok: missing.length === 0, missing };
  });
  // OAuth providers validate their own config (including the redirect URI shape), so reuse that rather than re-deriving it.
  for (const provider of SOCIAL_PROVIDERS) checks.push({ id: provider, ok: socialConfig(provider) !== null, missing: socialConfig(provider) ? [] : [`${provider.toUpperCase()}_CLIENT_ID/SECRET/REDIRECT_URI`] });
  checks.push({ id: 'dribbble', ok: dribbbleConfig() !== null, missing: dribbbleConfig() ? [] : ['DRIBBBLE_CLIENT_ID/SECRET/REDIRECT_URI'] });
  return checks;
}

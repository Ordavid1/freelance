import 'server-only';
import { mailbox } from '@/lib/support/config';
export function notificationConfig() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = (process.env.PROJECT_NOTIFICATIONS_FROM_EMAIL || process.env.SUPPORT_FROM_EMAIL)?.trim();
  const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://freelance-place.com';
  if (process.env.PROJECT_NOTIFICATIONS_ENABLED !== 'true' || !apiKey || !from || !mailbox(from)) return null;
  const origin = new URL(site).origin;
  if (!origin.startsWith('https://') && process.env.NODE_ENV === 'production') return null;
  return { apiKey, from, origin };
}

/**
 * Resend key and sender for one-off transactional mail (a decision notice, a sign-in or password email): the same sender as the project
 * notifications, but without their daily-digest switch. Null when mail is not configured, so the caller skips the send.
 */
export function transactionalMailConfig(): { apiKey: string; from: string } | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = (process.env.PROJECT_NOTIFICATIONS_FROM_EMAIL || process.env.SUPPORT_FROM_EMAIL)?.trim();
  return apiKey && from && mailbox(from) ? { apiKey, from } : null;
}

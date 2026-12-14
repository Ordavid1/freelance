import 'server-only';
import { Resend } from 'resend';
import { transactionalMailConfig } from '@/lib/notifications/config';
import type { AuthMail } from './auth-mail';

/**
 * Sends one sign-in email through Resend from the site's own sender (the same transport as the project and decision mail).
 * Returns whether the provider accepted it. It never throws and never logs the address or the link: a mail outage must not change
 * what the caller answers (the sign-up and reset answers are the same whether or not a mail went out).
 */
export async function sendAuthMail(to: string, mail: AuthMail): Promise<boolean> {
  const config = transactionalMailConfig();
  if (!config) { console.warn(JSON.stringify({ severity: 'WARNING', event: 'auth_mail_not_configured' })); return false; }
  try {
    const result = await new Resend(config.apiKey).emails.send({ from: config.from, to, subject: mail.subject, text: mail.text, html: mail.html }, { signal: AbortSignal.timeout(15_000) });
    if (result.error || !result.data?.id) throw new Error('DELIVERY_FAILED');
    return true;
  } catch (error) {
    console.warn(JSON.stringify({ severity: 'WARNING', event: 'auth_mail_failed', message: error instanceof Error ? error.name : 'unknown' }));
    return false;
  }
}

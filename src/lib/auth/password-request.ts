import 'server-only';
import { validEmail } from '@/lib/support/config';
import { cleanNamePart } from '@/lib/audience/names';
import { passwordCopy } from './password-copy';

// Parsing of the bodies of the email-and-password routes. Everything here depends only on the request itself, never on the account
// state, so a validation answer cannot reveal whether an address is registered.

export const noStore = { 'Cache-Control': 'no-store' } as const;

export function invalid(error: string, code: string, status = 400) {
  return Response.json({ error, code }, { status, headers: noStore });
}

export const normalizedEmail = (value: unknown): string | null => (typeof value === 'string' && validEmail(value.trim()) ? value.trim().toLowerCase() : null);

export const INVALID_EMAIL = () => invalid(passwordCopy.genericFailure, 'INVALID_EMAIL');
export const WEAK_PASSWORD = () => invalid(passwordCopy.passwordInvalid, 'WEAK_PASSWORD');

export type RegisterBody = { email: string; firstName: string; lastName: string };

/**
 * The validated sign-up fields, or the 400 response to send. The sign-up form carries no password: the person chooses it after proving the
 * mailbox, through the emailed link. A `password` field in the body is therefore refused (never ignored), so no client can believe it set one.
 */
export function parseRegisterBody(body: Record<string, unknown>): { ok: true; value: RegisterBody } | { ok: false; response: Response } {
  const email = normalizedEmail(body.email);
  if (!email) return { ok: false, response: INVALID_EMAIL() };
  if ('password' in body) return { ok: false, response: invalid(passwordCopy.genericFailure, 'PASSWORD_NOT_ACCEPTED') };
  const firstName = cleanNamePart(body.firstName);
  const lastName = cleanNamePart(body.lastName);
  if (!firstName || !lastName) return { ok: false, response: invalid(passwordCopy.genericFailure, 'INVALID_NAME') };
  return { ok: true, value: { email, firstName, lastName } };
}

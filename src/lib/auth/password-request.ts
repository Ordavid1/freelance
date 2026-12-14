import 'server-only';
import { validEmail } from '@/lib/support/config';
import { cleanNamePart } from '@/lib/audience/names';
import { passwordCopy } from './password-copy';
import { checkPassword } from './password-policy';

// Parsing of the bodies of the email-and-password routes. Everything here depends only on the request itself, never on the account
// state, so a validation answer cannot reveal whether an address is registered.

export const noStore = { 'Cache-Control': 'no-store' } as const;

export function invalid(error: string, code: string, status = 400) {
  return Response.json({ error, code }, { status, headers: noStore });
}

export const normalizedEmail = (value: unknown): string | null => (typeof value === 'string' && validEmail(value.trim()) ? value.trim().toLowerCase() : null);

export const INVALID_EMAIL = () => invalid(passwordCopy.genericFailure, 'INVALID_EMAIL');
export const WEAK_PASSWORD = () => invalid(passwordCopy.passwordInvalid, 'WEAK_PASSWORD');

export type RegisterBody = { email: string; password: string; firstName: string; lastName: string };

/** The validated sign-up fields, or the 400 response to send. */
export function parseRegisterBody(body: Record<string, unknown>): { ok: true; value: RegisterBody } | { ok: false; response: Response } {
  const email = normalizedEmail(body.email);
  if (!email) return { ok: false, response: INVALID_EMAIL() };
  if (!checkPassword(body.password).valid) return { ok: false, response: WEAK_PASSWORD() };
  const firstName = cleanNamePart(body.firstName);
  const lastName = cleanNamePart(body.lastName);
  if (!firstName || !lastName) return { ok: false, response: invalid(passwordCopy.genericFailure, 'INVALID_NAME') };
  return { ok: true, value: { email, password: body.password as string, firstName, lastName } };
}

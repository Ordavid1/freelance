// The password rules, shared by the sign-up and reset forms (live rule list) and by the server routes that create or reset a password.
// Identity Platform enforces the same policy on its side (infra); this module is the one definition the app itself uses.
//
// ASCII classes on purpose: they are the intersection of what any policy implementation counts, so a password this module accepts is
// never rejected later for a class it thought it had. Any character outside A-Z, a-z and 0-9 (a Hebrew letter included) counts as a symbol.
// Pure: no server-only imports, loaded by client components and by the server.

export const PASSWORD_MIN_LENGTH = 10;
/** Upper bound against absurd inputs; far above any real password and below Firebase's own 4096. */
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordRuleId = 'length' | 'lowercase' | 'uppercase' | 'digit' | 'symbol';

export type PasswordRule = { id: PasswordRuleId; test: (password: string) => boolean };

/** The four displayed rules plus the length rule, in display order. Labels live in password-copy.ts. */
export const PASSWORD_RULES: readonly PasswordRule[] = [
  { id: 'length', test: (password) => password.length >= PASSWORD_MIN_LENGTH },
  { id: 'lowercase', test: (password) => /[a-z]/.test(password) },
  { id: 'uppercase', test: (password) => /[A-Z]/.test(password) },
  { id: 'digit', test: (password) => /[0-9]/.test(password) },
  { id: 'symbol', test: (password) => /[^A-Za-z0-9]/.test(password) },
];

export type PasswordCheck = { valid: boolean; rules: Record<PasswordRuleId, boolean>; tooLong: boolean };

export function checkPassword(password: unknown): PasswordCheck {
  const value = typeof password === 'string' ? password : '';
  const rules = Object.fromEntries(PASSWORD_RULES.map((rule) => [rule.id, rule.test(value)])) as Record<PasswordRuleId, boolean>;
  const tooLong = value.length > PASSWORD_MAX_LENGTH;
  return { valid: typeof password === 'string' && !tooLong && PASSWORD_RULES.every((rule) => rules[rule.id]), rules, tooLong };
}

export const isValidPassword = (password: unknown): password is string => checkPassword(password).valid;

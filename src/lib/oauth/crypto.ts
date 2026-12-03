import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Primitives of the MCP authorization server (src/lib/oauth). Tokens and codes are random 256-bit values shown to the
// client once; only their SHA-256 is stored, so a leaked database cannot be replayed against /mcp.

export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
/** 128 random bits as hex: ids of pending authorization requests and grants (not secrets, but unguessable). */
export const randomId = () => randomBytes(16).toString('hex');

/** Shape of every token, code and request id this server issues; anything else is refused before a database read. */
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{32,128}$/;
export const REQUEST_ID_SHAPE = /^[0-9a-f]{32}$/;

// RFC 7636: the verifier is 43-128 unreserved characters; the S256 challenge is base64url(SHA-256(verifier)), 43 characters.
const VERIFIER_SHAPE = /^[A-Za-z0-9\-._~]{43,128}$/;
const CHALLENGE_SHAPE = /^[A-Za-z0-9_-]{43}$/;
export const isCodeChallenge = (value: unknown): value is string => typeof value === 'string' && CHALLENGE_SHAPE.test(value);

/** PKCE S256 check, constant time. `plain` does not exist here. */
export function pkceMatches(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== 'string' || !VERIFIER_SHAPE.test(verifier)) return false;
  const expected = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const actual = Buffer.from(challenge);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// The identity written to request logs: HMAC-SHA-256 of the uid under a secret salt, cut to 16 hex characters. A usage board
// can count distinct users from it; it cannot be turned back into a uid, an email or an account without the salt and the
// user list. MCP_LOG_SALT should be set to a private random value in production; the fallback keeps the log line working
// (and still hides the raw uid) when it is not.
const FALLBACK_SALT = 'freelance-place:mcp-log:v1';
export function loggedUserId(uid: string): string {
  const salt = process.env.MCP_LOG_SALT?.trim() || FALLBACK_SALT;
  return createHmac('sha256', salt).update(uid).digest('hex').slice(0, 16);
}

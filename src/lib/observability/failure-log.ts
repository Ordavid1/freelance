// One structured line per failure. Cloud Run parses a JSON line on stdout/stderr into a log entry, using `severity` as the
// entry's level and every other key as jsonPayload, so a log-based alert can match `severity>=ERROR AND jsonPayload.event:*`.
//
// Conventions that keep these lines safe to alert on and to keep:
//  - `event` is a stable snake_case name for the failure (`integration_oauth_failed`), never a sentence.
//  - Fields are short scalars: a provider id, a stage, an HTTP status. Never a request body, query string, token or code.
//  - ERROR means "the platform or a provider is broken, someone should look" and pages the owner. A visitor's own doing
//    (denied consent, expired state) is a WARNING, so it is visible in the logs but does not alert.

export type LogValue = string | number | boolean | null | undefined;
export type LogSeverity = 'ERROR' | 'WARNING';

const MAX_FIELD_LENGTH = 200;

// Error text can echo what a provider or a library was handed. Redact the usual secret shapes before it is persisted
// in logs and forwarded by alerts; messages are the one free-text field, so they get this pass on top of truncation.
const REDACTIONS: [RegExp, string][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]'],
  [/\b((?:access_|refresh_|id_)?token|code|secret|client_secret|password|api[_-]?key|authorization)(["'\s]*[:=]["'\s]*)[^\s"'&,;]+/gi, '$1$2[redacted]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[redacted-jwt]'],
  [/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]'],
];

export function redactSecrets(text: string): string {
  return REDACTIONS.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), text);
}

export function errorMessage(error: unknown): string {
  return redactSecrets(String((error as { message?: unknown } | null)?.message ?? error)).slice(0, MAX_FIELD_LENGTH);
}

export function logFailure(event: string, fields: Record<string, LogValue> = {}, severity: LogSeverity = 'ERROR'): void {
  const line: Record<string, unknown> = { severity, event };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || key === 'severity' || key === 'event') continue;
    line[key] = typeof value === 'string' ? value.slice(0, MAX_FIELD_LENGTH) : value;
  }
  (severity === 'ERROR' ? console.error : console.warn)(JSON.stringify(line));
}

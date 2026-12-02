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

export function errorMessage(error: unknown): string {
  return String((error as { message?: unknown } | null)?.message ?? error).slice(0, MAX_FIELD_LENGTH);
}

export function logFailure(event: string, fields: Record<string, LogValue> = {}, severity: LogSeverity = 'ERROR'): void {
  const line: Record<string, unknown> = { severity, event };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || key === 'severity' || key === 'event') continue;
    line[key] = typeof value === 'string' ? value.slice(0, MAX_FIELD_LENGTH) : value;
  }
  (severity === 'ERROR' ? console.error : console.warn)(JSON.stringify(line));
}

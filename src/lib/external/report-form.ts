// Pure logic of the report dialog: validation that mirrors the server limits, the request, and the focus-trap arithmetic.
// No React here so the tests drive it directly.
import { DIALOG_COPY } from '@/components/external-opportunities-copy';
import { humanCheckHeaders } from '@/lib/security/human-token-client';

export const REPORT_LIMITS = { messageMin: 10, messageMax: 1000, contactMax: 200 };
export type ReportKind = 'removal' | 'claim' | 'correction';
export type ReportValues = { kind: ReportKind; message: string; contact: string; website: string };
export type ReportResult =
  | { ok: true }
  | { ok: false; reason: 'validation' | 'rate-limited' | 'human-check' | 'invalid' | 'unavailable' | 'network'; message: string };

const E = DIALOG_COPY.errors;

export function validateReport(values: ReportValues): { ok: true } | { ok: false; field: 'message' | 'contact'; message: string } {
  // The server trims before counting, so the form does the same.
  const length = [...values.message.trim()].length;
  if (length < REPORT_LIMITS.messageMin) return { ok: false, field: 'message', message: E.messageShort };
  if (length > REPORT_LIMITS.messageMax) return { ok: false, field: 'message', message: E.messageLong };
  if ([...values.contact.trim()].length > REPORT_LIMITS.contactMax) return { ok: false, field: 'contact', message: E.contactLong };
  return { ok: true };
}

const fail = (reason: Extract<ReportResult, { ok: false }>['reason'], message: string): ReportResult => ({ ok: false, reason, message });

export async function sendReport(
  slug: string,
  values: ReportValues,
  deps: { fetch?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
): Promise<ReportResult> {
  const checked = validateReport(values);
  if (!checked.ok) return fail('validation', checked.message);
  const doFetch = deps.fetch ?? globalThis.fetch;
  const getHeaders = deps.headers ?? (() => humanCheckHeaders('external_report'));
  const contact = values.contact.trim();
  try {
    const response = await doFetch('/api/external/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await getHeaders()) },
      // The honeypot goes as typed (empty for a person): a filled one is rejected by the server instead of being accepted.
      body: JSON.stringify({ slug, kind: values.kind, message: values.message.trim(), ...(contact ? { contact } : {}), website: values.website }),
    });
    // Every 200 is the same result, whether or not the slug exists (the server answers alike).
    if (response.status === 200) return { ok: true };
    let code = '';
    try { code = String(((await response.json()) as { code?: unknown })?.code ?? ''); } catch { /* no body */ }
    if (response.status === 429) return fail('rate-limited', E.rateLimited);
    if (code.startsWith('HUMAN_CHECK')) return fail('human-check', E.humanCheck);
    if (response.status === 400) return fail('invalid', E.invalid);
    return fail('unavailable', E.unavailable);
  } catch {
    return fail('network', E.network);
  }
}

/**
 * Where Tab should go inside a dialog with `count` focusable elements: the index to focus, or null to let the browser move on
 * (focus is somewhere in the middle). `current` is -1 when focus is outside the list (e.g. on the heading).
 */
export function trapTabTarget(current: number, count: number, shift: boolean): number | null {
  if (count <= 0) return null;
  if (shift) return current <= 0 ? count - 1 : null;
  return current === -1 || current >= count - 1 ? 0 : null;
}

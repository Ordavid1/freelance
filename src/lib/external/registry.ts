// Adapter registry and licence checks (plan 6.2): a source cannot be added without evidence,
// a fresh review date, and (where the deny-list says so) a valid owner approval.
import type { SourceAdapter, SourceApproval } from './licence.ts';
import { hostPolicy, normaliseHost } from './policy.ts';
import { adapter as drushimavodot } from './sources/drushimavodot.ts';

const DAY_MS = 86_400_000;
const MAX_EVIDENCE_AGE_DAYS = 90;
const MAX_APPROVAL_DAYS = 90;

export const ADAPTERS: readonly SourceAdapter[] = [drushimavodot];

export function getAdapter(id: string): SourceAdapter | undefined {
  return ADAPTERS.find((a) => a.id === id);
}

function parseDay(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
}

function approvalValid(a: SourceApproval | undefined, now: number): boolean {
  if (!a) return false;
  if (![a.by, a.on, a.ref, a.expiresOn].every((v) => typeof v === 'string' && v.trim() !== '')) return false;
  const on = parseDay(a.on);
  const expires = parseDay(a.expiresOn);
  if (on === null || expires === null) return false;
  if (expires <= now) return false;
  return expires - on <= MAX_APPROVAL_DAYS * DAY_MS && expires > on;
}

/** Problems with one adapter, as stable codes; empty means it passes. */
export function validateAdapter(adapter: SourceAdapter, { now }: { now: number }): string[] {
  const problems: string[] = [];
  const l = adapter.licence;

  if (typeof l.evidenceUrl !== 'string' || l.evidenceUrl.trim() === '') problems.push('evidence-url-missing');
  else if (!/^https:\/\//i.test(l.evidenceUrl.trim())) problems.push('evidence-url-not-https');

  const checked = parseDay(l.checkedOn);
  if (l.checkedOn === undefined || l.checkedOn === null || l.checkedOn === '') problems.push('checked-on-missing');
  else if (checked === null) problems.push('checked-on-invalid');
  else if (checked > now) problems.push('checked-on-in-future');
  else if (now - checked > MAX_EVIDENCE_AGE_DAYS * DAY_MS) problems.push('checked-on-stale');

  const approvalOk = l.basis === 'owner-approved-minimal' && approvalValid(l.approval, now);
  if (l.basis === 'owner-approved-minimal' && !l.approval) problems.push('owner-approved-without-approval');
  else if (l.approval && !approvalValid(l.approval, now)) problems.push('approval-invalid');

  if (l.basis === 'vendor-licence' && !l.originalSource) problems.push('vendor-licence-without-original-source');

  if (!(l.minIntervalMinutes >= 1)) problems.push('min-interval-too-small');

  const hosts = Array.isArray(adapter.hosts) ? adapter.hosts : [];
  if (hosts.length === 0) problems.push('hosts-empty');
  for (const h of hosts) {
    const plain = typeof h === 'string' && normaliseHost(h) === h && !h.includes('://');
    if (!plain) {
      problems.push(`host-not-plain:${String(h)}`);
      continue;
    }
    const policy = hostPolicy(h);
    if (policy === 'blocked') problems.push(`host-blocked:${h}`);
    else if (policy === 'approval-required' && !approvalOk) problems.push(`host-approval-required:${h}`);
  }

  return problems;
}

/** Problems across a registry, each prefixed with the adapter id; includes duplicate ids. */
export function validateRegistry(adapters: readonly SourceAdapter[], { now }: { now: number }): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const adapter of adapters) {
    if (seen.has(adapter.id)) problems.push(`${adapter.id}: duplicate-adapter-id`);
    seen.add(adapter.id);
    for (const p of validateAdapter(adapter, { now })) problems.push(`${adapter.id}: ${p}`);
  }
  return problems;
}

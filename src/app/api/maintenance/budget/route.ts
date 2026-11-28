import { exceedsBudgetCutoff, parseBudgetAlert } from '@/lib/security/budget-alert';
import { route } from '@/lib/security/policy';
import { BUDGET_STOPPED_FEATURES, disableFeature } from '@/lib/security/runtime-switch';
import type { RuntimeFeature } from '@/lib/security/runtime-switch';

export const runtime = 'nodejs';

const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });

// Pub/Sub push endpoint for Cloud Billing budget notifications (infra/terraform/budget-guard.tf). The policy layer
// verifies the push subscription's OIDC token (BUDGET_ALERT_PUSH_EMAIL). When the budget crosses BUDGET_AI_CUTOFF
// (default 100%) every feature in BUDGET_STOPPED_FEATURES is switched off through runtimeSwitches/<feature>: today
// generative AI and the MCP server. The record in src/lib/security/runtime-switch.ts says which features the budget
// stops and why. Turning one back on is a manual, documented step (docs/security-operations.md); nothing here ever
// re-enables a feature.
//
// Status codes are Pub/Sub's retry signal: 2xx acknowledges, anything else is redelivered. A notification that
// cannot be parsed will never parse, so it is acknowledged. Every feature is attempted even when one fails; if any
// switch write fails the answer is 503 so the notification is redelivered, and disableFeature is idempotent, so the
// redelivery only writes the switches that are still on.
export const POST = route('maintenance.budget', { body: { type: 'json', maxBytes: 65_536 } }, async ({ body }) => {
  const parsed = parseBudgetAlert(body);
  if (!parsed.ok) {
    console.warn(JSON.stringify({ event: 'budget_alert_ignored', severity: 'WARNING', reason: 'unparseable' }));
    return json({ ignored: true });
  }
  const { alert } = parsed;
  if (!exceedsBudgetCutoff(alert)) return json({ ok: true, action: 'none' });
  const details = { threshold: alert.threshold!, ...(alert.budgetName ? { budget: alert.budgetName } : {}) };
  const features: { feature: RuntimeFeature; changed: boolean }[] = [];
  const failed: RuntimeFeature[] = [];
  for (const feature of BUDGET_STOPPED_FEATURES) {
    try {
      const { changed } = await disableFeature(feature, 'budget', details);
      console.error(JSON.stringify({ event: 'budget_kill_switch', severity: 'CRITICAL', feature, threshold: alert.threshold, changed }));
      features.push({ feature, changed });
    } catch {
      console.error(JSON.stringify({ event: 'budget_kill_switch_failed', severity: 'CRITICAL', feature, threshold: alert.threshold }));
      failed.push(feature);
    }
  }
  if (failed.length > 0) return json({ error: 'SWITCH_UNAVAILABLE', failed }, 503);
  return json({ ok: true, action: 'disabled', features });
});

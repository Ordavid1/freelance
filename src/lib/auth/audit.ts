import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { firestore } from '@/lib/db/firestore';

export type PasswordAuditAction =
  | 'auth.password.registered'
  | 'auth.password.verification_sent'
  | 'auth.password.merge_mail_sent'
  | 'auth.password.reset_mail_sent'
  | 'auth.password.reset'
  | 'auth.password.added'
  | 'auth.password.changed';

/**
 * One `securityAuditEvents` record per password event (sign-up, mail sent, reset, add, change). The record holds the uid and the action
 * only, never the email address or any token. Best effort: an audit write failure is logged and never changes the answer.
 */
export async function auditPasswordEvent(action: PasswordAuditAction, uid: string): Promise<void> {
  try {
    await firestore().collection('securityAuditEvents').add({ actorUid: uid, action, createdAt: FieldValue.serverTimestamp() });
  } catch {
    console.warn(JSON.stringify({ severity: 'WARNING', event: 'auth_audit_failed', action }));
  }
}

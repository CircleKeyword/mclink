import { all, run } from '../db.js';

export interface AuditRow {
  id: number;
  actor_id: number | null;
  action: string;
  target: string | null;
  detail: string | null;
  created_at: string;
}

export function audit(actorId: number | null, action: string, target?: string, detail?: unknown): void {
  try {
    run(
      'INSERT INTO audit_log (actor_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)',
      actorId,
      action,
      target ?? null,
      detail === undefined ? null : JSON.stringify(detail).slice(0, 4000),
      new Date().toISOString(),
    );
  } catch {
    /* 审计日志失败不影响主流程 */
  }
}

export function listAudit(limit = 50): AuditRow[] {
  return all<AuditRow>('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?', limit);
}

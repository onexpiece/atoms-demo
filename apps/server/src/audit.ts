import type { Db } from './db.js';

export async function recordAudit(
  db: Db,
  entry: {
    adminId: number;
    action: string;
    targetType: string;
    targetId: string;
    before: unknown;
    after: unknown;
    ip: string;
  }
): Promise<void> {
  await db.withAdmin((c) =>
    c.query(
      `INSERT INTO admin_audit(admin_id, action, target_type, target_id, before, after, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        entry.adminId,
        entry.action,
        entry.targetType,
        entry.targetId,
        entry.before === null ? null : JSON.stringify(entry.before),
        entry.after === null ? null : JSON.stringify(entry.after),
        entry.ip
      ]
    )
  );
}
import type Database from "better-sqlite3";

type CaseAction = "case_created" | "round_added" | "demo_loaded" | "document_uploaded" | "document_downloaded" |
  "analysis_completed" | "analysis_failed" | "analysis_unavailable";

interface CaseAuditEntry {
  id: number;
  action: string;
  actorUserId: string | null;
  timestamp: string;
}

export function recordCaseAction(db: Database.Database, caseId: string, actorUserId: string, action: CaseAction) {
  db.prepare(`
    INSERT INTO audit_logs (case_id, actor_user_id, action)
    SELECT id, @actorUserId, @action FROM cases WHERE id = @caseId AND user_id = @actorUserId
  `).run({ caseId, actorUserId, action });
}

export function readCaseAuditPage(db: Database.Database, caseId: string, limit: number, before?: number) {
  const entries = db.prepare<{ caseId: string; before?: number; pageSize: number }, CaseAuditEntry>(`
    SELECT id, action, actor_user_id AS actorUserId, created_at AS timestamp
    FROM audit_logs WHERE case_id = @caseId ${before === undefined ? "" : "AND id < @before"}
    ORDER BY id DESC LIMIT @pageSize
  `).all({ caseId, before, pageSize: limit + 1 });
  const hasMore = entries.length > limit;
  if (hasMore) entries.pop();
  return { entries, nextCursor: hasMore ? entries[entries.length - 1].id : null };
}

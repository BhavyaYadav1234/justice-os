import type Database from "better-sqlite3";

type CaseAction = "case_created" | "case_exported" | "round_added" | "demo_loaded" | "document_uploaded" | "document_downloaded" |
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

export function readCaseAuditPage(db: Database.Database, caseId: string, actor: string, limit: number, before?: number) {
  const entries = db.prepare<{ caseId: string; actor: string; before?: number; pageSize: number }, CaseAuditEntry>(`
    SELECT a.id, a.action, a.actor_user_id AS actorUserId, a.created_at AS timestamp
    FROM audit_logs a JOIN cases c ON c.id = a.case_id
    WHERE c.id = @caseId AND c.user_id = @actor ${before === undefined ? "" : "AND a.id < @before"}
    ORDER BY a.id DESC LIMIT @pageSize
  `).all({ caseId, actor, before, pageSize: limit + 1 });
  const hasMore = entries.length > limit;
  if (hasMore) entries.pop();
  return { entries, nextCursor: hasMore ? entries[entries.length - 1].id : null };
}

import type Database from "better-sqlite3";

type CaseAction = "case_created" | "demo_loaded" | "document_uploaded" | "document_downloaded" |
  "analysis_completed" | "analysis_failed" | "analysis_unavailable";

export function recordCaseAction(db: Database.Database, caseId: string, action: CaseAction) {
  db.prepare("INSERT INTO audit_logs (case_id, action) VALUES (?, ?)").run(caseId, action);
}

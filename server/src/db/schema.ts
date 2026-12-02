import type Database from "better-sqlite3";

export function initializeSchema(db: Database.Database): void {
  db.pragma("foreign_keys = ON");

  db.transaction(() => {
    db.exec(`
    CREATE TABLE IF NOT EXISTS rate_limit_windows (
      scope TEXT NOT NULL,
      client_key TEXT NOT NULL,
      hits INTEGER NOT NULL CHECK (hits >= 0),
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (scope, client_key)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS rate_limit_expiry ON rate_limit_windows(expires_at);

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY NOT NULL,
      email TEXT NOT NULL UNIQUE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS otp_challenges (
      email TEXT PRIMARY KEY NOT NULL,
      id TEXT NOT NULL UNIQUE,
      code_hash BLOB NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
      used INTEGER NOT NULL DEFAULT 0 CHECK (used IN (0, 1))
    ) STRICT;

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS cases (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT REFERENCES users(id),
      category TEXT NOT NULL,
      institution TEXT NOT NULL,
      claim_amount_paise INTEGER NOT NULL CHECK (claim_amount_paise >= 0),
      disputed_amount_paise INTEGER CHECK (disputed_amount_paise >= 0),
      desired_outcome TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 0 CHECK (is_synthetic IN (0, 1)),
      requires_human_review INTEGER NOT NULL DEFAULT 1 CHECK (requires_human_review IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;

    CREATE TABLE IF NOT EXISTS rejection_rounds (
      id INTEGER PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      round_number INTEGER NOT NULL CHECK (round_number > 0),
      rejection_date TEXT NOT NULL,
      corrective_action TEXT,
      corrective_evidence_submitted_at TEXT,
      UNIQUE (case_id, round_number),
      UNIQUE (case_id, id)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      rejection_round_id INTEGER,
      kind TEXT NOT NULL,
      filename TEXT NOT NULL,
      page_count INTEGER CHECK (page_count > 0),
      storage_path TEXT,
      uploaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (case_id, id),
      FOREIGN KEY (case_id, rejection_round_id)
        REFERENCES rejection_rounds(case_id, id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS objections (
      id INTEGER PRIMARY KEY,
      case_id TEXT NOT NULL,
      rejection_round_id INTEGER NOT NULL,
      objection_key TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      addressed_at TEXT,
      rule_verification TEXT NOT NULL DEFAULT 'Verification required',
      UNIQUE (case_id, id),
      FOREIGN KEY (case_id, rejection_round_id)
        REFERENCES rejection_rounds(case_id, id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS evidence_mappings (
      id INTEGER PRIMARY KEY,
      case_id TEXT NOT NULL,
      objection_id INTEGER NOT NULL,
      document_id INTEGER NOT NULL,
      page_number INTEGER NOT NULL CHECK (page_number > 0),
      extract TEXT NOT NULL,
      FOREIGN KEY (case_id, objection_id)
        REFERENCES objections(case_id, id) ON DELETE CASCADE,
      FOREIGN KEY (case_id, document_id)
        REFERENCES documents(case_id, id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS objection_citations (
      case_id TEXT NOT NULL,
      objection_id INTEGER NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('notice', 'policy')),
      document_id INTEGER NOT NULL,
      page_number INTEGER NOT NULL CHECK (page_number > 0),
      extract TEXT NOT NULL,
      PRIMARY KEY (case_id, objection_id, role),
      FOREIGN KEY (case_id, objection_id) REFERENCES objections(case_id, id) ON DELETE CASCADE,
      FOREIGN KEY (case_id, document_id) REFERENCES documents(case_id, id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT;

    CREATE INDEX IF NOT EXISTS audit_logs_by_case ON audit_logs (case_id, id);

    CREATE INDEX IF NOT EXISTS documents_by_round
      ON documents (case_id, rejection_round_id);
    CREATE INDEX IF NOT EXISTS objections_by_round
      ON objections (case_id, rejection_round_id);
    CREATE INDEX IF NOT EXISTS objections_for_replay
      ON objections (case_id, objection_key, rejection_round_id);
    CREATE INDEX IF NOT EXISTS evidence_by_objection
      ON evidence_mappings (case_id, objection_id);
    CREATE INDEX IF NOT EXISTS evidence_by_document
      ON evidence_mappings (case_id, document_id);
    `);
    if (!db.prepare("SELECT 1 FROM pragma_table_info('cases') WHERE name = 'user_id'").get()) {
      db.exec("ALTER TABLE cases ADD COLUMN user_id TEXT REFERENCES users(id)");
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('audit_logs') WHERE name = 'actor_user_id'").get()) {
      db.exec("ALTER TABLE audit_logs ADD COLUMN actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL");
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('documents') WHERE name = 'page_count'").get()) {
      db.exec("ALTER TABLE documents ADD COLUMN page_count INTEGER CHECK (page_count > 0)");
    }
  }).immediate();
}

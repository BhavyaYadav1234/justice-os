import type Database from "better-sqlite3";

const caseColumns = `(
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id),
      category TEXT NOT NULL,
      institution TEXT NOT NULL,
      claim_amount_paise INTEGER NOT NULL CHECK (claim_amount_paise >= 0),
      disputed_amount_paise INTEGER CHECK (disputed_amount_paise >= 0),
      approved_amount_paise INTEGER CHECK (approved_amount_paise >= 0),
      desired_outcome TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 0 CHECK (is_synthetic IN (0, 1)),
      requires_human_review INTEGER NOT NULL DEFAULT 1 CHECK (requires_human_review IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT`;

export const quarantineUserId = "legacy-case-quarantine";
const quarantineEmail = "legacy-case-quarantine@judge.invalid";

export function initializeSchema(db: Database.Database): void {
  const rebuildCases = Boolean(db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'cases'",
  ).get()) && !db.prepare(`SELECT 1 FROM pragma_table_info('cases') WHERE name = 'user_id' AND "notnull" = 1`).get();

  const migrate = db.transaction(() => {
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
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT
    ) STRICT;

    DROP TABLE IF EXISTS otp_challenges;

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS cases ${caseColumns};

    CREATE TABLE IF NOT EXISTS rejection_rounds (
      id INTEGER PRIMARY KEY,
      case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
      round_number INTEGER NOT NULL CHECK (round_number > 0),
      rejection_date TEXT NOT NULL,
      corrective_action TEXT,
      corrective_evidence_submitted_at TEXT,
      upload_request_id TEXT,
      upload_digest TEXT,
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

    CREATE TABLE IF NOT EXISTS document_pages (
      case_id TEXT NOT NULL,
      document_id INTEGER NOT NULL,
      page_number INTEGER NOT NULL CHECK (page_number > 0),
      text TEXT NOT NULL,
      PRIMARY KEY (case_id, document_id, page_number),
      FOREIGN KEY (case_id, document_id) REFERENCES documents(case_id, id) ON DELETE CASCADE
    ) STRICT;

    CREATE TABLE IF NOT EXISTS round_results (
      case_id TEXT NOT NULL,
      round_id INTEGER NOT NULL,
      result_json TEXT NOT NULL CHECK (json_valid(result_json)),
      PRIMARY KEY (case_id, round_id),
      FOREIGN KEY (case_id, round_id) REFERENCES rejection_rounds(case_id, id) ON DELETE CASCADE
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
    if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'password_hash'").get()) {
      db.exec("ALTER TABLE users ADD COLUMN password_hash TEXT");
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('cases') WHERE name = 'user_id'").get()) {
      db.exec("ALTER TABLE cases ADD COLUMN user_id TEXT REFERENCES users(id)");
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('cases') WHERE name = 'approved_amount_paise'").get()) {
      db.exec("ALTER TABLE cases ADD COLUMN approved_amount_paise INTEGER CHECK (approved_amount_paise >= 0)");
    }
    if (rebuildCases) {
      if (db.prepare("SELECT 1 FROM cases WHERE user_id IS NULL LIMIT 1").get()) {
        db.prepare(`
          INSERT INTO users (id, email) VALUES (?, ?) ON CONFLICT(id) DO NOTHING
        `).run(quarantineUserId, quarantineEmail);
        if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND email = ? AND password_hash IS NULL")
          .get(quarantineUserId, quarantineEmail)) {
          throw new Error("Reserved case quarantine identity is unavailable.");
        }
      }
      db.exec(`CREATE TABLE cases_owned ${caseColumns}`);
      db.prepare(`
        INSERT INTO cases_owned (id, user_id, category, institution, claim_amount_paise, disputed_amount_paise,
          approved_amount_paise, desired_outcome, is_synthetic, requires_human_review, created_at)
        SELECT id, COALESCE(user_id, ?), category, institution, claim_amount_paise, disputed_amount_paise,
          approved_amount_paise, desired_outcome, is_synthetic, requires_human_review, created_at FROM cases
      `).run(quarantineUserId);
      db.exec("DROP TABLE cases; ALTER TABLE cases_owned RENAME TO cases;");
    }
    db.exec("CREATE INDEX IF NOT EXISTS owned_cases_by_creation ON cases (user_id, created_at DESC, id DESC)");
    if (!db.prepare("SELECT 1 FROM pragma_table_info('audit_logs') WHERE name = 'actor_user_id'").get()) {
      db.exec("ALTER TABLE audit_logs ADD COLUMN actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL");
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('rejection_rounds') WHERE name = 'upload_request_id'").get()) {
      db.exec("ALTER TABLE rejection_rounds ADD COLUMN upload_request_id TEXT");
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('rejection_rounds') WHERE name = 'upload_digest'").get()) {
      db.exec("ALTER TABLE rejection_rounds ADD COLUMN upload_digest TEXT");
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS rejection_round_upload_request
      ON rejection_rounds (case_id, upload_request_id) WHERE upload_request_id IS NOT NULL
    `);
    if (!db.prepare("SELECT 1 FROM pragma_table_info('documents') WHERE name = 'page_count'").get()) {
      db.exec("ALTER TABLE documents ADD COLUMN page_count INTEGER CHECK (page_count > 0)");
    }
    if (rebuildCases && db.prepare("PRAGMA foreign_key_check").get()) {
      throw new Error("Case ownership migration would leave invalid foreign keys.");
    }
  });

  // Replacing the parent table must leave its existing child rows in place.
  db.pragma(rebuildCases ? "foreign_keys = OFF" : "foreign_keys = ON");
  try {
    migrate.immediate();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

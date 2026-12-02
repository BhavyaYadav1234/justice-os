import type Database from "better-sqlite3";
import type { Store } from "express-rate-limit";

export function rateLimitStore(db: Database.Database, prefix: string): Store {
  let windowMs = 0;
  let cleanAfter = 0;
  const hit = db.prepare<{ scope: string; key: string; now: number; expires: number }, { hits: number; expires_at: number }>(`
    INSERT INTO rate_limit_windows (scope, client_key, hits, expires_at) VALUES (@scope, @key, 1, @expires)
    ON CONFLICT (scope, client_key) DO UPDATE SET
      hits = CASE WHEN expires_at <= @now THEN 1 ELSE hits + 1 END,
      expires_at = CASE WHEN expires_at <= @now THEN @expires ELSE expires_at END
    RETURNING hits, expires_at
  `);
  const prune = db.prepare(`
    DELETE FROM rate_limit_windows WHERE rowid IN (
      SELECT rowid FROM rate_limit_windows WHERE expires_at <= ? LIMIT 500
    )
  `);
  return {
    prefix,
    init(options) { windowMs = options.windowMs; },
    increment(key) {
      const now = Date.now();
      if (now >= cleanAfter) {
        prune.run(now);
        cleanAfter = now + 60_000;
      }
      const row = hit.get({ scope: prefix, key, now, expires: now + windowMs });
      if (!row) throw new Error("Unable to record request limit");
      return { totalHits: row.hits, resetTime: new Date(row.expires_at) };
    },
    decrement(key) {
      db.prepare(`
        UPDATE rate_limit_windows SET hits = max(0, hits - 1) WHERE scope = ? AND client_key = ?
      `).run(prefix, key);
    },
    resetKey(key) {
      db.prepare("DELETE FROM rate_limit_windows WHERE scope = ? AND client_key = ?").run(prefix, key);
    },
  };
}

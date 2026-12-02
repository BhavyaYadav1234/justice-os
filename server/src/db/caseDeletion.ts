import type Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readdirSync, renameSync, rmSync } from "node:fs";
import { resolve } from "node:path";

import { isCaseFile, safeCaseId } from "../security/caseStorage.js";

function missing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function exists(path: string) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

export function createCaseDeletion(db: Database.Database, uploadsDirectory: string) {
  const namespace = db.memory ? randomUUID()
    : createHash("sha256").update(resolve(db.name)).digest("hex").slice(0, 24);
  const prefix = `.delete-${namespace}-`;
  const findCase = db.prepare("SELECT 1 FROM cases WHERE id = ?");
  let retry: ReturnType<typeof setTimeout> | undefined;

  function scheduleRecovery() {
    if (retry) return;
    retry = setTimeout(() => {
      retry = undefined;
      recover();
    }, 30_000);
    retry.unref();
  }

  const recoverEntry = db.transaction((caseId: string, staging: string) => {
    if (!exists(staging)) return;
    if (findCase.get(caseId)) {
      const live = resolve(uploadsDirectory, caseId);
      if (exists(live)) throw new Error("Case files already exist at the recovery destination");
      renameSync(staging, live);
    } else {
      rmSync(staging, { recursive: true, force: true });
    }
  });

  function recover() {
    let entries: string[];
    try {
      entries = readdirSync(uploadsDirectory);
    } catch (error) {
      if (missing(error)) return;
      console.error("Could not recover staged case files");
      scheduleRecovery();
      return;
    }
    for (const entry of entries) {
      if (!entry.startsWith(prefix)) continue;
      const caseId = entry.slice(prefix.length);
      if (!safeCaseId.test(caseId)) continue;
      try {
        recoverEntry.immediate(caseId, resolve(uploadsDirectory, entry));
      } catch {
        console.error("Could not recover staged case files");
        scheduleRecovery();
      }
    }
  }

  recover();

  return (caseId: string, userId: string) => {
    if (!safeCaseId.test(caseId)) throw new Error("Invalid case storage identifier");
    const live = resolve(uploadsDirectory, caseId);
    const staging = resolve(uploadsDirectory, prefix + caseId);
    try {
      const deleted = db.transaction(() => {
        const ownsCase = db.prepare("SELECT 1 FROM cases WHERE id = ? AND user_id = ?").get(caseId, userId);
        if (!ownsCase) return false;
        const files = db.prepare<[string], { storage_path: string }>(`
          SELECT storage_path FROM documents WHERE case_id = ? AND storage_path IS NOT NULL
        `).all(caseId);
        if (files.some(({ storage_path }) => !isCaseFile(uploadsDirectory, caseId, storage_path))) {
          throw new Error("Case upload is outside its storage directory");
        }
        if (exists(staging)) throw new Error("Case files are already staged for recovery");
        if (exists(live)) {
          if (!lstatSync(live).isDirectory()) throw new Error("Invalid case upload directory");
          renameSync(live, staging);
        }
        const deletion = db.prepare("DELETE FROM cases WHERE id = ? AND user_id = ?").run(caseId, userId);
        if (deletion.changes !== 1) throw new Error("Case deletion did not complete");
        return true;
      }).immediate();
      if (!deleted) return "missing";
    } catch (error) {
      try {
        recoverEntry.immediate(caseId, staging);
      } catch {
        console.error("Could not restore staged case files");
        scheduleRecovery();
      }
      throw error;
    }

    try {
      rmSync(staging, { recursive: true, force: true });
      return "deleted";
    } catch {
      console.error("Could not purge staged case files");
      scheduleRecovery();
      return "pending";
    }
  };
}

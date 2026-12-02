import type Database from "better-sqlite3";
import { lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, resolve } from "node:path";

export const safeCaseId = /^[A-Za-z0-9-]+$/;

export function isCaseFile(root: string, caseId: string, path: string) {
  return safeCaseId.test(caseId) && dirname(resolve(path)) === resolve(root, caseId);
}

export function resolveCaseFile(root: string, caseId: string, path: string): string | undefined {
  if (!isCaseFile(root, caseId, path)) return;
  try {
    const storage = realpathSync(root);
    const directory = resolve(storage, caseId);
    if (!lstatSync(directory).isDirectory()) return;
    const file = resolve(directory, basename(path));
    if (lstatSync(file).isFile() && realpathSync(file) === file) return file;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

export function createUploadStorage(db: Database.Database, root: string) {
  const absoluteRoot = resolve(root);
  const namespace = createHash("sha256").update(resolve(db.name)).digest("hex").slice(0, 24);
  const prefix = `.upload-${namespace}-`;
  const marker = `.pending-${namespace}`;
  const ownsDirectory = db.prepare("SELECT 1 FROM cases WHERE id = ?");
  const recover = db.transaction(() => {
    let entries;
    try {
      entries = readdirSync(absoluteRoot, { withFileTypes: true });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const directory = resolve(absoluteRoot, entry.name);
      if (entry.name.startsWith(prefix)) {
        rmSync(directory, { recursive: true, force: true });
      } else if (safeCaseId.test(entry.name) && readdirSync(directory).includes(marker)) {
        if (ownsDirectory.get(entry.name)) rmSync(resolve(directory, marker), { force: true });
        else rmSync(directory, { recursive: true, force: true });
      }
    }
  });
  recover.immediate();

  return function persist<T>(caseId: string, files: readonly Buffer[], save: (paths: string[]) => T) {
    const stage = resolve(absoluteRoot, prefix + caseId);
    const live = resolve(absoluteRoot, caseId);
    const names = files.map((_, index) => `${index + 1}.pdf`);
    let moved = false;
    let staged = false;
    let saved: T;
    try {
      mkdirSync(absoluteRoot, { recursive: true, mode: 0o700 });
      saved = db.transaction(() => {
        mkdirSync(stage, { mode: 0o700 });
        staged = true;
        writeFileSync(resolve(stage, marker), "", { flag: "wx", mode: 0o600 });
        for (const [index, file] of files.entries()) {
          writeFileSync(resolve(stage, `${index + 1}.pdf`), file, { flag: "wx", mode: 0o600 });
        }
        renameSync(stage, live);
        moved = true;
        return save(names.map((name) => resolve(live, name)));
      }).immediate();
    } catch (error) {
      if (staged) {
        try {
          rmSync(moved ? live : stage, { recursive: true, force: true });
        } catch {
          console.error("Could not clean up uncommitted case uploads");
        }
      }
      throw error;
    }
    try {
      rmSync(resolve(live, marker), { force: true });
    } catch {
      console.error("Could not remove committed upload marker");
    }
    return saved;
  };
}

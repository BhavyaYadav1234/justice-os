import type Database from "better-sqlite3";
import { closeSync, openSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, resolve } from "node:path";
import { HttpError } from "./httpError.js";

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
  const roundPrefix = `round-${namespace}-`;
  const ownsDirectory = db.prepare("SELECT 1 FROM cases WHERE id = ?");
  const storedPath = db.prepare("SELECT 1 FROM documents WHERE case_id = ? AND storage_path = ?");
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
      } else if (safeCaseId.test(entry.name)) {
        const names = readdirSync(directory);
        if (names.includes(marker)) {
          if (ownsDirectory.get(entry.name)) rmSync(resolve(directory, marker), { force: true });
          else {
            rmSync(directory, { recursive: true, force: true });
            continue;
          }
        }
        for (const name of names) {
          if (!name.startsWith(roundPrefix) || !/^[a-f0-9-]{36}\.pdf$/.test(name.slice(roundPrefix.length))) continue;
          const path = resolve(directory, name);
          if (!storedPath.get(entry.name, path)) rmSync(path, { force: true });
        }
      }
    }
  });
  recover.immediate();

  function persist<T>(caseId: string, files: readonly Buffer[], save: (paths: string[]) => T) {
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
  function append<T>(
    caseId: string, files: readonly Buffer[], check: () => T | undefined, save: (paths: string[]) => T,
  ) {
    if (!safeCaseId.test(caseId)) throw new Error("Invalid case directory");
    const live = resolve(absoluteRoot, caseId);
    const written: string[] = [];
    let madeDirectory = false;
    try {
      return db.transaction(() => {
        if (!ownsDirectory.get(caseId)) throw new HttpError(404, "Resource not found.");
        const alreadySaved = check();
        if (alreadySaved !== undefined) return alreadySaved;
        mkdirSync(absoluteRoot, { recursive: true, mode: 0o700 });
        try {
          mkdirSync(live, { mode: 0o700 });
          madeDirectory = true;
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "EEXIST") ||
              !lstatSync(live).isDirectory()) throw error;
        }
        for (const file of files) {
          const path = resolve(live, `${roundPrefix}${randomUUID()}.pdf`);
          const descriptor = openSync(path, "wx", 0o600);
          written.push(path);
          try {
            writeFileSync(descriptor, file);
          } finally {
            closeSync(descriptor);
          }
        }
        return save(written);
      }).immediate();
    } catch (error) {
      for (const path of written) {
        try {
          rmSync(path, { force: true });
        } catch {
          console.error("Could not clean up an uncommitted round upload");
        }
      }
      if (madeDirectory) {
        try {
          rmdirSync(live);
        } catch (cleanupError) {
          if (!(cleanupError instanceof Error && "code" in cleanupError &&
                ["ENOENT", "ENOTEMPTY"].includes(String(cleanupError.code)))) {
            console.error("Could not remove an empty directory after a round upload failed");
          }
        }
      }
      throw error;
    }
  }

  return Object.assign(persist, { append });

}

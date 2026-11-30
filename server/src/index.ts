import Database from "better-sqlite3";
import express from "express";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { initializeSchema } from "./db/schema.js";
import { caseRoutes } from "./routes/cases.js";
import { loadSampleCase } from "./seed/sampleCase.js";

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001);
const databasePath = process.env.DATABASE_PATH ??
  fileURLToPath(new URL("../data/justice-os.sqlite", import.meta.url));

if (databasePath !== ":memory:") {
  mkdirSync(dirname(databasePath), { recursive: true });
}
const db = new Database(databasePath);
initializeSchema(db);
loadSampleCase(db);

const app = express();
app.get("/api/health", (_request, response) => {
  db.prepare("SELECT 1").get();
  response.json({ status: "ok" });
});

app.use("/api/cases", caseRoutes(db, join(
  databasePath === ":memory:" ? tmpdir() : dirname(databasePath), "justice-os-uploads",
)));

app.listen(port, "127.0.0.1", (error) => {
  if (error) throw error;
  console.log(`JusticeOS API listening on port ${port}`);
});

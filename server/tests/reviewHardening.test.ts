import Database from "better-sqlite3";
import { jsPDF } from "jspdf";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, expect, it } from "vitest";
import { toPaise } from "../../client/src/caseData";
import { auditReply, caseReply, readApiReply } from "../src/apiContracts.js";
import { createApp } from "../src/app.js";
import { initializeSchema } from "../src/db/schema.js";
import { readAuthConfig } from "../src/runtimeConfig.js";
import { createUploadStorage, resolveCaseFile } from "../src/security/caseStorage.js";
import { createWorkBudget } from "../src/security/workBudget.js";
import { respondToError } from "../src/security/httpError.js";
import { extractPdfs } from "../src/security/pdfExtraction.js";

let root: string;
let db: Database.Database;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "justice-review-"));
  db = new Database(join(root, "state.sqlite"));
  initializeSchema(db);
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

it("defaults to production authentication and emits Secure cookies with the demo disabled", async () => {
  const config = {
    APP_ORIGIN: "https://justice.example.test",
    JWT_SECRET: "test-signing-secret-longer-than-thirty-two-characters",
  };
  expect(() => readAuthConfig({}, [])).toThrow();
  expect(() => readAuthConfig({ ...config, APP_ORIGIN: "http://justice.example.test" }, [])).toThrow();
  expect(readAuthConfig({}, ["--development"]).development).toBe(true);
  const auth = readAuthConfig(config, []);
  const app = createApp(db, join(root, "uploads"), auth);
  const api = request.agent(app).set("Origin", auth.origin);
  await api.post("/api/auth/demo").send({}).expect(404);
  await api.post("/api/auth/register").set("Content-Type", "application/json").send("{")
    .expect(400, { error: "Invalid request." });
  const credentials = { email: "owner@example.test", password: "test-password" };
  await api.post("/api/auth/register").send(credentials)
    .expect("Set-Cookie", /HttpOnly; Secure; SameSite=Strict/).expect(201);
  await api.post("/api/auth/login").send(credentials)
    .expect("Set-Cookie", /HttpOnly; Secure; SameSite=Strict/).expect(200);
});

it("supports local Compose HTTP while retaining production cookie protections", async () => {
  const env = { ALLOW_LOCAL_HTTP: "true", JWT_SECRET: "test-signing-secret-longer-than-thirty-two-characters" };
  const auth = readAuthConfig(env, []);
  expect(auth).toMatchObject({ origin: "http://localhost:5000", development: false });
  expect(() => readAuthConfig({ ...env, CLIENT_ORIGIN: "http://localhost.example.test:5000" }, []))
    .toThrow("CLIENT_ORIGIN must use HTTPS in production.");
  const app = createApp(db, join(root, "uploads"), auth);
  const api = request(app);
  await api.post("/api/auth/register").set("Origin", auth.origin)
    .send({ email: "local@example.test", password: "test-password" })
    .expect("Set-Cookie", /HttpOnly; Secure; SameSite=Strict/).expect(201);
  const health = await api.get("/api/health").expect(200);
  expect(health.headers["content-security-policy"]).not.toContain("upgrade-insecure-requests");
});

it("accepts CLIENT_ORIGIN and rejects untrusted credentialed preflights", async () => {
  const auth = readAuthConfig({
    NODE_ENV: "development", CLIENT_ORIGIN: "http://localhost:4200", APP_ORIGIN: "http://localhost:4300",
  }, []);
  const app = createApp(db, join(root, "uploads"), auth);
  const endpoint = "/api/auth/register";
  await request(app).post(endpoint).set("Origin", "http://localhost:4200").send({ email: "owner@example.test", password: "test-password" })
    .expect("Access-Control-Allow-Origin", "http://localhost:4200")
    .expect("Access-Control-Allow-Credentials", "true")
    .expect(201);
  await request(app).options(endpoint).set("Origin", "http://localhost:4300")
    .set("Access-Control-Request-Method", "POST").expect(403)
    .expect((response) => {
      expect(response.headers["access-control-allow-origin"]).toBeUndefined();
    });
});

it("rejects out-of-case files and links while allowing a private regular PDF", async () => {
  const uploads = join(root, "uploads");
  const directory = join(uploads, "test-case");
  mkdirSync(directory, { recursive: true });
  const outside = join(root, "outside.pdf");
  writeFileSync(outside, "outside");
  const linked = join(directory, "linked.pdf");
  symlinkSync(outside, linked);
  const good = join(directory, "1.pdf");
  writeFileSync(good, "%PDF-private");

  const app = createApp(db, uploads, {
    development: true, origin: "http://localhost:5173", secret: "test-secret",
  });
  const api = request.agent(app).set("Origin", "http://localhost:5173");
  const session = await api.post("/api/auth/demo").send({}).expect(200);
  db.prepare(`INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, desired_outcome)
    VALUES ('test-case', ?, 'medical', 'office', 0, 'review')`).run(session.body.user.id);
  const insert = db.prepare(`INSERT INTO documents (case_id, kind, filename, storage_path)
    VALUES ('test-case', 'supporting', 'proof.pdf', ?)`);
  for (const invalid of [outside, linked]) {
    expect(resolveCaseFile(uploads, "test-case", invalid)).toBeUndefined();
    await api.get(`/api/cases/test-case/documents/${insert.run(invalid).lastInsertRowid}`).expect(404);
  }
  await api.get(`/api/cases/test-case/documents/${insert.run(good).lastInsertRowid}`).expect(200);
});

it("cleans up failed uploads, preserves committed files on response failure, and recovers interrupted staging", () => {
  const uploads = join(root, "uploads");
  const store = createUploadStorage(db, uploads);
  const original = Buffer.from("%PDF-local");
  const namespace = createHash("sha256").update(db.name).digest("hex").slice(0, 24);
  expect(() => store("rolled-back", [original], () => { throw new Error("save failed"); })).toThrow("save failed");
  expect(readdirSync(uploads)).toEqual([]);

  db.exec("INSERT INTO users (id, email) VALUES ('owner', 'owner@example.test')");
  const persist = () => store("committed", [original], ([path]) => {
    db.prepare(`INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, desired_outcome)
      VALUES ('committed', 'owner', 'medical', 'office', 0, 'review')`).run();
    if (!path) throw new Error("missing test upload path");
    return { path, toJSON() { throw new Error("response failed"); } };
  });
  const committed = persist();
  expect(() => JSON.stringify(committed)).toThrow("response failed");
  expect(readFileSync(committed.path)).toEqual(original);

  const abandoned = join(uploads, `.upload-${namespace}-uncommitted`);
  const afterRename = join(uploads, "uncommitted");
  mkdirSync(abandoned);
  mkdirSync(afterRename);
  writeFileSync(join(afterRename, `.pending-${namespace}`), "");
  writeFileSync(join(uploads, "committed", `.pending-${namespace}`), "");
  createUploadStorage(db, uploads);
  expect(readdirSync(uploads)).toEqual(["committed"]);
  expect(readdirSync(join(uploads, "committed"))).toEqual(["1.pdf"]);
});

it("terminates PDF parsing on timeout, cancellation, and page limits", async () => {
  const pdf = new jsPDF();
  for (let page = 1; page <= 100; page++) pdf.addPage();
  const pages = Buffer.from(pdf.output("arraybuffer"));
  await expect(extractPdfs([pages], new AbortController().signal)).rejects.toMatchObject({ status: 413 });
  await expect(extractPdfs([pages], new AbortController().signal, 1)).rejects.toThrow("time limit");
  const controller = new AbortController();
  const pending = extractPdfs([pages], controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});

it("handles malformed form amounts and malformed success replies without unsafe rendering", async () => {
  expect(toPaise(null)).toBeUndefined();
  expect(toPaise("1.001")).toBeUndefined();
  expect(toPaise("999999999999.99")).toBe(99_999_999_999_999);
  expect(() => caseReply.parse({ rounds: [] })).toThrow();
  await expect(readApiReply(Response.json({ entries: {} }), auditReply, "Could not load the audit trail."))
    .rejects.toThrow("Could not load the audit trail.");
});

it("rejects concurrent work at capacity and admits the next request after release", async () => {
  const budget = createWorkBudget(1);
  let entered = () => {};
  let finish = () => {};
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const block = new Promise<void>((resolve) => { finish = resolve; });
  const app = express();
  app.get("/", budget.acquire, budget.run(async (_request, response) => {
    entered();
    await block;
    response.sendStatus(204);
  }));
  app.use(respondToError);
  const first = request(app).get("/").expect(204).then((response) => response);
  try {
    await started;
    await request(app).get("/").expect(429, { error: "Document processing is busy. Try again shortly." });
  } finally {
    finish();
    await first;
  }
  await request(app).get("/").expect(204);
});

import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jsPDF } from "jspdf";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { quarantineUserId } from "../src/db/schema.js";

const origin = "https://justice.example.test";
let db: Database.Database;
let root: string;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", undefined);
  db = new Database(":memory:");
  root = mkdtempSync(join(tmpdir(), "justice-os-tenants-"));
  const client = join(root, "client");
  mkdirSync(join(client, "uploads"), { recursive: true });
  writeFileSync(join(client, "uploads", "1.pdf"), "This directory must not be served.");
  app = createApp(db, join(root, "private"), {
    origin, development: false, secret: "tenant-test-secret-at-least-32-characters",
  }, undefined, client);
});

afterEach(() => {
  vi.unstubAllEnvs();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

async function register(email: string) {
  const response = await request(app).post("/api/auth/register").set("Origin", origin)
    .send({ email, password: "tenant-test-password" }).expect(201);
  const cookie = response.headers["set-cookie"][0].split(";")[0];
  return {
    id: response.body.user.id as string,
    cookie,
    agent: request.agent(app).set("Origin", origin).set("Cookie", cookie),
  };
}

function notice(text: string) {
  const pdf = new jsPDF();
  pdf.text(text, 24, 24);
  return Buffer.from(pdf.output("arraybuffer"));
}

function createPrivateCase(agent: ReturnType<typeof request.agent>, file: Buffer) {
  return agent.post("/api/cases")
    .field("institution", "Tenant A private insurer")
    .field("claimAmountPaise", "10000")
    .field("approvedAmountPaise", "0")
    .field("rejectionDate", "2026-09-12")
    .field("kind", "rejection_notice")
    .attach("documents", file, "tenant-a.pdf")
    .expect(201);
}

describe("registered tenant isolation", () => {
  it("keeps list, case, analysis, rounds, audit, export, files and deletes owner-only", async () => {
    const a = await register("userA@example.com");
    const b = await register("userB@example.com");
    db.prepare("INSERT INTO users(id, email) VALUES (?, 'legacy-case-quarantine@judge.invalid')").run(quarantineUserId);
    db.prepare(`
      INSERT INTO cases(id, user_id, category, institution, claim_amount_paise, desired_outcome)
      VALUES ('legacy-hidden', ?, 'Medical', 'Quarantined', 0, 'Review')
    `).run(quarantineUserId);
    const pdf = notice("The original invoice is missing.");
    const { body: created } = await createPrivateCase(a.agent, pdf);
    const path = `/api/cases/${created.id}`;
    const doc = created.documents[0];
    const file = `${path}/documents/${doc.id}/file`;
    expect(doc.pdfUrl).toBe(file);

    await a.agent.get("/api/cases").expect(200, {
      cases: [{ id: created.id, category: "Medical reimbursement", institution: "Tenant A private insurer", isSynthetic: false }],
      nextCursor: null,
    });
    await b.agent.get("/api/cases").set("X-User-Id", a.id).expect(200, { cases: [], nextCursor: null });
    await b.agent.get("/api/cases").query({ userId: a.id }).expect(400);
    await a.agent.get("/api/cases/legacy-hidden").expect(404);
    await b.agent.get("/api/cases/legacy-hidden").expect(404);

    for (const endpoint of [path, `${path}/audit-log`, `${path}/export`, file]) {
      await request(app).get(endpoint).expect("Cache-Control", "no-store").expect(401);
      await b.agent.get(endpoint).set("X-User-Id", a.id).expect(404);
    }
    await request(app).get(`/api/documents/${doc.id}/file`).set("X-User-Id", a.id).expect(401);
    await b.agent.get(`/api/documents/${doc.id}/file`).expect(404);
    await request(app).get("/uploads/1.pdf").expect(404);
    await request(app).post(`${path}/rounds`).expect(401);
    await b.agent.post(`${path}/rounds`).field("userId", a.id).attach("documents", pdf, "spoof.pdf").expect(404);
    for (const method of ["analysis-preview", "analysis", "analyze"]) {
      await request(app).post(`${path}/${method}`).expect(401);
      await b.agent.post(`${path}/${method}`).send({ userId: a.id }).expect(404);
    }
    await request(app).delete(path).expect(401);
    await b.agent.delete(path).expect(404);

    const exported = await a.agent.get(`${path}/export`).expect("Cache-Control", "no-store")
      .expect("Content-Disposition", /attachment.*\.json/).expect(200);
    expect(exported.body).toEqual(created);
    const original = await a.agent.get(file).expect("Cache-Control", "no-store")
      .expect("Content-Disposition", /attachment.*tenant-a\.pdf/).expect(200);
    expect(original.body).toEqual(pdf);
    const audit = await a.agent.get(`${path}/audit-log`).expect(200);
    expect(audit.body.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "case_exported", actorUserId: a.id }),
      expect.objectContaining({ action: "document_downloaded", actorUserId: a.id }),
    ]));
    expect((await a.agent.get(path).expect(200)).body.rounds).toHaveLength(1);
    await a.agent.post("/api/auth/logout").send({}).expect(204);
    await request(app).get(file).set("Cookie", a.cookie).expect(401);
    await request(app).get(`${path}/export`).set("Cookie", a.cookie).expect(401);
  }, 15_000);

  it("keeps mutations to synthetic copies and nested document IDs isolated", async () => {
    const a = await register("userA@example.com");
    const b = await register("userB@example.com");
    const { body: sampleA } = await a.agent.post("/api/cases/load-sample").expect(200);
    const { body: sampleB } = await b.agent.post("/api/cases/load-sample").expect(200);
    expect(sampleA.displayId).toBe("JOS-2026-001");
    expect(sampleB.displayId).toBe(sampleA.displayId);
    expect(sampleB.id).not.toBe(sampleA.id);

    const aPath = `/api/cases/${sampleA.id}`;
    const bPath = `/api/cases/${sampleB.id}`;
    const { body: updated } = await a.agent.post(`${aPath}/rounds`).field("kind", "rejection_notice")
      .field("rejectionDate", "2026-10-01")
      .attach("documents", notice("The original invoice is missing."), "new-round.pdf").expect(201);
    expect(updated.rounds).toHaveLength(4);
    const privateFile = updated.documents.at(-1);
    await b.agent.get(privateFile.pdfUrl).expect(404);
    await b.agent.get(`${bPath}/documents/${privateFile.id}/file`).expect(404);
    expect((await b.agent.get(bPath).expect(200)).body).toEqual(sampleB);
    expect((await b.agent.get(`${bPath}/audit-log`).expect(200)).body.entries).toEqual([
      expect.objectContaining({ action: "demo_loaded", actorUserId: b.id }),
    ]);
    await a.agent.delete(aPath).expect(204);
    await b.agent.get(bPath).expect(200, sampleB);
  }, 15_000);
});

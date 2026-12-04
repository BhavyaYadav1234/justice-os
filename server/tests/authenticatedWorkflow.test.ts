import Database from "better-sqlite3";
import { jsPDF } from "jspdf";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { caseReply } from "../src/apiContracts.js";
import { chronology, initialLetter } from "../../client/src/ResolutionDrawer";
import type { CaseData } from "../../client/src/caseData";
import { caseChecklistItems, initialReadinessChecks } from "../../client/src/caseReadiness";
import { createApp } from "../src/app.js";
import { calculateAppealReadinessScore } from "../src/engines/readinessScorer.js";

let root: string;
let uploads: string;
let db: Database.Database;
let app: ReturnType<typeof createApp>;
const origin = "http://localhost:5173";

beforeEach(async () => {
  vi.stubEnv("OPENAI_API_KEY", undefined);
  root = await mkdtemp(join(tmpdir(), "justice-os-workflow-"));
  uploads = join(root, "uploads");
  db = new Database(join(root, "test.sqlite"));
  app = createApp(db, uploads, {
    development: true,
    origin,
    secret: "local-integration-tests-only-signing-secret",
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  db.close();
  await rm(root, { recursive: true, force: true });
});

async function registerAndLogin(email: string) {
  const agent = request.agent(app).set("Origin", origin);
  const password = "test-password";
  const registration = await agent.post("/api/auth/register").send({ email, password }).expect(201);
  expect(registration.headers["set-cookie"]).toEqual([expect.stringMatching(/HttpOnly; SameSite=Lax/)]);
  await agent.post("/api/auth/logout").send({}).expect(204);
  await agent.post("/api/auth/login").send({ email, password: "wrong-password" }).expect(401);
  const login = await agent.post("/api/auth/login").send({ email, password }).expect(200);
  expect(login.headers["set-cookie"]).toEqual([expect.stringMatching(/HttpOnly; SameSite=Lax/)]);
  expect(login.body.user).toEqual(registration.body.user);
  expect(login.body.user).toMatchObject({ id: expect.any(String), email });
  await agent.get("/api/auth/me").expect(200, { user: login.body.user, development: true });
  return { agent, userId: login.body.user.id as string };
}

function noticePdf(text = "The original invoice is missing.") {
  const pdf = new jsPDF();
  pdf.text(text, 24, 24);
  pdf.addPage();
  pdf.text("Synthetic test notice. Reference REJ-123.", 24, 24);
  return Buffer.from(pdf.output("arraybuffer"));
}

function upload(agent: ReturnType<typeof request.agent>, pdf: Buffer, analyze = false) {
  return agent.post("/api/cases")
    .field("institution", "Synthetic reimbursement office")
    .field("desiredOutcome", "Review the disputed reimbursement")
    .field("claimAmountPaise", "35000000")
    .field("disputedAmountPaise", "20000000")
    .field("rejectionDate", "2026-09-12")
    .field("analyze", String(analyze))
    .field("kind", "rejection_notice")
    .attach("documents", pdf, { filename: "notice.pdf", contentType: "application/pdf" });
}

function linkedCounts(caseId: string) {
  const tables = ["rejection_rounds", "documents", "objections", "objection_citations", "evidence_mappings", "audit_logs"] as const;
  return Object.fromEntries(tables.map((table) => [
    table, db.prepare(`SELECT COUNT(*) FROM ${table} WHERE case_id = ?`).pluck().get(caseId),
  ]));
}

it("signs in, creates a PDF case, computes readiness from API data, replays three rounds, and deletes both cases", async () => {
  await request(app).post("/api/cases/load-sample").expect("X-Content-Type-Options", "nosniff").expect(401);
  const { agent, userId } = await registerAndLogin("owner@example.test");
  const { agent: other } = await registerAndLogin("other@example.test");
  const pdf = noticePdf();
  const { body: created } = await upload(agent, pdf).expect(201);
  expect(caseReply.safeParse(created).success).toBe(true);
  expect(created).toMatchObject({
    isSynthetic: false, requiresHumanReview: true, claimAmountPaise: 35_000_000,
    financialComparison: { approvedPaise: null, checks: { disputed_balance: "missing_input" } },
    chronology: { normalizedEvents: { rejection: "2026-09-12" },
      deadline: { status: "Verification required" } },
    disputedAmountPaise: 20_000_000, rounds: [{ roundNumber: 1, rejectionDate: "2026-09-12" }],
    documents: [{ filename: "notice.pdf", pages: [
      { pageNumber: 1, text: expect.stringContaining("The original invoice is missing.") },
      { pageNumber: 2, text: expect.stringContaining("Reference REJ-123.") },
    ] }],
  });
  expect(db.prepare("SELECT user_id FROM cases WHERE id = ?").pluck().get(created.id)).toBe(userId);
  const file = db.prepare("SELECT storage_path, page_count FROM documents WHERE case_id = ?")
    .get(created.id) as { storage_path: string; page_count: number };
  expect(file.page_count).toBe(2);
  expect(await readFile(file.storage_path)).toEqual(pdf);
  const score = (data: CaseData) => calculateAppealReadinessScore(initialReadinessChecks(caseChecklistItems(data)));
  expect(score(created).score).toBe(10);

  const uploadedPath = `/api/cases/${created.id}`;
  const { body: otherDemo } = await other.post("/api/cases/load-sample").expect(200);
  await other.get(created.documents[0].pdfUrl).expect(404);
  await other.get(`/api/cases/${otherDemo.id}/documents/${created.documents[0].id}`)
    .expect(404);
  await other.get(`${uploadedPath}/audit-log`).expect(404);
  await other.delete(uploadedPath).set("Origin", "http://localhost:5174").expect(403);
  await other.delete(uploadedPath).expect(404);
  const original = await agent.get(created.documents[0].pdfUrl).expect("Content-Type", /application\/pdf/).expect(200);
  expect(original.body).toEqual(pdf);
  const { body: audit } = await agent.get(`${uploadedPath}/audit-log`).expect(200);
  expect(audit.entries.map(({ action }: { action: string }) => action)).toEqual([
    "document_downloaded", "analysis_completed", "document_uploaded", "case_created",
  ]);
  for (const entry of audit.entries) expect(new Date(entry.timestamp).toISOString()).toBe(entry.timestamp);

  const { body: demo } = await agent.post("/api/cases/load-sample").expect(200);
  expect(caseReply.safeParse(demo).success).toBe(true);
  expect(demo.displayId).toBe("JOS-2026-001");
  expect(demo.rounds.map(({ roundNumber }: { roundNumber: number }) => roundNumber)).toEqual([1, 2, 3]);
  expect(demo.replay).toMatchObject([
    { objection: { objectionKey: "original-invoice" }, flag: "recurring_unresolved_objection",
      priorCorrections: [{ roundNumber: 1, submittedAt: "2026-08-15" }] },
    { objection: { objectionKey: "essentiality-certificate" }, flag: null, priorCorrections: [] },
    { objection: { objectionKey: "inadmissible-expenses" }, flag: null, priorCorrections: [] },
  ]);
  expect(initialLetter(demo)).toContain("Verification required");
  expect(chronology(demo).map(({ date }) => date)).toEqual([
    "2026-08-10", "2026-08-15", "2026-08-25", "2026-08-30", "2026-09-12",
  ]);
  expect(score(demo)).toEqual({ score: 43, breakdown: {
    requiredDocuments: 20, rejectionGroundsAddressed: 0, supportingEvidenceMapped: 13,
    rulesVerified: 10, procedureAndDeadlineVerified: 0,
  } });
  const checked = initialReadinessChecks(caseChecklistItems(demo));
  checked.requiredDocuments = [...checked.requiredDocuments.slice(0, 2), true];
  expect(calculateAppealReadinessScore(checked).score).toBe(53);

  const demoPath = `/api/cases/${demo.id}`;
  const { body: demoAudit } = await agent.get(`${demoPath}/audit-log`).expect(200);
  expect(demoAudit.entries.map(({ action }: { action: string }) => action)).toEqual(["demo_loaded"]);
  expect(linkedCounts(demo.id)).toMatchObject({ objections: 5, evidence_mappings: 5 });
  await agent.delete(uploadedPath).expect(204);
  await expect(readFile(file.storage_path)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readdir(uploads)).toEqual([]);
  await agent.get(created.documents[0].pdfUrl).expect(404);
  await agent.get(`${uploadedPath}/audit-log`).expect(404);
  const { body: extendedDemo } = await agent.post(`${demoPath}/rounds`)
    .field("rejectionDate", "2026-09-30").field("kind", "rejection_notice")
    .attach("documents", pdf, "demo-next.pdf").expect(201);
  expect(extendedDemo.rounds).toHaveLength(4);
  expect(extendedDemo.replay[0]).toMatchObject({ priorRounds: [1, 3], flag: "recurring_unresolved_objection" });
  await agent.delete(demoPath).expect(204);
  for (const id of [created.id, demo.id]) {
    expect(db.prepare("SELECT id FROM cases WHERE id = ?").get(id)).toBeUndefined();
    expect(Object.values(linkedCounts(id))).toEqual([0, 0, 0, 0, 0, 0]);
  }
  await agent.post("/api/auth/logout").send({}).expect(204);
  await agent.post("/api/cases/load-sample").expect(401);
}, 15_000);

it.each([
  ["spoofed PDF", Buffer.from("This is plain text."), 415, /is not a PDF/],
  ["unreadable PDF", Buffer.from("%PDF-1.7\n"), 400, /Could not read/],
  ["oversized PDF", Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(10 * 1024 * 1024 - 4)]), 413, /10 MB/],
])("rejects a %s without saving records or files", async (_label, pdf, status, message) => {
  const { agent } = await registerAndLogin("uploads@example.test");
  const { body } = await upload(agent, pdf).expect(status);
  expect(body.error).toMatch(message);
  expect(db.prepare("SELECT COUNT(*) FROM cases").pluck().get()).toBe(0);
  expect(db.prepare("SELECT COUNT(*) FROM audit_logs").pluck().get()).toBe(0);
  await expect(readdir(uploads)).rejects.toMatchObject({ code: "ENOENT" });
});

it("restores the uploaded PDF and all case records if SQLite aborts the DELETE", async () => {
  // Suppress Express's stack logging for the deliberate failure response.
  app.set("env", "test");
  const { agent } = await registerAndLogin("rollback@example.test");
  const pdf = noticePdf();
  const { body: created } = await upload(agent, pdf).expect(201);
  const path = `/api/cases/${created.id}`;
  const before = linkedCounts(created.id);
  db.exec(`
    CREATE TRIGGER veto_deletion BEFORE DELETE ON cases BEGIN
      SELECT RAISE(ABORT, 'test rollback');
    END;
  `);

  await agent.delete(path).expect(500);
  expect(linkedCounts(created.id)).toEqual(before);
  expect(await readdir(uploads)).toEqual([created.id]);
  await agent.get(`${path}/audit-log`).expect(200);
  const download = await agent.get(created.documents[0].pdfUrl).expect(200);
  expect(download.body).toEqual(pdf);

  db.exec("DROP TRIGGER veto_deletion");
  await agent.delete(path).expect(204);
  expect(await readdir(uploads)).toEqual([]);
});

it("analyzes custom PDF uploads offline, stores source coordinates, and replays a new rejection", async () => {
  const { agent } = await registerAndLogin("offline-analysis@example.test");
  const notice = "PAN ABCDE1234F: Original invoice missing.";
  const supporting = "Original invoice received.";
  const policy = "Attach the original invoice.";
  const { body: created } = await agent.post("/api/cases")
    .field("category", "Health insurance")
    .field("institution", "Synthetic insurer")
    .field("claimAmountPaise", "100000")
    .field("approvedAmountPaise", "25000")
    .field("rejectionDate", "2026-09-12")
    .field("kind", "rejection_notice")
    .attach("documents", noticePdf(notice), "notice.pdf")
    .field("kind", "supporting")
    .attach("documents", noticePdf(supporting), "invoice.pdf")
    .field("kind", "policy")
    .attach("documents", noticePdf(policy), "policy.pdf")
    .expect(201);

  const data = caseReply.parse(created);
  expect(data).toMatchObject({
    category: "Health insurance", analysisMode: "heuristic_fallback", analysisAvailable: false,
    requiresHumanReview: true, approvedAmountPaise: 25_000, disputedAmountPaise: 75_000,
    financialComparison: { expectedDisputedPaise: 75_000, checks: { disputed_balance: "missing_input" } },
    chronology: { normalizedEvents: { rejection: "2026-09-12" }, deadline: { status: "Verification required" } },
    readiness: { score: 10 },
    rounds: [{ objections: [{ objectionKey: "original-invoice", ruleVerification: "Verification required",
      notice: { documentId: data.documents[0].id, pageNumber: 1, extract: "PAN [REDACTED_PAN_1]: Original invoice missing." },
      rule: { documentId: data.documents[2].id, pageNumber: 1, extract: policy },
    }] }],
    evidenceMappings: [{ documentId: data.documents[1].id, pageNumber: 1, extract: supporting }],
  });
  expect(db.prepare("SELECT COUNT(*) FROM document_pages WHERE case_id = ?").pluck().get(data.id)).toBe(6);
  expect(db.prepare("SELECT extract FROM objection_citations WHERE case_id = ? AND role = 'notice'")
    .pluck().get(data.id)).toBe(notice);

  const path = `/api/cases/${data.id}`;
  const requestId = "8d0f99ad-9cbb-4921-8365-4ef56c100b01";
  const nextPdf = noticePdf("The original invoice was not attached.");
  const uploadNext = (rejectionDate: string, id = requestId) => agent.post(`${path}/rounds`)
    .field("requestId", id).field("expectedRound", "1").field("rejectionDate", rejectionDate).field("approvedAmountPaise", "40000").field("kind", "rejection_notice")
    .attach("documents", nextPdf, "next.pdf");
  await uploadNext("2026-08-01").expect(409);
  expect(await readdir(join(uploads, data.id))).toHaveLength(3);
  const { body: updated } = await uploadNext("2026-09-20").expect(201);
  expect(updated).toMatchObject({
    analysisMode: "heuristic_fallback", approvedAmountPaise: 40_000, disputedAmountPaise: 60_000,
    rounds: [{ roundNumber: 1, objections: data.rounds[0].objections }, {
      roundNumber: 2, objections: [{ objectionKey: "original-invoice" }],
    }],
    replay: [{ objection: { objectionKey: "original-invoice" }, priorRounds: [1], priorCorrections: [], flag: null }],
  });
  expect(updated.documents).toHaveLength(4);
  expect((await uploadNext("2026-09-20").expect(201)).body).toEqual(updated);
  await uploadNext("2026-09-21").expect(409);
  await uploadNext("2026-09-21", "989950dd-f98c-4a6c-bb51-b99e279759cd").expect(409);
  expect(await readdir(join(uploads, data.id))).toHaveLength(4);
  const { body: reloaded } = await agent.get(path).expect(200);
  expect(reloaded).toEqual(updated);
  expect(db.prepare("SELECT COUNT(*) FROM round_results WHERE case_id = ?").pluck().get(data.id)).toBe(2);
  const { agent: other } = await registerAndLogin("not-the-owner@example.test");
  await other.post(`${path}/rounds`).expect(404);
  await other.get("/api/cases").expect(200, { cases: [], nextCursor: null });
  await agent.get("/api/cases").expect(200, {
    cases: [{ id: data.id, category: "Health insurance", institution: "Synthetic insurer", isSynthetic: false }],
    nextCursor: null,
  });
  await agent.delete(path).expect(204);
  expect(db.prepare("SELECT COUNT(*) FROM round_results WHERE case_id = ?").pluck().get(data.id)).toBe(0);
  expect(db.prepare("SELECT COUNT(*) FROM document_pages WHERE case_id = ?").pluck().get(data.id)).toBe(0);
}, 15_000);

it("uploads with opt-in, grounds masked AI findings, creates a local draft, and audits the result", async () => {
  const { agent, userId } = await registerAndLogin("analysis@example.test");
  const rawIdentifier = "ABCDE1234F";
  const noticeText = `PAN ${rawIdentifier}: Original invoice missing.`;
  let expectedNoticeId: string;
  let expectedPolicyId: string;
  let expectedEvidenceId: string;
  const irrelevant = "Hospital cafeteria menu.";
  const maskedNotice = "PAN [REDACTED_PAN_1]: Original invoice missing.";
  const policy = "Attach the original hospital invoice.";
  const objectionKey = "original-invoice";
  function replies() {
    return [
      { objections: [{ objectionKey, category: "Missing documentation",
        notice: { documentId: expectedNoticeId, pageNumber: 1, extract: maskedNotice } }] },
      { mappings: [{ objectionKey, source: { documentId: expectedEvidenceId, pageNumber: 1, extract: irrelevant } }] },
      { findings: [{ objectionKey, rule: { documentId: expectedPolicyId, pageNumber: 1, extract: policy } }] },
      { contradictions: [] },
      { sections: [{ objectionKey, request: "clarify_requirement" }] },
    ];
  }
  const modelRequests: { messages: { content: string }[] }[] = [];
  vi.stubEnv("OPENAI_API_KEY", "synthetic-test-key");
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    expect(String(url)).toMatch(/\/chat\/completions$/);
    modelRequests.push(JSON.parse(String(init?.body)));
    return Response.json({
      choices: [{
        finish_reason: "stop",
        message: { role: "assistant", content: JSON.stringify(replies()[modelRequests.length - 1]) },
      }],
    });
  });

  const { body: created } = await upload(agent, noticePdf(noticeText), true)
    .field("kind", "policy")
    .attach("documents", noticePdf(policy), { filename: "policy.pdf", contentType: "application/pdf" })
    .field("kind", "supporting")
    .attach("documents", noticePdf(irrelevant), { filename: "cafeteria.pdf", contentType: "application/pdf" })
    .expect(201);
  expectedNoticeId = created.documents[0].id;
  expectedPolicyId = created.documents[1].id;
  expectedEvidenceId = created.documents[2].id;
  const path = `/api/cases/${created.id}`;
  expect(modelRequests).toHaveLength(0);
  await agent.post(`${path}/analysis`).send({}).expect(400);
  const { body: preview } = await agent.post(`${path}/analysis-preview`).expect(200);
  expect(preview.documents[0].pages[0].text).toContain(maskedNotice);
  expect(JSON.stringify(preview)).not.toContain(rawIdentifier);
  const badApproval = preview.approval.slice(0, -1) + (preview.approval.endsWith("a") ? "b" : "a");
  await agent.post(`${path}/analysis`).send({ approval: badApproval }).expect(409);
  expect(modelRequests).toHaveLength(0);
  const { body: result } = await agent.post(`${path}/analysis`).send({ approval: preview.approval }).expect(200);
  expect(modelRequests).toHaveLength(5);
  expect(result.case.analysisMode).toBe("structured_outputs");
  expect((await agent.get(path).expect(200)).body).toEqual(result.case);
  for (const modelRequest of modelRequests) {
    expect(modelRequest.messages[1].content).toContain(maskedNotice);
    expect(modelRequest.messages[1].content).not.toContain(rawIdentifier);
  }
  expect(result.objections).toMatchObject([{
    objectionKey, description: maskedNotice, ruleVerification: "Verification required",
    rule: { documentId: created.documents[1].id, pageNumber: 1, extract: policy },
  }]);
  expect(result.appealDraft).toContain(noticeText);
  expect(result.appealDraft).toContain("Verification required");
  expect(result.evidenceMappings).toMatchObject([{ extract: irrelevant }]);
  const analyzed = caseReply.parse({
    ...created, ...result, rounds: [{ ...created.rounds[0], objections: result.objections }],
  });
  expect(caseChecklistItems(analyzed).supportingEvidenceMapped).toMatchObject([{ initial: false }]);
  expect(db.prepare("SELECT role FROM objection_citations WHERE case_id = ? ORDER BY role").pluck().all(created.id))
    .toEqual(["notice", "policy"]);
  const { body: audit } = await agent.get(`${path}/audit-log`).expect(200);
  expect(audit.entries.map(({ action, actorUserId }: { action: string; actorUserId: string }) =>
    [action, actorUserId])).toEqual([
    ["analysis_completed", userId], ["document_uploaded", userId],
    ["document_uploaded", userId], ["document_uploaded", userId], ["case_created", userId],
  ]);
  const { body: nextRound } = await agent.post(`${path}/rounds`)
    .field("rejectionDate", "2026-09-20").field("kind", "rejection_notice")
    .attach("documents", noticePdf(noticeText), "next-notice.pdf").expect(201);
  expect(nextRound.analysisMode).toBe("pending_review");
  await agent.post(`${path}/analysis`).send({ approval: preview.approval }).expect(409);
  expect(modelRequests).toHaveLength(5);

  expectedNoticeId = nextRound.documents.at(-1).id;
  modelRequests.length = 0;
  const nextPreview = await agent.post(`${path}/analysis-preview`).expect(200);
  const nextAnalysis = await agent.post(`${path}/analysis`).send({ approval: nextPreview.body.approval }).expect(200);
  expect(modelRequests).toHaveLength(5);
  expect(nextAnalysis.body.case).toMatchObject({
    analysisMode: "structured_outputs",
    rounds: [{ roundNumber: 1, objections: result.objections }, { roundNumber: 2, objections: [{
      objectionKey, notice: { documentId: expectedNoticeId },
    }] }],
    replay: [{ priorRounds: [1] }],
  });
  await agent.delete(path).expect(204);
  expect(Object.values(linkedCounts(created.id))).toEqual([0, 0, 0, 0, 0, 0]);
  expect(await readdir(uploads)).toEqual([]);
  await agent.post("/api/auth/logout").send({}).expect(204);
}, 45_000);

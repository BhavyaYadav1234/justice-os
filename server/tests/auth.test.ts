import { createHmac } from "node:crypto";
import Database from "better-sqlite3";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createApp } from "../src/app.js";

let db: Database.Database;
let server: Server;
let base: string;
let directory: string;
let now: number;
const origin = "http://localhost:5173";
const signingSecret = "a-test-signing-secret-with-32-characters";
const codes = new Map<string, string>();

beforeEach(async () => {
  db = new Database(":memory:");
  now = Date.now();
  codes.clear();
  directory = await mkdtemp(join(tmpdir(), "justice-os-auth-"));
  const app = createApp(db, directory, {
    origin,
    secret: signingSecret,
    development: true,
    now: () => now,
    deliverCode(email, code) { codes.set(email, code); },
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server port");
  base = `http://127.0.0.1:${address.port}/api`;
});

afterEach(async () => {
  if (server?.listening) await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  db.close();
  await rm(directory, { force: true, recursive: true });
});

function post(path: string, body: object, cookie?: string) {
  return fetch(base + path, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

async function requestCode(email: string) {
  const response = await post("/auth/request-otp", { email });
  expect(response.status).toBe(202);
  const result = await response.json();
  const code = codes.get(email);
  expect(code).toMatch(/^\d{6}$/);
  expect(result).toEqual({ challengeId: expect.any(String) });
  return { challengeId: result.challengeId as string, code: code! };
}

async function signIn(email: string) {
  const challenge = await requestCode(email);
  const response = await post("/auth/verify-otp", challenge);
  expect(response.status).toBe(200);
  const cookie = response.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Lax/i);
  return { cookie: cookie.split(";")[0], user: (await response.json()).user, challenge };
}

it("rejects the correct OTP after five minutes and accepts a fresh one", async () => {
  const email = "expiry@example.com";
  const expired = await requestCode(email);
  now += 5 * 60 * 1000;
  const response = await post("/auth/verify-otp", expired);
  expect(response.status).toBe(401);
  expect(response.headers.get("set-cookie")).toBeNull();

  await signIn(email);
});

it("locks an OTP after three failures without allowing a new challenge to reset the limit", async () => {
  const email = "lockout@example.com";
  const challenge = await requestCode(email);
  const wrongCode = challenge.code === "000000" ? "000001" : "000000";

  for (const status of [401, 401, 429]) {
    const response = await post("/auth/verify-otp", { ...challenge, code: wrongCode });
    expect(response.status).toBe(status);
  }
  expect((await post("/auth/request-otp", { email: ` ${email.toUpperCase()} ` })).status).toBe(429);
  const blocked = await post("/auth/verify-otp", challenge);
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("set-cookie")).toBeNull();
  expect(db.prepare("SELECT attempts, used FROM otp_challenges WHERE id = ?").get(challenge.challengeId))
    .toEqual({ attempts: 3, used: 0 });
  expect(db.prepare("SELECT COUNT(*) FROM auth_sessions").pluck().get()).toBe(0);

  now += 5 * 60 * 1000;
  await signIn(email);
});

it("isolates case documents and gives each user an owned synthetic case", async () => {
  const alice = await signIn("alice@example.com");
  const bob = await signIn("bob@example.com");
  expect((await post("/cases/load-sample", {})).status).toBe(401);

  const aliceSample = await post("/cases/load-sample", {}, alice.cookie);
  expect(aliceSample.status).toBe(200);
  const sample = await aliceSample.json();
  const bobSample = await post("/cases/load-sample", {}, bob.cookie);
  expect(bobSample.status).toBe(200);
  const otherSample = await bobSample.json();
  expect(sample.displayId).toBe("JOS-2026-001");
  expect(otherSample.id).not.toBe(sample.id);
  expect(db.prepare("SELECT user_id FROM cases WHERE id = ?").pluck().get(sample.id)).toBe(alice.user.id);

  const caseDir = join(directory, "private-case");
  await mkdir(caseDir);
  const path = join(caseDir, "alice.pdf");
  await writeFile(path, "%PDF-1.4\nPrivate case contents");
  db.prepare(`
    INSERT INTO cases (id, user_id, category, institution, claim_amount_paise, desired_outcome)
    VALUES ('private-case', ?, 'Medical', 'Office', 0, 'Reimburse')
  `).run(alice.user.id);
  const document = db.prepare(`
    INSERT INTO documents (case_id, kind, filename, storage_path) VALUES ('private-case', 'invoice', 'alice.pdf', ?)
  `).run(path).lastInsertRowid;
  const documentUrl = `${base}/cases/private-case/documents/${document}`;
  expect((await fetch(documentUrl)).status).toBe(401);
  expect((await fetch(documentUrl, { headers: { Cookie: bob.cookie } })).status).toBe(404);
  const allowed = await fetch(documentUrl, { headers: { Cookie: alice.cookie } });
  expect(allowed.status).toBe(200);
  expect(await allowed.text()).toContain("Private case contents");
});

it("consumes a verified OTP and revokes the JWT on logout", async () => {
  const { cookie, challenge } = await signIn("signout@example.com");
  expect((await post("/auth/verify-otp", challenge)).status).toBe(401);
  const logout = await post("/auth/logout", {}, cookie);
  expect(logout.status).toBe(204);
  expect(logout.headers.get("set-cookie")).toMatch(/Expires=/i);
  expect((await post("/cases/load-sample", {}, cookie)).status).toBe(401);
});

it("gives development demo logins separate identities", async () => {
  const first = await post("/auth/demo", {});
  const second = await post("/auth/demo", {});
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  const { user } = await first.json();
  expect((await second.json()).user.id).not.toBe(user.id);
  expect((await post("/auth/request-otp", { email: user.email })).status).toBe(400);
});

it.each([
  ["a fake PDF signature", "plain text", 415, "is not a PDF"],
  ["a PDF signature after a preamble", "prefix%PDF-1.7\n", 415, "is not a PDF"],
  ["a truncated PDF signature", "%PDF", 415, "is not a PDF"],
  ["an unreadable PDF", "%PDF-1.7\n", 400, "Could not read"],
  ["a malformed PDF exactly 10 MB in size", "%PDF-" + " ".repeat(10 * 1024 * 1024 - 5), 400, "Could not read"],
  ["a PDF exceeding 10 MB by one byte", "%PDF-" + " ".repeat(10 * 1024 * 1024 - 4), 413, "maximum of 10 MB"],
])("rejects %s before saving a case", async (_label, content, status, message) => {
  const { cookie } = await signIn("uploader@example.com");
  const form = new FormData();
  form.append("institution", "Synthetic office");
  form.append("desiredOutcome", "Reimbursement");
  form.append("claimAmountPaise", "10000");
  form.append("disputedAmountPaise", "1000");
  form.append("rejectionDate", "2026-08-10");
  form.append("analyze", "false");
  form.append("kind", "rejection_notice");
  form.append("documents", new Blob([content], { type: "application/pdf" }), "notice.pdf");

  const response = await fetch(`${base}/cases`, { method: "POST", headers: { Cookie: cookie, Origin: origin }, body: form });
  expect(response.status).toBe(status);
  expect((await response.json()).error).toContain(message);
  expect(db.prepare("SELECT COUNT(*) FROM cases").pluck().get()).toBe(0);
}, 20_000);

it("restricts the audit trail and cascades owned case deletion to linked records and files", async () => {
  const alice = await signIn("audit-alice@example.com");
  const bob = await signIn("audit-bob@example.com");
  const response = await post("/cases/load-sample", {}, alice.cookie);
  expect(response.status).toBe(200);
  const { id } = await response.json();
  const caseDirectory = join(directory, id);
  await mkdir(caseDirectory);
  const pdfPath = join(caseDirectory, "1.pdf");
  await writeFile(pdfPath, "fake test document");
  const documentId = db.prepare(`
    INSERT INTO documents (case_id, kind, filename, storage_path) VALUES (?, 'supporting', 'proof.pdf', ?)
  `).run(id, pdfPath).lastInsertRowid;

  const owner = { Cookie: alice.cookie, Origin: origin };
  const other = { Cookie: bob.cookie, Origin: origin };
  const url = `${base}/cases/${id}`;
  expect((await fetch(`${url}/audit-log`)).status).toBe(401);
  expect((await fetch(`${url}/audit-log`, { headers: other })).status).toBe(404);
  expect((await fetch(url, { method: "DELETE", headers: other })).status).toBe(404);

  const download = await fetch(`${url}/documents/${documentId}`, { headers: owner });
  expect(await download.text()).toBe("fake test document");
  const audit = await fetch(`${url}/audit-log`, { headers: owner });
  expect(await audit.json()).toEqual({ nextCursor: null, entries: [
    { id: expect.any(Number), action: "document_downloaded", actorUserId: alice.user.id, timestamp: expect.stringMatching(/Z$/) },
    { id: expect.any(Number), action: "demo_loaded", actorUserId: alice.user.id, timestamp: expect.stringMatching(/Z$/) },
  ] });

  const firstPage = await fetch(`${url}/audit-log?limit=1`, { headers: owner });
  const first = await firstPage.json();
  expect(first.entries.map(({ action }: { action: string }) => action)).toEqual(["document_downloaded"]);
  expect(first.nextCursor).toBe(first.entries[0].id);
  const secondPage = await fetch(`${url}/audit-log?limit=1&before=${first.nextCursor}`, { headers: owner });
  const second = await secondPage.json();
  expect(second.entries.map(({ action }: { action: string }) => action)).toEqual(["demo_loaded"]);
  expect(second.nextCursor).toBeNull();
  expect((await fetch(`${url}/audit-log?limit=101`, { headers: owner })).status).toBe(400);

  expect((await fetch(url, { method: "DELETE", headers: owner })).status).toBe(204);
  await expect(stat(caseDirectory)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readdir(directory)).toEqual([]);
  expect((await fetch(`${url}/audit-log`, { headers: owner })).status).toBe(404);
  for (const table of ["cases", "documents", "rejection_rounds", "objections", "evidence_mappings", "audit_logs"]) {
    expect(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()).toBe(0);
  }
});

it.each([origin, "http://127.0.0.1:5173", "http://[::1]:5173"])(
  "issues an OTP and allows credentialed preflight from %s",
  async (browserOrigin) => {
    const url = base + "/auth/request-otp";
    const preflight = await fetch(url, {
      method: "OPTIONS",
      headers: {
        Origin: browserOrigin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(browserOrigin);
    expect(preflight.headers.get("access-control-allow-credentials")).toBe("true");
    expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");

    const response = await fetch(url, {
      method: "POST",
      headers: { Origin: browserOrigin, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "trusted@example.com" }),
    });
    expect(response.status).toBe(202);
    expect(response.headers.get("access-control-allow-origin")).toBe(browserOrigin);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    expect(response.headers.get("vary")).toMatch(/Origin/i);
    expect(codes.get("trusted@example.com")).toMatch(/^\d{6}$/);
  },
);

it("rejects mutations with a missing or foreign origin before issuing an OTP or writing a case", async () => {
  const { cookie } = await signIn("owner@example.com");
  for (const invalidOrigin of [undefined, "null", "http://localhost:5174", "https://untrusted.example"]) {
    const headers = invalidOrigin ? { Origin: invalidOrigin } : undefined;
    const otp = await fetch(base + "/auth/request-otp", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "blocked@example.com" }),
    });
    expect(otp.status).toBe(403);
    expect(otp.headers.get("cache-control")).toBe("no-store");
    expect(otp.headers.get("access-control-allow-origin")).toBeNull();
    expect(otp.headers.get("access-control-allow-credentials")).toBeNull();
    const sample = await fetch(base + "/cases/load-sample", {
      method: "POST",
      headers: { ...headers, Cookie: cookie },
    });
    expect(sample.status).toBe(403);
  }
  expect(codes.has("blocked@example.com")).toBe(false);
  expect(db.prepare("SELECT COUNT(*) FROM cases").pluck().get()).toBe(0);
});

it("rate limits uploads before Multer even when OpenAI analysis is not requested", async () => {
  const { cookie } = await signIn("upload-limit@example.com");
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await post("/cases", {}, cookie);
    expect(response.status).toBe(415);
  }
  const blocked = await post("/cases", {}, cookie);
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("x-content-type-options")).toBe("nosniff");
  expect(db.prepare("SELECT COUNT(*) FROM cases").pluck().get()).toBe(0);

  const other = await signIn("other-uploader@example.com");
  expect((await post("/cases", {}, other.cookie)).status).toBe(415);
});

it("stores a keyed SHA-256 digest and issues only one session for concurrent verification", async () => {
  const email = "concurrent@example.com";
  const challenge = await requestCode(email);
  const row = db.prepare("SELECT hex(code_hash) AS digest, expires_at FROM otp_challenges WHERE id = ?")
    .get(challenge.challengeId);
  const expected = createHmac("sha256", signingSecret)
    .update(`otp:${challenge.challengeId}:${challenge.code}`).digest("hex").toUpperCase();
  expect(row).toEqual({ digest: expected, expires_at: now + 5 * 60 * 1000 });

  const attempts = await Promise.all([
    post("/auth/verify-otp", challenge),
    post("/auth/verify-otp", challenge),
  ]);
  expect(attempts.map(({ status }) => status).sort()).toEqual([200, 401]);
  expect(attempts.filter((response) => response.headers.has("set-cookie"))).toHaveLength(1);
  expect(db.prepare("SELECT COUNT(*) FROM auth_sessions").pluck().get()).toBe(1);
});

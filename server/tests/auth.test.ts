import { scryptSync } from "node:crypto";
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
const password = "test-password";

beforeEach(async () => {
  db = new Database(":memory:");
  now = Date.now();
  directory = await mkdtemp(join(tmpdir(), "justice-os-auth-"));
  const app = createApp(db, directory, {
    origin,
    secret: signingSecret,
    development: true,
    now: () => now,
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

async function register(email: string) {
  const response = await post("/auth/register", { email, password });
  expect(response.status).toBe(201);
  const cookie = response.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Lax/i);
  return { cookie: cookie.split(";")[0], user: (await response.json()).user };
}

it("registers a normalized email and logs in with the same account", async () => {
  const { user } = await register("  OWNER@example.com ");
  expect(user).toEqual({ id: expect.any(String), email: "owner@example.com" });
  const login = await post("/auth/login", { email: "OWNER@example.com", password });
  expect(login.status).toBe(200);
  expect(await login.json()).toEqual({ user });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const me = await fetch(base + "/auth/me", { headers: { Cookie: cookie } });
  expect(me.headers.get("cache-control")).toBe("no-store");
  expect(await me.json()).toEqual({ user, development: true });
});

it("rejects wrong passwords and unknown accounts with the same response", async () => {
  await register("owner@example.com");
  for (const email of ["owner@example.com", "unknown@example.com"]) {
    const result = await post("/auth/login", { email, password: "wrong-password" });
    expect(result.status).toBe(401);
    expect(result.headers.get("set-cookie")).toBeNull();
    expect(await result.json()).toEqual({ error: "Incorrect email or password." });
  }
  expect(db.prepare("SELECT COUNT(*) FROM auth_sessions").pluck().get()).toBe(1);
});

it("enforces minimum password length and rate limits credential attempts", async () => {
  const email = "owner@example.com";
  expect((await post("/auth/register", { email, password: "1234567" })).status).toBe(400);
  for (let count = 0; count < 29; count++) {
    expect((await post("/auth/login", { email, password })).status).toBe(401);
  }
  expect((await post("/auth/register", { email, password })).status).toBe(429);
  expect(db.prepare("SELECT COUNT(*) FROM users").pluck().get()).toBe(0);
});

it("isolates case documents and gives each user an owned synthetic case", async () => {
  const alice = await register("alice@example.com");
  const bob = await register("bob@example.com");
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
  expect((await fetch(documentUrl, { headers: { Cookie: bob.cookie } })).status).toBe(403);
  const allowed = await fetch(documentUrl, { headers: { Cookie: alice.cookie } });
  expect(allowed.status).toBe(200);
  expect(await allowed.text()).toContain("Private case contents");
});

it("revokes the JWT on logout", async () => {
  const { cookie } = await register("signout@example.com");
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
  expect((await post("/auth/register", { email: user.email, password })).status).toBe(400);
  expect((await post("/auth/login", { email: user.email, password })).status).toBe(401);
});

it.each([
  ["a fake PDF signature", "plain text", 415, "is not a PDF"],
  ["a PDF signature after a preamble", "prefix%PDF-1.7\n", 415, "is not a PDF"],
  ["a truncated PDF signature", "%PDF", 415, "is not a PDF"],
  ["an unreadable PDF", "%PDF-1.7\n", 400, "Could not read"],
  ["a malformed PDF exactly 10 MB in size", "%PDF-" + " ".repeat(10 * 1024 * 1024 - 5), 400, "Could not read"],
  ["a PDF exceeding 10 MB by one byte", "%PDF-" + " ".repeat(10 * 1024 * 1024 - 4), 413, "maximum of 10 MB"],
])("rejects %s before saving a case", async (_label, content, status, message) => {
  const { cookie } = await register("uploader@example.com");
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
  const alice = await register("audit-alice@example.com");
  const bob = await register("audit-bob@example.com");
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
  expect((await fetch(`${url}/audit-log`, { headers: other })).status).toBe(403);
  expect((await fetch(url, { method: "DELETE", headers: other })).status).toBe(403);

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
  "registers an account and allows credentialed preflight from %s",
  async (browserOrigin) => {
    const url = base + "/auth/register";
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
      body: JSON.stringify({ email: "trusted@example.com", password }),
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("access-control-allow-origin")).toBe(browserOrigin);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    expect(response.headers.get("vary")).toMatch(/Origin/i);
    expect(response.headers.get("set-cookie")).toMatch(/HttpOnly/);
  },
);

it("rejects mutations with a missing or foreign origin before registering an account or writing a case", async () => {
  const { cookie } = await register("owner@example.com");
  for (const invalidOrigin of [undefined, "null", "http://localhost:5174", "https://untrusted.example"]) {
    const headers = invalidOrigin ? { Origin: invalidOrigin } : undefined;
    const registration = await fetch(base + "/auth/register", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "blocked@example.com", password }),
    });
    expect(registration.status).toBe(403);
    expect(registration.headers.get("cache-control")).toBe("no-store");
    expect(registration.headers.get("access-control-allow-origin")).toBeNull();
    expect(registration.headers.get("access-control-allow-credentials")).toBeNull();
    const sample = await fetch(base + "/cases/load-sample", {
      method: "POST",
      headers: { ...headers, Cookie: cookie },
    });
    expect(sample.status).toBe(403);
  }
  expect(db.prepare("SELECT 1 FROM users WHERE email = ?").get("blocked@example.com")).toBeUndefined();
  expect(db.prepare("SELECT COUNT(*) FROM cases").pluck().get()).toBe(0);
});

it("rate limits uploads before Multer even when OpenAI analysis is not requested", async () => {
  const { cookie } = await register("upload-limit@example.com");
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await post("/cases", {}, cookie);
    expect(response.status).toBe(415);
  }
  const blocked = await post("/cases", {}, cookie);
  expect(blocked.status).toBe(429);
  expect(blocked.headers.get("x-content-type-options")).toBe("nosniff");
  expect(db.prepare("SELECT COUNT(*) FROM cases").pluck().get()).toBe(0);

  const other = await register("other-uploader@example.com");
  expect((await post("/cases", {}, other.cookie)).status).toBe(415);
});

it("uses per-user salts and creates only one session for concurrent duplicate registrations", async () => {
  const email = "concurrent@example.com";
  const attempts = await Promise.all([
    post("/auth/register", { email, password }),
    post("/auth/register", { email: email.toUpperCase(), password }),
  ]);
  expect(attempts.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect(attempts.filter((response) => response.headers.has("set-cookie"))).toHaveLength(1);
  expect(db.prepare("SELECT COUNT(*) FROM auth_sessions").pluck().get()).toBe(1);

  await register("second@example.com");
  const rows = db.prepare<[], { password_hash: string }>("SELECT password_hash FROM users").all();
  const salts = rows.map(({ password_hash }) => {
    expect(password_hash).toMatch(/^scrypt:[a-f0-9]{32}:[a-f0-9]{64}$/);
    const [, salt, digest] = password_hash.split(":");
    expect(scryptSync(password, Buffer.from(salt, "hex"), 32).toString("hex")).toBe(digest);
    return salt;
  });
  expect(new Set(salts).size).toBe(2);
});

it("preserves legacy identities and rejects attempts to claim a legacy account", async () => {
  db.prepare("INSERT INTO users (id, email) VALUES (?, ?)").run("legacy-id", "legacy@example.com");
  const credentials = { email: "legacy@example.com", password };
  expect((await post("/auth/login", credentials)).status).toBe(401);
  expect((await post("/auth/register", credentials)).status).toBe(409);
  expect(db.prepare("SELECT id, password_hash FROM users").get()).toEqual({
    id: "legacy-id", password_hash: null,
  });
});

it("rejects an expired JWT session", async () => {
  const { cookie } = await register("expiry@example.com");
  now += 8 * 60 * 60 * 1000;
  expect((await post("/cases/load-sample", {}, cookie)).status).toBe(401);
});

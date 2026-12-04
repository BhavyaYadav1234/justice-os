import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { demoLoginReply } from "../src/apiContracts.js";
import { createApp } from "../src/app.js";
import { readAuthConfig } from "../src/runtimeConfig.js";

it("opens private synthetic workspaces for separate production demo logins", async () => {
  const directory = await mkdtemp(join(tmpdir(), "justice-os-demo-"));
  const db = new Database(":memory:");
  vi.stubEnv("NODE_ENV", "production");
  try {
    const origin = "https://justice-os.onrender.com";
    const auth = readAuthConfig({
      NODE_ENV: process.env.NODE_ENV,
      RENDER_EXTERNAL_URL: origin,
      JWT_SECRET: "demo-test-signing-secret-at-least-32-characters",
    }, []);
    const app = createApp(db, directory, auth);
    await request(app).post("/api/auth/demo-login").send({}).expect(403);

    async function demoLogin() {
      const response = await request(app).post("/api/auth/demo-login")
        .set("Origin", origin).send({}).expect(200).expect("Cache-Control", "no-store");
      const [setCookie] = response.get("Set-Cookie")!;
      expect(setCookie).toMatch(/; HttpOnly/);
      expect(setCookie).toMatch(/; Secure/);
      expect(setCookie).toMatch(/; SameSite=Strict/);
      const { user, case: demoCase } = demoLoginReply.parse(response.body);
      expect(user.email).toMatch(/^demo\+[a-f0-9]{32}@justiceos\.local$/);
      expect(demoCase).toMatchObject({ displayId: "JOS-2026-001", isSynthetic: true });
      expect(db.prepare("SELECT password_hash FROM users WHERE id = ?").pluck().get(user.id))
        .toMatch(/^scrypt:[a-f0-9]{32}:[a-f0-9]{64}$/);
      expect(db.prepare("SELECT user_id FROM cases WHERE id = ?").pluck().get(demoCase.id)).toBe(user.id);
      return { user, caseId: demoCase.id, cookie: setCookie.split(";")[0] };
    }

    const first = await demoLogin();
    const second = await demoLogin();
    expect(first.user.id).not.toBe(second.user.id);
    expect(first.caseId).not.toBe(second.caseId);
    for (const [owner, other] of [[first, second], [second, first]]) {
      await request(app).get("/api/auth/me").set("Cookie", owner.cookie)
        .expect(200, { user: owner.user, development: false });
      const list = await request(app).get("/api/cases").set("Cookie", owner.cookie).expect(200);
      expect(list.body.cases.map(({ id }: { id: string }) => id)).toEqual([owner.caseId]);
      await request(app).get(`/api/cases/${owner.caseId}`).set("Cookie", owner.cookie).expect(200);
      const foreign = await request(app).get(`/api/cases/${other.caseId}`).set("Cookie", owner.cookie).expect(404);
      await request(app).get("/api/cases/missing-case").set("Cookie", owner.cookie).expect(404, foreign.text);
    }
  } finally {
    vi.unstubAllEnvs();
    db.close();
    await rm(directory, { recursive: true, force: true });
  }
});

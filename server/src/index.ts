import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createApp } from "./app.js";
import { readAuthConfig } from "./runtimeConfig.js";

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001);
const databasePath = process.env.DATABASE_PATH ??
  fileURLToPath(new URL("../data/justice-os.sqlite", import.meta.url));
const { development, origin, secret, webhook } = readAuthConfig(process.env, process.argv);

if (databasePath !== ":memory:") {
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
}
const db = new Database(databasePath);
const uploadsDirectory = databasePath === ":memory:"
  ? mkdtempSync(join(tmpdir(), "justice-os-uploads-"))
  : join(dirname(databasePath), "justice-os-uploads");
const trustedProxyHops = process.env.TRUSTED_PROXY_HOPS === undefined ? undefined
  : z.coerce.number().int().nonnegative().parse(process.env.TRUSTED_PROXY_HOPS);
const app = createApp(db, uploadsDirectory, {
  secret,
  origin,
  development,
  async deliverCode(email, code) {
    if (!webhook) {
      console.log(`JusticeOS OTP for ${email}: ${code}`);
      return;
    }
    const token = process.env.OTP_DELIVERY_TOKEN;
    const result = await fetch(webhook, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ email, code }),
      signal: AbortSignal.timeout(10_000),
    });
    await result.body?.cancel();
    if (!result.ok) throw new Error("OTP delivery failed");
  },
}, trustedProxyHops);

const server = app.listen(port, "127.0.0.1", (error) => {
  if (error) throw error;
  console.log(`JusticeOS API listening on port ${port}`);
});
server.requestTimeout = 30_000;

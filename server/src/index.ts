import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createApp } from "./app.js";

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001);
const databasePath = process.env.DATABASE_PATH ??
  fileURLToPath(new URL("../data/justice-os.sqlite", import.meta.url));
const development = !process.env.NODE_ENV || process.env.NODE_ENV === "development";
const origin = z.url({ protocol: development ? /^https?$/ : /^https$/ })
  .transform((url) => new URL(url).origin)
  .parse(process.env.APP_ORIGIN ?? (development ? "http://localhost:5173" : undefined));
const secret = development
  ? process.env.JWT_SECRET || randomBytes(32)
  : z.string().min(32).parse(process.env.JWT_SECRET);
const webhook = development ? undefined
  : z.url({ protocol: /^https$/ }).parse(process.env.OTP_DELIVERY_URL);

if (databasePath !== ":memory:") {
  mkdirSync(dirname(databasePath), { recursive: true });
}
const db = new Database(databasePath);
const uploadsDirectory = join(
  databasePath === ":memory:" ? tmpdir() : dirname(databasePath), "justice-os-uploads",
);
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

app.listen(port, "127.0.0.1", (error) => {
  if (error) throw error;
  console.log(`JusticeOS API listening on port ${port}`);
});

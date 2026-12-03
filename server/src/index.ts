import Database from "better-sqlite3";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createApp } from "./app.js";
import { readAuthConfig } from "./runtimeConfig.js";

for (const path of ["../.env", "../../.env"]) {
  const envFile = fileURLToPath(new URL(path, import.meta.url));
  if (existsSync(envFile)) loadEnvFile(envFile);
}

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001);
const host = process.env.HOST || "127.0.0.1";
const databasePath = process.env.DATABASE_PATH ??
  fileURLToPath(new URL("../data/justice-os.sqlite", import.meta.url));
const { development, origin, secret } = readAuthConfig(process.env, process.argv);

if (databasePath !== ":memory:") {
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
}
const db = new Database(databasePath);
const uploadsDirectory = databasePath === ":memory:"
  ? mkdtempSync(join(tmpdir(), "justice-os-uploads-"))
  : join(dirname(databasePath), "justice-os-uploads");
const trustedProxyHops = process.env.TRUSTED_PROXY_HOPS === undefined ? undefined
  : z.coerce.number().int().nonnegative().parse(process.env.TRUSTED_PROXY_HOPS);
const clientDirectory = development ? undefined : fileURLToPath(new URL("../../client/dist/", import.meta.url));
const app = createApp(db, uploadsDirectory, { secret, origin, development }, trustedProxyHops, clientDirectory);

const server = app.listen(port, host, (error) => {
  if (error) throw error;
  console.log(`JusticeOS API listening on port ${port}`);
});
server.requestTimeout = 30_000;

import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createApp } from "./app.js";
import { resolveDataPaths } from "./dataPaths.js";
import { readAuthConfig } from "./runtimeConfig.js";

for (const path of ["../.env", "../../.env"]) {
  const envFile = fileURLToPath(new URL(path, import.meta.url));
  if (existsSync(envFile)) loadEnvFile(envFile);
}

const port = z.coerce.number().int().min(1).max(65535).parse(process.env.PORT ?? 3001);
const host = process.env.HOST || "127.0.0.1";
const { dataDirectory, databasePath, uploadsDirectory } = resolveDataPaths(process.env);
const { development, origin, secret } = readAuthConfig(process.env, process.argv);

mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
const db = new Database(databasePath);
const trustedProxyHops = process.env.TRUSTED_PROXY_HOPS === undefined ? undefined
  : z.coerce.number().int().nonnegative().parse(process.env.TRUSTED_PROXY_HOPS);
const clientDirectory = development ? undefined : fileURLToPath(new URL("../../client/dist/", import.meta.url));
const app = createApp(db, uploadsDirectory, { secret, origin, development }, trustedProxyHops, clientDirectory);

const server = app.listen(port, host, (error) => {
  if (error) throw error;
  console.log(`JusticeOS API listening on port ${port}`);
});
server.requestTimeout = 30_000;

let shuttingDown = false;
function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; closing HTTP server`);
  server.close((error) => {
    if (error) {
      console.error("HTTP server did not close cleanly", error);
      process.exitCode = 1;
    }
    try {
      db.close();
      console.log("SQLite database closed");
    } catch (closeError) {
      console.error("SQLite database did not close cleanly", closeError);
      process.exitCode = 1;
    }
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

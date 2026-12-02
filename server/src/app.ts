import type Database from "better-sqlite3";
import express from "express";
import helmet from "helmet";
import { initializeSchema } from "./db/schema.js";
import { createAuth } from "./routes/auth.js";
import { caseRoutes } from "./routes/cases.js";

export function createApp(
  db: Database.Database,
  uploadsDirectory: string,
  auth: Parameters<typeof createAuth>[1],
  trustedProxyHops?: number,
) {
  initializeSchema(db);
  const { router: authRoutes, requireAuth } = createAuth(db, auth);
  const app = express();
  if (trustedProxyHops !== undefined) app.set("trust proxy", trustedProxyHops);
  app.use(helmet({ strictTransportSecurity: auth.development ? false : undefined }));
  app.get("/api/health", (_request, response) => {
    db.prepare("SELECT 1").get();
    response.json({ status: "ok" });
  });
  app.use("/api/auth", authRoutes);
  app.use("/api/cases", caseRoutes(db, uploadsDirectory, requireAuth));
  return app;
}

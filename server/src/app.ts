import type Database from "better-sqlite3";
import express, { type RequestHandler } from "express";
import helmet from "helmet";
import { initializeSchema } from "./db/schema.js";
import { createAuth } from "./routes/auth.js";
import { respondToError } from "./security/httpError.js";
import { caseRoutes } from "./routes/cases.js";

export function createApp(
  db: Database.Database,
  uploadsDirectory: string,
  auth: Parameters<typeof createAuth>[1] & { origin: string },
  trustedProxyHops?: number,
) {
  initializeSchema(db);
  const { router: authRoutes, requireAuth } = createAuth(db, auth);
  const app = express();
  app.set("env", auth.development ? "development" : "production");
  if (trustedProxyHops !== undefined) app.set("trust proxy", trustedProxyHops);
  app.use(helmet({ strictTransportSecurity: auth.development ? false : undefined }));
  app.get("/api/health", (_request, response) => {
    db.prepare("SELECT 1").get();
    response.json({ status: "ok" });
  });
  const requireSameOrigin: RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.get("Origin") !== auth.origin) {
      response.status(403).json({ error: "Send a same-origin request." });
      return;
    }
    next();
  };
  app.use("/api/auth", requireSameOrigin, authRoutes);
  app.use("/api/cases", requireAuth, requireSameOrigin, caseRoutes(db, uploadsDirectory, auth.secret));
  app.use(respondToError);
  return app;
}

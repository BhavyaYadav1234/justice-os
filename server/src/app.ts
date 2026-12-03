import type Database from "better-sqlite3";
import cors from "cors";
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
  clientDirectory?: string,
) {
  initializeSchema(db);
  const { router: authRoutes, requireAuth } = createAuth(db, auth);
  const app = express();
  app.set("env", auth.development ? "development" : "production");
  if (trustedProxyHops !== undefined) app.set("trust proxy", trustedProxyHops);
  const localHttp = !auth.development && /^http:\/\/localhost(?::\d+)?$/.test(auth.origin);
  app.use(helmet({
    strictTransportSecurity: auth.development || localHttp ? false : undefined,
    contentSecurityPolicy: localHttp ? { directives: { upgradeInsecureRequests: null } } : undefined,
  }));
  const allowedOrigins = new Set([auth.origin]);
  if (auth.development) {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      allowedOrigins.add(`http://${host}:5173`);
    }
  }
  const isTrustedOrigin = (origin: string | undefined) => origin !== undefined && allowedOrigins.has(origin);
  app.use("/api", (_request, response, next) => {
    response.set("Cache-Control", "no-store");
    response.vary("Origin");
    next();
  }, cors({
    credentials: true,
    origin: (origin, accept) => accept(null, isTrustedOrigin(origin)),
    methods: ["GET", "HEAD", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type"],
  }));
  app.get("/api/health", (_request, response) => {
    db.prepare("SELECT 1").get();
    response.json({ status: "ok" });
  });
  const requireSameOrigin: RequestHandler = (request, response, next) => {
    const origin = request.get("Origin");
    const requiresOrigin = !["GET", "HEAD"].includes(request.method) &&
      (request.method !== "OPTIONS" || origin !== undefined);
    if (requiresOrigin && !isTrustedOrigin(origin)) {
      response.status(403).json({ error: "Send a same-origin request." });
      return;
    }
    next();
  };
  app.use("/api/auth", requireSameOrigin, authRoutes);
  app.use("/api/cases", requireAuth, requireSameOrigin, caseRoutes(db, uploadsDirectory, auth.secret));
  app.use("/api/documents", requireAuth, (_request, response) => { response.sendStatus(404); });
  app.use("/uploads", (_request, response) => { response.sendStatus(404); });
  if (!auth.development && clientDirectory) {
    app.use("/api", (_request, response) => { response.sendStatus(404); });
    app.use(express.static(clientDirectory));
  }
  app.use(respondToError);
  return app;
}

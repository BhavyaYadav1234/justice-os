import type Database from "better-sqlite3";
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { json, Router, type CookieOptions, type Request, type RequestHandler, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { rateLimitStore } from "../db/rateLimitStore.js";
import { z } from "zod";
import { HttpError } from "../security/httpError.js";
import { readCase } from "../db/caseResults.js";
import { recordCaseAction } from "../db/caseAudit.js";
import { loadSampleCase } from "../seed/sampleCase.js";
import { sandboxDomain } from "../apiContracts.js";

const sessionLifetime = 8 * 60 * 60 * 1000;
const cookieName = "justiceos_session";
const jwtHeader = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url");
const demoDomain = "@judge.invalid";
const emptyBody = z.strictObject({});
const credentialsInput = z.strictObject({
  email: z.string().trim().max(254).email().toLowerCase(),
  password: z.string().min(8).max(128),
});
const passwordHashPattern = /^scrypt:([a-f0-9]{32}):([a-f0-9]{64})$/;
const dummySalt = randomBytes(16);
const dummyHash = Buffer.alloc(32);

function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

function verifyPassword(password: string, passwordHash: string | null | undefined) {
  const parts = passwordHash?.match(passwordHashPattern);
  const salt = parts ? Buffer.from(parts[1], "hex") : dummySalt;
  const expected = parts ? Buffer.from(parts[2], "hex") : dummyHash;
  const matches = timingSafeEqual(scryptSync(password, salt, expected.length), expected);
  return Boolean(parts) && matches;
}

const jwtClaims = z.object({ sub: z.uuid(), jti: z.uuid(), exp: z.number().int() });

interface User {
  id: string;
  email: string;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: User;
  }
}

export function authenticatedUser(request: Request): User {
  if (!request.user) throw new HttpError(401, "Sign in to continue.");
  return request.user;
}

interface AuthOptions {
  secret: string | Buffer;
  development: boolean;
  now?: () => number;
}

export function createAuth(db: Database.Database, options: AuthOptions) {
  const now = options.now ?? Date.now;
  const cookieOptions: CookieOptions = {
    httpOnly: true, sameSite: options.development ? "lax" : "strict", secure: !options.development, path: "/api",
  };
  const sign = (value: string) => createHmac("sha256", options.secret).update(value).digest();
  const insertUser = db.prepare<[string, string, string | null], User>(`
    INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)
    ON CONFLICT (email) DO NOTHING RETURNING id, email
  `);
  const findCredentials = db.prepare<[string], User & { password_hash: string | null }>(`
    SELECT id, email, password_hash FROM users WHERE email = ?
  `);

  function createSession(user: User) {
    const jti = randomUUID();
    const exp = Math.floor((now() + sessionLifetime) / 1000);
    db.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(now());
    db.prepare("INSERT INTO auth_sessions (id, user_id, expires_at) VALUES (?, ?, ?)")
      .run(jti, user.id, exp * 1000);
    const payload = Buffer.from(JSON.stringify({ sub: user.id, jti, exp })).toString("base64url");
    const unsigned = `${jwtHeader}.${payload}`;
    return `${unsigned}.${sign(unsigned).toString("base64url")}`;
  }

  function sendSession(response: Response, user: User, token: string, data = {}) {
    response.cookie(cookieName, token, {
      ...cookieOptions, maxAge: sessionLifetime,
    });
    response.json({ user, ...data });
  }

  function readSession(request: Request) {
    const token = request.headers.cookie?.split(";").map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    const parts = token?.split(".");
    if (!parts || parts.length !== 3) return;
    const [header, payload, signature] = parts;
    if (header !== jwtHeader || !/^[\w-]{43}$/.test(signature)) return;
    const signatureBytes = Buffer.from(signature, "base64url");
    if (!timingSafeEqual(sign(`${header}.${payload}`), signatureBytes)) return;
    try {
      const claims = jwtClaims.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString()));
      if (claims.success && claims.data.exp * 1000 > now()) return claims.data;
    } catch {
      return;
    }
  }

  function sessionUser(request: Request) {
    const session = readSession(request);
    if (session) {
      return db.prepare<[string, string, number], User>(`
        SELECT users.id, users.email FROM users
        JOIN auth_sessions ON auth_sessions.user_id = users.id
        WHERE users.id = ? AND auth_sessions.id = ? AND auth_sessions.expires_at > ?
      `).get(session.sub, session.jti, now());
    }
  }

  const requireAuth: RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "no-store");
    request.user = sessionUser(request);
    if (!request.user) {
      response.status(401).json({ error: "Sign in to continue." });
      return;
    }
    next();
  };

  const router = Router();
  const limitAuth = rateLimit({
    store: rateLimitStore(db, "auth"),
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many sign-in requests. Try again later." },
  });
  router.use((request, response, next) => {
    if (request.method === "POST" && !request.is("application/json")) {
      response.status(415).json({ error: "Send a JSON request." });
      return;
    }
    next();
  }, json({ limit: "4kb" }));

  router.get("/me", (request, response) => {
    response.json({ user: sessionUser(request) ?? null, development: options.development });
  });

  const register = db.transaction((email: string, passwordHash: string) => {
    const user = insertUser.get(randomUUID(), email, passwordHash);
    if (user) return { user, token: createSession(user) };
  });

  router.post("/register", limitAuth, (request, response) => {
    const input = credentialsInput.safeParse(request.body);
    if (!input.success || input.data.email.endsWith(demoDomain) || input.data.email.endsWith(sandboxDomain)) {
      response.status(400).json({ error: "Enter a valid email and a password with 8 to 128 characters." });
      return;
    }

    const session = register.immediate(input.data.email, hashPassword(input.data.password));
    if (!session) {
      response.status(409).json({ error: "An account already exists for that email." });
      return;
    }
    sendSession(response.status(201), session.user, session.token);
  });

  router.post("/login", limitAuth, (request, response) => {
    const input = credentialsInput.safeParse(request.body);
    const user = input.success ? findCredentials.get(input.data.email) : undefined;
    if (!input.success || !verifyPassword(input.data.password, user?.password_hash) || !user) {
      response.status(401).json({ error: "Incorrect email or password." });
      return;
    }

    const identity = { id: user.id, email: user.email };
    sendSession(response, identity, createSession(identity));
  });

  const requireEmptyBody: RequestHandler = (request, response, next) => {
    if (!emptyBody.safeParse(request.body).success) {
      response.status(400).json({ error: "Send an empty JSON object." });
      return;
    }
    next();
  };

  const createDemoSession = db.transaction((email: string, passwordHash: string) => {
    const user = insertUser.get(randomUUID(), email, passwordHash);
    if (!user) throw new Error("Could not create a demo account.");
    const sample = loadSampleCase(db, user.id);
    recordCaseAction(db, sample.id, user.id, "demo_loaded");
    const demoCase = readCase(db, sample.id, user.id);
    return { user, token: createSession(user), demoCase };
  });

  router.post("/demo-login", limitAuth, requireEmptyBody, (_request, response) => {
    const email = `demo+${randomBytes(16).toString("hex")}${sandboxDomain}`;
    const { user, token, demoCase } = createDemoSession.immediate(email, hashPassword(randomBytes(32).toString("hex")));
    sendSession(response, user, token, { case: demoCase });
  });

  router.post("/logout", requireEmptyBody, (request, response) => {
    const session = readSession(request);
    if (session) db.prepare("DELETE FROM auth_sessions WHERE id = ? AND user_id = ?").run(session.jti, session.sub);
    response.clearCookie(cookieName, cookieOptions).sendStatus(204);
  });

  if (options.development) {
    router.post("/demo", limitAuth, requireEmptyBody, (_request, response) => {
      const user = insertUser.get(randomUUID(), `judge-${randomUUID()}${demoDomain}`, null)!;
      sendSession(response, user, createSession(user));
    });
  }

  return { router, requireAuth };
}

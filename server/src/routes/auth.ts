import type Database from "better-sqlite3";
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { json, Router, type CookieOptions, type Request, type RequestHandler, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { rateLimitStore } from "../db/rateLimitStore.js";
import { z } from "zod";
import { HttpError } from "../security/httpError.js";

const otpLifetime = 5 * 60 * 1000;
const sessionLifetime = 8 * 60 * 60 * 1000;
const cookieName = "justiceos_session";
const jwtHeader = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url");
const demoDomain = "@judge.invalid";
const emptyBody = z.strictObject({});
const emailInput = z.strictObject({ email: z.string().trim().max(254).email().toLowerCase() });
const verificationInput = z.strictObject({
  challengeId: z.uuid(),
  code: z.string().regex(/^\d{6}$/),
});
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
  deliverCode: (email: string, code: string) => void | Promise<void>;
  now?: () => number;
}

interface Challenge {
  email: string;
  code_hash: Buffer;
  expires_at: number;
  attempts: number;
  used: number;
}

export function createAuth(db: Database.Database, options: AuthOptions) {
  const now = options.now ?? Date.now;
  const cookieOptions: CookieOptions = {
    httpOnly: true, sameSite: options.development ? "lax" : "strict", secure: !options.development, path: "/api",
  };
  const sign = (value: string) => createHmac("sha256", options.secret).update(value).digest();
  const hashCode = (id: string, code: string) => sign(`otp:${id}:${code}`);

  const findOrCreateUser = (email: string): User => db.prepare<[string, string], User>(`
    INSERT INTO users (id, email) VALUES (?, ?)
    ON CONFLICT (email) DO UPDATE SET email = excluded.email RETURNING id, email
  `).get(randomUUID(), email)!;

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

  function sendSession(response: Response, user: User, token: string) {
    response.cookie(cookieName, token, {
      ...cookieOptions, maxAge: sessionLifetime,
    });
    response.json({ user });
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

  const reserveChallenge = db.transaction((email: string, id: string, code: string) => {
    const time = now();
    db.prepare("DELETE FROM otp_challenges WHERE expires_at <= ?").run(time);
    return db.prepare(`
      INSERT INTO otp_challenges (email, id, code_hash, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (email) DO NOTHING
    `).run(email, id, hashCode(id, code), time + otpLifetime).changes === 1;
  });

  const verifyChallenge = db.transaction((id: string, code: string) => {
    const challenge = db.prepare<[string], Challenge>(`
      SELECT email, code_hash, expires_at, attempts, used FROM otp_challenges WHERE id = ?
    `).get(id);
    if (!challenge || challenge.used || challenge.expires_at <= now()) return { status: 401 } as const;
    if (challenge.attempts >= 3) return { status: 429 } as const;

    if (!timingSafeEqual(hashCode(id, code), challenge.code_hash)) {
      db.prepare("UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = ?").run(id);
      return { status: challenge.attempts === 2 ? 429 : 401 } as const;
    }

    db.prepare("UPDATE otp_challenges SET used = 1 WHERE id = ?").run(id);
    const user = findOrCreateUser(challenge.email);
    return { status: 200, user, token: createSession(user) } as const;
  });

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

  router.get("/session", (request, response) => {
    response.json({ user: sessionUser(request) ?? null, development: options.development });
  });

  router.post("/request-otp", limitAuth, async (request, response) => {
    const input = emailInput.safeParse(request.body);
    if (!input.success || input.data.email.endsWith(demoDomain)) {
      response.status(400).json({ error: "Enter a valid email address." });
      return;
    }

    const { email } = input.data;
    const id = randomUUID();
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    if (!reserveChallenge.immediate(email, id, code)) {
      response.status(429).json({ error: "A code was recently issued. Wait five minutes before requesting another." });
      return;
    }

    try {
      await options.deliverCode(email, code);
    } catch {
      db.prepare("DELETE FROM otp_challenges WHERE id = ?").run(id);
      response.status(503).json({ error: "Could not send a code. Try again." });
      return;
    }
    response.status(202).json({ challengeId: id });
  });

  router.post("/verify-otp", limitAuth, (request, response) => {
    const input = verificationInput.safeParse(request.body);
    if (!input.success) {
      response.status(400).json({ error: "Enter the six-digit code." });
      return;
    }

    const result = verifyChallenge.immediate(input.data.challengeId, input.data.code);
    if (result.status !== 200) {
      response.status(result.status).json({ error: result.status === 429
        ? "Too many attempts. Wait until the code expires before requesting another."
        : "The code is incorrect, expired, or already used." });
      return;
    }
    sendSession(response, result.user, result.token);
  });

  const requireEmptyBody: RequestHandler = (request, response, next) => {
    if (!emptyBody.safeParse(request.body).success) {
      response.status(400).json({ error: "Send an empty JSON object." });
      return;
    }
    next();
  };

  router.post("/logout", requireEmptyBody, (request, response) => {
    const session = readSession(request);
    if (session) db.prepare("DELETE FROM auth_sessions WHERE id = ? AND user_id = ?").run(session.jti, session.sub);
    response.clearCookie(cookieName, cookieOptions).sendStatus(204);
  });

  if (options.development) {
    router.post("/demo", limitAuth, requireEmptyBody, (_request, response) => {
      const user = findOrCreateUser(`judge-${randomUUID()}${demoDomain}`);
      sendSession(response, user, createSession(user));
    });
  }

  return { router, requireAuth };
}

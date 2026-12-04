import { randomBytes } from "node:crypto";
import { z } from "zod";

export function readAuthConfig(env: NodeJS.ProcessEnv, args: readonly string[]) {
  const development = env.NODE_ENV === "development" ||
    (env.NODE_ENV === undefined && args.includes("--development"));
  const localHttp = env.ALLOW_LOCAL_HTTP === "true";
  const configuredOrigin = env.CLIENT_ORIGIN ?? env.APP_ORIGIN ??
    (development ? "http://localhost:5173" : env.RENDER_EXTERNAL_URL ?? (localHttp ? "http://localhost:5000" : undefined));
  const url = z.url({ protocol: /^https?$/ }).safeParse(configuredOrigin);
  if (!url.success) throw new Error("Set CLIENT_ORIGIN to a valid public URL.");
  const parsedOrigin = new URL(url.data);
  if (parsedOrigin.protocol === "http:" && !development && !(localHttp && parsedOrigin.hostname === "localhost")) {
    throw new Error("CLIENT_ORIGIN must use HTTPS in production.");
  }
  const origin = parsedOrigin.origin;
  const secret = development ? env.JWT_SECRET || randomBytes(32)
    : z.string().min(32, "Set JWT_SECRET to at least 32 characters.").parse(env.JWT_SECRET ?? "");
  return { development, origin, secret };
}

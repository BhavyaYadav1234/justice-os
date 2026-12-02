import { randomBytes } from "node:crypto";
import { z } from "zod";

export function readAuthConfig(env: NodeJS.ProcessEnv, args: readonly string[]) {
  const development = env.NODE_ENV === "development" ||
    (env.NODE_ENV === undefined && args.includes("--development"));
  const origin = z.url({ protocol: development ? /^https?$/ : /^https$/ })
    .transform((url) => new URL(url).origin)
    .parse(env.CLIENT_ORIGIN ?? env.APP_ORIGIN ?? (development ? "http://localhost:5173" : undefined));
  const secret = development ? env.JWT_SECRET || randomBytes(32) : z.string().min(32).parse(env.JWT_SECRET);
  const webhook = development ? undefined : z.url({ protocol: /^https$/ }).parse(env.OTP_DELIVERY_URL);
  return { development, origin, secret, webhook };
}

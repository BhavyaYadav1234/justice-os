import { ArrowRight, KeyRound, Scale } from "lucide-react";
import { useState, type FormEvent } from "react";

import { loginReply, otpReply, readApiReply, sessionReply, type SessionUser } from "../../server/src/apiContracts";
export type { SessionUser } from "../../server/src/apiContracts";

async function authFetch(endpoint: string, body?: object) {
  return fetch(`/api/auth/${endpoint}`, {
    credentials: "include",
    ...(body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }),
  });
}

export async function fetchSession() {
  return readApiReply(await authFetch("session"), sessionReply, "Could not check your session.");
}

export async function logout() {
  const response = await authFetch("logout", {});
  if (response.status !== 204) throw new Error("Could not sign out.");
}

async function login(endpoint: "verify-otp" | "demo", body: object) {
  return readApiReply(await authFetch(endpoint, body), loginReply, "Could not sign in.");
}

export function Login({ development, onLogin }: {
  development: boolean;
  onLogin: (user: SessionUser) => void;
}) {
  const [email, setEmail] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      if (challengeId) {
        const { user } = await login("verify-otp", { challengeId, code });
        onLogin(user);
      } else {
        const challenge = await readApiReply(await authFetch("request-otp", { email: email.trim() }),
          otpReply, "Could not request a sign-in code.");
        setChallengeId(challenge.challengeId);
      }
    });
  }

  return <main className="content auth-layout">
    <section className="panel auth-card" aria-labelledby="auth-heading">
      <div className="brand"><span><Scale size={22} /></span>Justice<strong>OS</strong></div>
      <div className="auth-heading">
        <h1 id="auth-heading">{challengeId ? "Enter your sign-in code" : "Sign in to JusticeOS"}</h1>
        <p>{challengeId
          ? development ? "Find your six-digit code in the server console. It expires in five minutes."
            : <>We sent a six-digit code to <strong>{email}</strong>. It expires in five minutes.</>
          : "Use your email address to request a one-time sign-in code."}</p>
      </div>
      <form className="auth-form" onSubmit={submit}>
        {challengeId ? (
          <label key="code">Verification code
            <input autoFocus className="otp-input" value={code} inputMode="numeric" autoComplete="one-time-code"
              pattern="[0-9]{6}" maxLength={6} required
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
          </label>
        ) : (
          <label key="email">Email address
            <input type="email" autoComplete="email" value={email} required maxLength={254}
              placeholder="you@example.com" onChange={(event) => setEmail(event.target.value)} />
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy} type="submit">
          {busy ? "Please wait…" : challengeId ? "Verify and sign in" : "Send sign-in code"}<ArrowRight size={17} />
        </button>
      </form>
      {challengeId ? (
        <button className="top-action auth-back" type="button" disabled={busy} onClick={() => {
          setChallengeId("");
          setCode("");
          setError("");
        }}>Use another email or request a new code</button>
      ) : development && (
        <div className="auth-demo">
          <button className="button secondary" disabled={busy} type="button" onClick={() => void run(async () => {
            const { user } = await login("demo", {});
            onLogin(user);
          })}><KeyRound size={17} />Demo Judge Quick-Login</button>
        </div>
      )}
    </section>
  </main>;
}

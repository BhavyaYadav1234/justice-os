import { ArrowRight, KeyRound, Scale } from "lucide-react";
import { useState, type FormEvent } from "react";

import {
  demoLoginReply, loginReply, readApiReply, sessionReply, type CaseData, type SessionUser,
} from "../../server/src/apiContracts";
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
  return readApiReply(await authFetch("me"), sessionReply, "Could not check your session.");
}

export async function logout() {
  const response = await authFetch("logout", {});
  if (response.status !== 204) throw new Error("Could not sign out.");
}

async function login(endpoint: "register" | "login" | "demo", body: object) {
  return readApiReply(await authFetch(endpoint, body), loginReply, "Could not sign in.");
}

export function Login({ development, onLogin }: {
  development: boolean;
  onLogin: (user: SessionUser, initialCase?: CaseData) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creatingAccount, setCreatingAccount] = useState(false);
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
      const { user } = await login(creatingAccount ? "register" : "login", { email: email.trim(), password });
      onLogin(user);
    });
  }

  return <main className="content auth-layout">
    <section className="panel auth-card" aria-labelledby="auth-heading">
      <div className="brand"><span><Scale size={22} /></span>Justice<strong>OS</strong></div>
      <div className="auth-heading">
        <h1 id="auth-heading">{creatingAccount ? "Create your JusticeOS account" : "Sign in to JusticeOS"}</h1>
      </div>
      <form className="auth-form" onSubmit={submit}>
        <label>Email address
          <input type="email" autoComplete="username" value={email} required maxLength={254}
            placeholder="you@example.com" onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label>Password
          <input type="password" autoComplete={creatingAccount ? "new-password" : "current-password"}
            value={password} required minLength={creatingAccount ? 8 : undefined} maxLength={128}
            aria-describedby={creatingAccount ? "password-hint" : undefined}
            onChange={(event) => setPassword(event.target.value)} />
          {creatingAccount && <small id="password-hint">Use at least 8 characters.</small>}
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy} type="submit">
          {busy ? "Please wait…" : creatingAccount ? "Create Account" : "Sign In"}<ArrowRight size={17} />
        </button>
      </form>
      {!creatingAccount && <div className="auth-demo">
        <button className="button secondary" disabled={busy} type="button" aria-describedby="demo-hint"
          onClick={() => void run(async () => {
            const demo = await readApiReply(await authFetch("demo-login", {}), demoLoginReply,
              "Could not open the demo sandbox.");
            onLogin(demo.user, demo.case);
          })}>
          <KeyRound size={17} />Try Instant Demo (No Sign-Up Needed)
        </button>
        <p id="demo-hint">Opens pre-loaded case JOS-2026-001 in an isolated sandbox</p>
      </div>}
      <button className="top-action auth-back" type="button" disabled={busy} onClick={() => {
        setCreatingAccount(!creatingAccount);
        setPassword("");
        setError("");
      }}>{creatingAccount ? "Already have an account? Sign In" : "New to JusticeOS? Create Account"}</button>
      {development && (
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

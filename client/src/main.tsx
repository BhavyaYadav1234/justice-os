import { type CaseList } from "../../server/src/apiContracts";
import { Activity, FileCheck2, History, LoaderCircle, LogOut, Plus, Scale } from "lucide-react";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CaseCreation } from "./CaseCreation";
import { Workspace } from "./Workspace";
import { caseSessionExpired, listCases, loadCase, requestCase, type CaseData } from "./caseData";
import { fetchSession, logout, Login, type SessionUser } from "./Login";
import "./styles.css";

interface Session {
  user: SessionUser | null;
  development: boolean;
}

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionError, setSessionError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [sessionCheck, setSessionCheck] = useState(0);

  useEffect(() => {
    let current = true;
    fetchSession().then((result) => {
      if (current) setSession(result);
    }).catch(() => {
      if (current) setSessionError("Could not check your session.");
    });
    return () => { current = false; };
  }, [sessionCheck]);

  useEffect(() => {
    const expire = () => setSession((current) => current && { ...current, user: null });
    window.addEventListener(caseSessionExpired, expire);
    return () => window.removeEventListener(caseSessionExpired, expire);
  }, []);

  async function signOut() {
    setSigningOut(true);
    setSessionError("");
    try {
      await logout();
      setSession((current) => current && { ...current, user: null });
    } catch {
      setSessionError("Could not sign out. Try again.");
    } finally {
      setSigningOut(false);
    }
  }

  if (!session) return <main className="content auth-layout">
    {sessionError ? <div className="panel auth-card">
      <p className="error" role="alert">{sessionError}</p>
      <button className="top-action auth-back" type="button" onClick={() => {
        setSessionError("");
        setSessionCheck((value) => value + 1);
      }}>Try again</button>
    </div> : <p role="status">Checking your session…</p>}
  </main>;
  if (!session.user) return <Login development={session.development}
    onLogin={(user) => {
      setSessionError("");
      setSession({ ...session, user });
    }} />;
  return <CaseApp key={session.user.id} onLogout={signOut} signingOut={signingOut} sessionError={sessionError} />;
}

function CaseApp({ onLogout, signingOut, sessionError }: {
  onLogout: () => void;
  signingOut: boolean;
  sessionError: string;
}) {
  const [activeCase, setActiveCase] = useState<CaseData | null>(null);
  const [deletionStatus, setDeletionStatus] = useState("");
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [error, setError] = useState("");

  const [saved, setSaved] = useState<CaseList | null>(null);
  const [savedBusy, setSavedBusy] = useState(false);
  const [savedError, setSavedError] = useState("");

  useEffect(() => {
    if (activeCase) return;
    const controller = new AbortController();
    setSavedError("");
    void listCases(null, controller.signal).then(setSaved).catch(() => {
      if (!controller.signal.aborted) setSavedError("Could not load saved cases.");
    });
    return () => controller.abort();
  }, [activeCase]);

  async function browseSaved(caseId?: string) {
    setSavedBusy(true);
    setSavedError("");
    try {
      if (caseId) openCase(await loadCase(caseId));
      else {
        const page = await listCases(saved?.nextCursor);
        setSaved({ cases: [...(saved?.cases ?? []), ...page.cases], nextCursor: page.nextCursor });
      }
    } catch (cause) {
      setSavedError(cause instanceof Error ? cause.message : "Could not load saved cases.");
    } finally {
      setSavedBusy(false);
    }
  }

  function openCase(data: CaseData) {
    setDeletionStatus("");
    setActiveCase(data);
    window.scrollTo(0, 0);
  }

  async function loadDemo() {
    setLoadingDemo(true);
    setError("");
    try {
      openCase(await requestCase("/api/cases/load-sample"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the demo case.");
    } finally {
      setLoadingDemo(false);
    }
  }

  return <>
    <header className="site-header">
      <div className="content topbar">
        <button type="button" className="brand" onClick={() => {
          setActiveCase(null);
          window.scrollTo(0, 0);
        }} aria-label="JusticeOS home"><span><Scale size={22} /></span>Justice<strong>OS</strong></button>
        <div className="top-actions">
          <a className="top-action" href="#new-case" onClick={() => {
            if (activeCase) {
              setActiveCase(null);
              requestAnimationFrame(() => document.getElementById("new-case")?.scrollIntoView());
            }
          }}><Plus size={18} />New case</a>
          <button className="top-action" type="button" disabled={signingOut} onClick={onLogout}>
            <LogOut size={17} />Sign out
          </button>
        </div>
      </div>
    </header>
    {sessionError && <p className="content error session-error" role="alert">{sessionError}</p>}
    {activeCase ? <Workspace key={activeCase.id} data={activeCase} onHome={() => setActiveCase(null)}
      onDeleted={(cleanupPending) => {
        setActiveCase(null);
        setDeletionStatus(cleanupPending
          ? "Case removed. The server will retry cleanup of its uploaded files."
          : "Case and uploaded files deleted.");
        window.scrollTo(0, 0);
      }} /> : (
      <main className="content landing">
        {deletionStatus && <p className="panel deletion-status" role="status">{deletionStatus}</p>}
        <section className="hero">
          <div className="hero-copy">
            <div className="hero-kicker"><Activity size={17} />Medical reimbursement</div>
            <h1>From rejection<br />to <em>resolution.</em></h1>
            <p>Understand why your claim was rejected, track recurring objections, and prepare an appeal backed by evidence.</p>
            <button className="button primary" type="button" disabled={loadingDemo} onClick={loadDemo}>
              {loadingDemo ? <LoaderCircle className="spin" size={19} /> : <Scale size={19} />}
              {loadingDemo ? "Loading demo case…" : "Load Demo Case (JOS-2026-001)"}
            </button>
            {error && <p className="hero-error" role="alert">{error}</p>}
          </div>
          <div className="hero-visual" aria-hidden="true">
            <div className="hero-document">
              <div className="preview-heading"><span className="icon-box"><FileCheck2 size={23} /></span>
                <div><strong>Rejection Replay</strong><span>JOS-2026-001</span></div></div>
              <div className="preview-lines"><div><b>1</b><span>Original invoice missing</span></div>
                <div><b>2</b><span>Signature mismatch</span></div>
                <div><b>3</b><span>Original invoice missing</span><History size={16} /></div></div>
              <div className="preview-footer"><span />Recurring objection</div>
            </div>
          </div>
        </section>
        {(saved?.cases.length || savedError) ? <section className="creation panel">
          <div className="section-heading"><h2>Your cases</h2></div>
          {savedError && <p className="error" role="alert">{savedError}</p>}
          <ul className="saved-cases">{saved?.cases.map((item) => <li key={item.id}>
            <button type="button" className="top-action" disabled={savedBusy} onClick={() => void browseSaved(item.id)}>
              {item.institution} · {item.isSynthetic ? "Synthetic demo" : item.category}
            </button>
          </li>)}</ul>
          {saved?.nextCursor && <button type="button" className="button secondary" disabled={savedBusy}
            onClick={() => void browseSaved()}>Load more cases</button>}
        </section> : null}
        <CaseCreation onCreated={openCase} />
      </main>
    )}
    <footer className="content site-footer"><Scale size={16} /><span>JusticeOS</span></footer>
  </>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

import { Activity, FileCheck2, History, LoaderCircle, Plus, Scale } from "lucide-react";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { CaseCreation } from "./CaseCreation";
import { Workspace } from "./Workspace";
import { requestCase, type CaseData } from "./caseData";
import "./styles.css";

function App() {
  const [activeCase, setActiveCase] = useState<CaseData | null>(null);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [error, setError] = useState("");

  function openCase(data: CaseData) {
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
        <a className="top-action" href="#new-case" onClick={() => {
          if (activeCase) {
            setActiveCase(null);
            requestAnimationFrame(() => document.getElementById("new-case")?.scrollIntoView());
          }
        }}><Plus size={18} />New case</a>
      </div>
    </header>
    {activeCase ? <Workspace key={activeCase.id} data={activeCase} onHome={() => setActiveCase(null)} /> : (
      <main className="content landing">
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
        <CaseCreation onCreated={openCase} />
      </main>
    )}
    <footer className="content site-footer"><Scale size={16} /><span>JusticeOS</span><span>Drafts require human review</span></footer>
  </>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

import { CaseCreation } from "./CaseCreation";
import {
  AlertTriangle, Check, ClipboardList, FileText, FolderOpen, History, LayoutDashboard,
  PackageOpen, Route, ShieldCheck, Trash2,
} from "lucide-react";
import { useState, type CSSProperties } from "react";
import {
  calculateAppealReadinessScore, type AppealReadinessInput,
} from "../../server/src/engines/readinessScorer";
import { analysisReply, previewReply, readApiReply, type AnalysisPreview } from "../../server/src/apiContracts";
import { currentRound, dateLabel, fetchCaseAction, missingEvidence, money, type CaseData, type Citation, type Evidence } from "./caseData";
import { initialLetter, Modal, ResolutionDrawer } from "./ResolutionDrawer";
import { CaseAuditTrail } from "./CaseAuditTrail";
import { caseChecklistItems, initialReadinessChecks, matchingEvidence } from "./caseReadiness";
import { EscalationNavigator } from "./EscalationNavigator";

type ChecklistGroup = "requiredDocuments" | "rejectionGroundsAddressed" | "supportingEvidenceMapped" | "rulesVerified";

const checklistGroups: { key: ChecklistGroup; name: string; max: number }[] = [
  { key: "requiredDocuments", name: "Required documents", max: 30 },
  { key: "rejectionGroundsAddressed", name: "Rejection grounds addressed", max: 25 },
  { key: "supportingEvidenceMapped", name: "Supporting evidence mapped", max: 20 },
  { key: "rulesVerified", name: "Rules verified", max: 15 },
];

const tabs = [
  { name: "Case analysis", icon: LayoutDashboard },
  { name: "Rejection Replay", icon: History },
  { name: "Documents", icon: FolderOpen },
  { name: "Escalation", icon: Route },
] as const;

function Readiness({ data, onEvidenceReview }: {
  data: CaseData;
  onEvidenceReview: (key: string, checked: boolean) => void;
}) {
  const groups = caseChecklistItems(data);
  const [checks, setChecks] = useState<AppealReadinessInput>(() => initialReadinessChecks(groups));
  const { score, breakdown } = calculateAppealReadinessScore(checks);
  return <section className="panel readiness">
    <div className="section-heading"><span className="icon-box"><ClipboardList size={20} /></span>
      <div><h2>Appeal Readiness</h2><p>Check each item as you verify it.</p></div></div>
    <div className="gauge-wrap">
      <div className="gauge" style={{ "--progress": `${score}%` } as CSSProperties}
        role="meter" aria-label="Appeal Readiness Score" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100}>
        <div><strong>{score}</strong><span>/ 100</span></div>
      </div>
    </div>
    <div className="checklist">{checklistGroups.map(({ key, name, max }, index) =>
      <details key={key} open={index === 0 || undefined}>
        <summary><span>{name}</span><strong>{breakdown[key]} / {max}</strong></summary>
        {groups[key].length === 0 && <p className="small muted">No objections available to review.</p>}
        {groups[key].map((item, itemIndex) => <label className="check-label" key={itemIndex}>
          <input type="checkbox" checked={checks[key][itemIndex]} onChange={(event) => {
            const checked = event.currentTarget.checked;
            const objection = currentRound(data).objections[itemIndex];
            if (key === "supportingEvidenceMapped" && objection) onEvidenceReview(objection.objectionKey, checked);
            setChecks((previous) => ({
              ...previous, [key]: previous[key].map((value, i) => i === itemIndex ? checked : value),
            }));
          }} /><span>{item.label}</span>
        </label>)}
      </details>
    )}
      <details><summary><span>Procedure and deadline</span><strong>{breakdown.procedureAndDeadlineVerified} / 10</strong></summary>
        {([["procedureVerified", "Submission procedure verified"], ["deadlineVerified", "Deadline verified"]] as const)
          .map(([key, name]) => <label key={key} className="check-label">
            <input type="checkbox" checked={checks[key]} onChange={(event) => {
              const checked = event.currentTarget.checked;
              setChecks((previous) => ({ ...previous, [key]: checked }));
            }} /><span>{name}</span></label>)}
      </details>
    </div>
  </section>;
}

export function Workspace({ data: initialData, onHome, onDeleted }: {
  data: CaseData; onHome: () => void; onDeleted: (cleanupPending: boolean) => void;
}) {
  const [data, setData] = useState(initialData);
  const [preview, setPreview] = useState<AnalysisPreview | null>(null);
  const [addingRound, setAddingRound] = useState(false);
  const [roundBusy, setRoundBusy] = useState(false);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [reviewedEvidence, setReviewedEvidence] = useState<ReadonlySet<string>>(new Set());
  const [tab, setTab] = useState<(typeof tabs)[number]["name"]>("Case analysis");
  const [drawer, setDrawer] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [letter, setLetter] = useState(() => initialLetter(data));
  const [source, setSource] = useState<Citation | null>(null);
  const current = currentRound(data);
  const selectedDocument = source && data.documents.find((document) => document.id === source.documentId);
  const repeated = data.replay.filter((item) => item.flag === "recurring_unresolved_objection" || item.priorRounds?.length);

  function openEvidence(item: Evidence | Citation) {
    setSource({ ...item, documentId: String(item.documentId) });
  }

  async function deleteCase() {
    setDeleting(true);
    setDeleteError("");
    try {
      const response = await fetchCaseAction(data.id, "", { method: "DELETE" });
      if (!response.ok) throw new Error("Case deletion failed");
      onDeleted(response.status === 202);
    } catch {
      setDeleteError("Could not delete the case. Try again.");
    } finally {
      setDeleting(false);
    }
  }

  async function reviewAnalysis() {
    setAnalysisBusy(true);
    setAnalysisError("");
    try {
      const response = await fetchCaseAction(data.id, "/analysis-preview", { method: "POST" });
      setPreview(await readApiReply(response, previewReply, "Could not prepare the redacted preview."));
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : "Could not prepare the redacted preview.");
    } finally {
      setAnalysisBusy(false);
    }
  }

  async function confirmAnalysis() {
    if (!preview) return;
    setAnalysisBusy(true);
    setAnalysisError("");
    try {
      const response = await fetchCaseAction(data.id, "/analysis", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approval: preview.approval }),
      });
      const result = await readApiReply(response, analysisReply, "Could not complete the analysis.");
      updateCase(result.case);
      setPreview(null);
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : "Could not complete the analysis.");
    } finally {
      setAnalysisBusy(false);
    }
  }

  function updateCase(updated: CaseData) {
    setLetter((value) => value === initialLetter(data) ? initialLetter(updated) : value);
    setReviewedEvidence(new Set());
    setData(updated);
  }

  function evidenceButton(item: Evidence | Citation, index: number) {
    const document = data.documents.find((doc) => doc.id === String(item.documentId));
    return <button className="extract-button" key={index} type="button" onClick={() => openEvidence(item)}>
      <FileText size={18} /><span><strong>{document?.filename ?? "Case document"}</strong>
      <span className="extract-copy">“{item.extract}”</span></span><small>p. {item.pageNumber}</small>
    </button>;
  }

  return <main className="workspace content">
    <button type="button" className="home-link" onClick={onHome}>Cases / <strong>Workspace</strong></button>
    <header className="workspace-heading">
      <div><div className="case-labels"><span className="mono">{data.displayId ?? data.id}</span>
        {data.isSynthetic && <span className="badge blue">Synthetic demo</span>}</div>
        <h1>{data.category ?? "Medical reimbursement"}</h1><p>{data.institution}</p></div>
      <div className="workspace-actions">
        <button type="button" className="button secondary" disabled={analysisBusy} onClick={() => setAddingRound(true)}>
          Add Next Rejection Round
        </button>
        <button type="button" className="button secondary" aria-expanded={auditOpen} onClick={() => setAuditOpen(true)}>
          <History size={18} />Case Audit Trail
        </button>
        <button type="button" className="button primary" onClick={() => setDrawer(true)}>
          <PackageOpen size={19} />Resolution package
        </button>
      </div>
    </header>
    <nav className="workspace-nav" aria-label="Case workspace">
      {tabs.map(({ name, icon: Icon }) => <button type="button" key={name} aria-pressed={tab === name}
        onClick={() => setTab(name)}><Icon size={18} />{name}</button>)}
    </nav>
    <div hidden={tab !== "Case analysis"} className="analysis-grid">
      <div className="analysis-main">
        <section className="amount panel">
          <div><p>Disputed amount</p><strong>{money(data.disputedAmountPaise)}</strong>
            <span>of {money(data.claimAmountPaise)} claimed
              {data.approvedAmountPaise != null && ` · ${money(data.approvedAmountPaise)} approved`}</span></div>
          <span className="amount-round">Round {current.roundNumber} <span>·</span> {dateLabel(current.rejectionDate)}</span>
        </section>
        <section className="objections">
          <div className="section-heading"><div><h2>Objection by objection</h2>
            <p>Review the grounds and their linked evidence.</p></div></div>
          {data.analysisAvailable && <button className="button secondary" type="button"
            disabled={analysisBusy} onClick={() => void reviewAnalysis()}>Review redacted analysis preview</button>}
          {analysisError && !preview && <p role="alert" className="error">{analysisError}</p>}
          {data.financialComparison?.discrepancies.some(({ code }) => code === "approved_exceeds_claimed") &&
            <p className="error">The approved amount exceeds the claimed amount. Check both figures.</p>}
          {data.analysisMessage && <p className="panel empty">{data.analysisMessage}</p>}
          {!data.analysisMessage && current.objections.length === 0 && <p className="panel empty">No objections are available to review.</p>}
          {current.objections.map((item) => {
            const evidence = matchingEvidence(data, current.roundNumber, item.objectionKey);
            const reviewed = reviewedEvidence.has(item.objectionKey) || data.isSynthetic && !current.analysisMode && evidence.length > 0;
            const missing = missingEvidence(item, reviewed);
            const recurring = repeated.some((entry) => entry.objection.objectionKey === item.objectionKey);
            return <article className={`panel objection ${recurring ? "recurring" : ""}`} key={item.objectionKey}>
              <div className="objection-meta"><span>{item.category}</span>
                {recurring && <span className="badge amber"><History size={14} />Recurring objection</span>}</div>
              <h3>{item.description}</h3>
              <div className="rule-status">
                {item.ruleVerification === "Verified" ? <span className="badge green"><ShieldCheck size={14} />Rule verified</span>
                  : <span className="badge amber"><AlertTriangle size={14} />Verification required</span>}
              </div>
              {item.notice && evidenceButton(item.notice, -2)}
              {item.rule && evidenceButton(item.rule, -1)}
              {evidence.map(evidenceButton)}
              {missing && <p className="missing"><AlertTriangle size={17} /><span><strong>Missing evidence</strong> · {missing}</span></p>}
            </article>;
          })}
        </section>
      </div>
      <Readiness key={`${current.roundNumber}-${current.analysisMode}`} data={data} onEvidenceReview={(key, checked) => {
        setReviewedEvidence((previous) => {
          const next = new Set(previous);
          if (checked) next.add(key);
          else next.delete(key);
          return next;
        });
      }} />
    </div>
    {addingRound && <Modal title="Add Next Rejection Round" busy={roundBusy} onClose={() => setAddingRound(false)}>
      <CaseCreation onBusyChange={setRoundBusy} nextRound={{ caseId: data.id, earliestDate: current.rejectionDate, currentRound: current.roundNumber }} onCreated={(updated) => {
        updateCase(updated);
        setAddingRound(false);
        setAnalysisError("");
        setTab(updated.analysisAvailable ? "Case analysis" : "Rejection Replay");
      }} />
    </Modal>}
    {tab === "Rejection Replay" && <section className="replay-view">
      <div className="section-heading"><span className="icon-box"><History size={21} /></span><div>
        <h2>Rejection Replay</h2><p>Compare rejection grounds and corrective submissions across rounds.</p></div></div>
      {repeated.length > 0 && <div className="replay-alert" role="status">
        <AlertTriangle size={22} /><div><strong>{repeated.length} recurring {repeated.length === 1 ? "objection" : "objections"}</strong>
          <p>{repeated.map(({ objection }) => objection.description).join(" · ")}</p></div>
      </div>}
      <ol className="timeline">
        {data.rounds.map((round) => <li key={round.roundNumber}>
          <span className="timeline-node" aria-hidden="true">{round.roundNumber}</span>
          <article className="panel timeline-card">
            <div className="timeline-heading"><h3>Round {round.roundNumber}</h3><time dateTime={round.rejectionDate}>{dateLabel(round.rejectionDate)}</time></div>
            {round.objections.length === 0 && <p className="muted">No extracted objections.</p>}
            {round.objections.map((objection) => {
              const recurrence = repeated.find((entry) => entry.objection.objectionKey === objection.objectionKey);
              const prior = recurrence?.priorCorrections.some((correction) => correction.roundNumber === round.roundNumber);
              return <div key={objection.objectionKey} className={prior || recurrence && round === current ? "timeline-ground highlighted" : "timeline-ground"}>
                <span>{objection.description}</span>
                {prior ? <span className="badge amber">Previously addressed</span>
                  : recurrence && round === current ? <span className="badge red">Reappeared</span> : null}
              </div>;
            })}
            {round.correctiveAction && <p className="corrective"><Check size={17} />{round.correctiveAction}
              {round.submittedAt && <span> · {dateLabel(round.submittedAt)}</span>}</p>}
          </article>
        </li>)}
      </ol>
    </section>}
    <div hidden={tab !== "Escalation"}>
      <EscalationNavigator rejectionDate={current.rejectionDate} />
    </div>
    {tab === "Documents" && <section className="panel documents">
      <div className="section-heading"><span className="icon-box"><FolderOpen size={20} /></span><div>
        <h2>Case documents</h2><p>Open a document to review its extracted text.</p></div></div>
      {data.documents.map((document) => <button key={document.id} type="button" className="extract-button"
        onClick={() => setSource({ documentId: document.id, pageNumber: document.pages[0]?.pageNumber ?? 1, extract: "" })}>
        <FileText size={20} /><span><strong>{document.filename}</strong>
          <span className="muted">{document.kind.replaceAll("_", " ")}{document.roundNumber ? ` · Round ${document.roundNumber}` : ""}</span></span>
        <small>{document.pages.length} {document.pages.length === 1 ? "page" : "pages"}</small>
      </button>)}
    </section>}
    {source && <Modal title={selectedDocument?.filename ?? "Document extract"} onClose={() => setSource(null)}>
      <div className="document-body">
        {selectedDocument?.pdfUrl && <a className="button secondary" href={selectedDocument.pdfUrl}>
          <FileText size={17} />Download original PDF
        </a>}
        {source.extract && <blockquote><strong>Linked extract · Page {source.pageNumber}</strong><p>{source.extract}</p></blockquote>}
        {selectedDocument?.pages.length ? [...selectedDocument.pages].sort((a, b) =>
          Number(b.pageNumber === source.pageNumber) - Number(a.pageNumber === source.pageNumber))
          .map((page) => <details key={page.pageNumber} open={source.pageNumber === page.pageNumber || undefined}>
            <summary>Page {page.pageNumber}</summary><p>{page.text.trim() || "No selectable text found on this page."}</p>
          </details>) : <p>No extracted text available.</p>}
      </div>
    </Modal>}
    {drawer && <ResolutionDrawer data={data} letter={letter} setLetter={setLetter} onClose={() => setDrawer(false)} />}
    {preview && <Modal title="Review redacted text before sending" onClose={() => {
      setPreview(null);
      setAnalysisError("");
    }} busy={analysisBusy} drawer>
      <div className="drawer-body">
        <p>OpenAI will receive the excerpts below and use them to identify findings. Review each excerpt for personal details before sending. Close this preview to keep the text local.</p>
        {preview.documents.flatMap((document) => document.pages.map((page) => <details key={`${document.id}:${page.pageNumber}`} open>
          <summary>{data.documents.find(({ id }) => id === document.id)?.filename ?? "Document"} · Page {page.pageNumber}</summary>
          <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{page.text}</p>
        </details>))}
        {analysisError && <p role="alert" className="error">{analysisError}</p>}
      </div>
      <div className="drawer-footer">
        <button className="button primary" type="button" disabled={analysisBusy} onClick={() => void confirmAnalysis()}>
          {analysisBusy ? "Analyzing…" : "Send reviewed excerpts"}
        </button>
      </div>
    </Modal>}
    {auditOpen && <CaseAuditTrail caseId={data.id} onClose={() => setAuditOpen(false)} />}
    <div className="case-delete">
      <button type="button" className="button danger-outline" onClick={() => {
        setDeleteError("");
        setConfirmDelete(true);
      }}><Trash2 size={17} />Delete case</button>
    </div>
    {confirmDelete && <Modal title="Permanently delete this case?" onClose={() => setConfirmDelete(false)} busy={deleting}>
      <div className="document-body">
        <p>This removes case {data.displayId ?? data.id}, its uploaded files, and its audit trail from JusticeOS.</p>
        {deleteError && <p className="error" role="alert">{deleteError}</p>}
        <div className="workspace-actions confirm-actions">
          <button type="button" className="button secondary" autoFocus disabled={deleting}
            onClick={() => setConfirmDelete(false)}>Cancel</button>
          <button type="button" className="button danger" disabled={deleting}
            onClick={() => void deleteCase()}>{deleting ? "Deleting…" : "Permanently delete case"}</button>
        </div>
      </div>
    </Modal>}
  </main>;
}

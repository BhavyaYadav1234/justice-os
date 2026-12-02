import {
  AlertTriangle, Check, ClipboardList, FileText, FolderOpen, History, LayoutDashboard,
  PackageOpen, Route, ShieldCheck, Trash2,
} from "lucide-react";
import { useState, type CSSProperties } from "react";
import {
  calculateAppealReadinessScore, type AppealReadinessInput,
} from "../../server/src/engines/readinessScorer";
import { dateLabel, fetchCaseAction, missingEvidence, money, type CaseData, type Citation, type Evidence } from "./caseData";
import { initialLetter, Modal, ResolutionDrawer } from "./ResolutionDrawer";
import { CaseAuditTrail } from "./CaseAuditTrail";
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

function matches(data: CaseData, round: number, key: string) {
  return data.evidenceMappings.filter((mapping) => mapping.roundNumber === round && mapping.objectionKey === key);
}

function checklistItems(data: CaseData) {
  const current = data.rounds.at(-1)!;
  const grounds = current.objections;
  return {
    requiredDocuments: [
      { label: "Rejection notice", initial: data.documents.some((doc) => doc.kind === "rejection_notice") },
      { label: "Claim application", initial: data.documents.some((doc) => doc.filename === "Original_reimbursement_application.pdf") },
      { label: "Supporting documents complete", initial: false },
    ],
    rejectionGroundsAddressed: grounds.map((item) => ({ label: item.description, initial: Boolean(item.addressedAt) })),
    supportingEvidenceMapped: grounds.map((item) => ({
      label: item.description, initial: matches(data, current.roundNumber, item.objectionKey).length > 0,
    })),
    rulesVerified: grounds.map((item) => ({ label: item.description, initial: item.ruleVerification === "Verified" })),
  };
}

function Readiness({ data }: { data: CaseData }) {
  const groups = checklistItems(data);
  const [checks, setChecks] = useState<AppealReadinessInput>({
    requiredDocuments: groups.requiredDocuments.map((item) => item.initial),
    rejectionGroundsAddressed: groups.rejectionGroundsAddressed.map((item) => item.initial),
    supportingEvidenceMapped: groups.supportingEvidenceMapped.map((item) => item.initial),
    rulesVerified: groups.rulesVerified.map((item) => item.initial),
    procedureVerified: false, deadlineVerified: false,
  });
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

export function Workspace({ data, onHome, onDeleted }: {
  data: CaseData; onHome: () => void; onDeleted: (cleanupPending: boolean) => void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number]["name"]>("Case analysis");
  const [drawer, setDrawer] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [letter, setLetter] = useState(() => initialLetter(data));
  const [source, setSource] = useState<Citation | null>(null);
  const current = data.rounds.at(-1)!;
  const selectedDocument = source && data.documents.find((document) => document.id === source.documentId);
  const repeated = data.replay.filter((item) => item.flag === "recurring_unresolved_objection");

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
        <h1>Medical reimbursement</h1><p>{data.institution}</p></div>
      <div className="workspace-actions">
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
            <span>of {money(data.claimAmountPaise)} claimed</span></div>
          <span className="amount-round">Round {current.roundNumber} <span>·</span> {dateLabel(current.rejectionDate)}</span>
        </section>
        <section className="objections">
          <div className="section-heading"><div><h2>Objection by objection</h2>
            <p>Review the grounds and their linked evidence.</p></div></div>
          {data.analysisMessage && <p className="panel empty">{data.analysisMessage}</p>}
          {!data.analysisMessage && current.objections.length === 0 && <p className="panel empty">No objections are available to review.</p>}
          {current.objections.map((item) => {
            const evidence = matches(data, current.roundNumber, item.objectionKey);
            const missing = missingEvidence(item, evidence.length > 0);
            const recurring = repeated.some((entry) => entry.objection.objectionKey === item.objectionKey);
            return <article className={`panel objection ${recurring ? "recurring" : ""}`} key={item.objectionKey}>
              <div className="objection-meta"><span>{item.category}</span>
                {recurring && <span className="badge amber"><History size={14} />Recurring objection</span>}</div>
              <h3>{item.description}</h3>
              <div className="rule-status">
                {item.ruleVerification === "Verified" ? <span className="badge green"><ShieldCheck size={14} />Rule verified</span>
                  : <span className="badge amber"><AlertTriangle size={14} />Verification required</span>}
              </div>
              {item.rule && evidenceButton(item.rule, -1)}
              {evidence.map(evidenceButton)}
              {missing && <p className="missing"><AlertTriangle size={17} /><span><strong>Missing evidence</strong> · {missing}</span></p>}
            </article>;
          })}
        </section>
      </div>
      <Readiness data={data} />
    </div>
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

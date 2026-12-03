import { Download, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { caseReply, readApiReply } from "../../server/src/apiContracts";
import { dateLabel, fetchCaseAction, money, type CaseData } from "./caseData";

export function Modal({ title, children, onClose, drawer = false, busy = false }: {
  title: string; children: ReactNode; onClose: () => void; drawer?: boolean; busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return <dialog ref={dialog} className={drawer ? "drawer" : "document-modal"} aria-label={title}
    onClose={onClose} onCancel={(event) => { if (busy) event.preventDefault(); }}>
    <div className="drawer-heading"><h2>{title}</h2><button className="icon-button" type="button" disabled={busy}
      aria-label="Close" onClick={onClose}><X size={22} /></button></div>
    {children}
  </dialog>;
}

export function chronology(data: CaseData) {
  return data.rounds.flatMap((round) => [
    { date: round.rejectionDate, description: `Round ${round.roundNumber} rejection notice issued` },
    ...(round.correctiveAction && round.submittedAt
      ? [{ date: round.submittedAt, description: round.correctiveAction }] : []),
  ]).sort((a, b) => a.date.localeCompare(b.date));
}

export function initialLetter(data: CaseData) {
  if (data.appealDraft) return data.appealDraft;
  const grounds = data.rounds.at(-1)?.objections ?? [];
  return [
    `To the Reviewing Officer, ${data.institution}`,
    `Subject: Request for review of medical reimbursement case ${data.displayId ?? data.id}`,
    `I request a review of the ${money(data.disputedAmountPaise)} disputed portion of my ${money(data.claimAmountPaise)} reimbursement claim.`,
    ...grounds.map((ground) => {
      const evidence = data.evidenceMappings.filter((mapping) =>
        mapping.roundNumber === data.rounds.at(-1)?.roundNumber && mapping.objectionKey === ground.objectionKey,
      );
      const filenames = evidence.map((item) => data.documents
        .find((document) => document.id === String(item.documentId))?.filename).filter(Boolean);
      return [
        ground.description,
        filenames.length ? `Please review the attached evidence: ${[...new Set(filenames)].join(", ")}.` : "",
        ground.ruleVerification === "Verification required"
          ? "Verification required. Please identify the applicable rule and explain how it applies to this claim." : "",
      ].filter(Boolean).join("\n");
    }),
    `Requested outcome: ${data.desiredOutcome}.`,
    "Thank you for reviewing this request. Please provide a written response.",
    "Sincerely,\n[Claimant name]",
  ].join("\n\n");
}

async function downloadPackage(data: CaseData, letter: string, signal: AbortSignal) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF();
  let y = 23;
  function write(text: string, size = 11, bold = false) {
    pdf.setFont("helvetica", bold ? "bold" : "normal");
    pdf.setFontSize(size);
    pdf.setTextColor("#0f172a");
    for (const line of pdf.splitTextToSize(text.replaceAll("₹", "INR ").replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'").replace(/[–—]/g, "-"), 174) as string[]) {
      if (y > 273) {
        pdf.addPage();
        y = 23;
      }
      pdf.text(line, 18, y);
      y += size * 0.52;
    }
    y += 4;
  }
  pdf.setProperties({ title: `JusticeOS Resolution Package - ${data.displayId ?? data.id}` });
  write("JusticeOS Resolution Package", 21, true);
  write(`${data.displayId ?? data.id}${data.isSynthetic ? " | Synthetic demo" : ""}`);
  write("Appeal letter", 15, true);
  write(letter);
  write("Evidence index", 15, true);
  for (const [index, document] of data.documents.entries()) {
    write(`${index + 1}. ${document.filename}${document.roundNumber ? ` (Round ${document.roundNumber})` : ""}`);
    const mappings = data.evidenceMappings.filter((item) => String(item.documentId) === document.id);
    for (const mapping of mappings) write(`Round ${mapping.roundNumber}, p. ${mapping.pageNumber}: ${mapping.extract}`);
  }
  write("Chronology", 15, true);
  for (const entry of chronology(data)) write(`${dateLabel(entry.date)}: ${entry.description}`);
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page).setFontSize(9).setTextColor("#64748b");
    pdf.text(`${page} / ${pages}`, 192, 286, { align: "right" });
  }
  signal.throwIfAborted();
  pdf.save(`JusticeOS-${data.displayId ?? data.id}-Resolution-Package.pdf`);
}

export function ResolutionDrawer({ data, letter, setLetter, onClose }: {
  data: CaseData; letter: string; setLetter: (letter: string) => void; onClose: () => void;
}) {
  const [tab, setTab] = useState("Appeal letter");
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const pendingExport = useRef<AbortController>();
  useEffect(() => () => pendingExport.current?.abort(), []);
  return <Modal title="Resolution package" onClose={onClose} drawer>
    <div className="drawer-tabs" aria-label="Package sections">
      {["Appeal letter", "Evidence index", "Chronology"].map((name) =>
        <button type="button" key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}
    </div>
    <div className="drawer-body">
      {tab === "Appeal letter" && <label className="letter-label">Edit formal appeal letter
        <textarea value={letter} onChange={(event) => setLetter(event.target.value)} rows={17} /></label>}
      {tab === "Evidence index" && <ol className="drawer-list">{data.documents.map((document) => {
        const pages = [...new Set(data.evidenceMappings.filter((item) => String(item.documentId) === document.id)
          .map((item) => item.pageNumber))].sort((a, b) => a - b);
        return <li key={document.id}><strong>{document.filename}</strong>
          <span>{pages.length ? `Mapped pages ${pages.join(", ")}` : "Case document"}</span></li>;
      })}</ol>}
      {tab === "Chronology" && <ol className="drawer-list">{chronology(data).map((entry, index) =>
        <li key={index}><strong>{dateLabel(entry.date)}</strong><span>{entry.description}</span></li>)}</ol>}
    </div>
    <div className="drawer-footer">
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="button primary" disabled={exporting} onClick={async () => {
        setExporting(true);
        setError("");
        const controller = new AbortController();
        pendingExport.current = controller;
        try {
          const response = await fetchCaseAction(data.id, "/export", { signal: controller.signal });
          const authorized = await readApiReply(response, caseReply, "Could not export this case.");
          await downloadPackage(authorized, letter, controller.signal);
        } catch (cause) {
          if (!controller.signal.aborted) {
            setError(cause instanceof Error ? cause.message : "Could not generate the PDF. Try again.");
          }
        } finally {
          if (!controller.signal.aborted) setExporting(false);
        }
      }}><Download size={18} />{exporting ? "Generating PDF…" : "Download Resolution Package (PDF)"}</button>
    </div>
  </Modal>;
}

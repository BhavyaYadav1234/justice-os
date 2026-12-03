import { FileText, FolderPlus, LoaderCircle, UploadCloud, X } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { caseReply, readApiReply } from "../../server/src/apiContracts";
import { fetchCaseAction, requestCase, toPaise, type CaseData } from "./caseData";

type Kind = "rejection_notice" | "supporting" | "policy";
interface Upload { file: File; kind: Kind }

export function CaseCreation({ onCreated, nextRound, onBusyChange }: {
  onCreated: (value: CaseData) => void;
  onBusyChange?: (busy: boolean) => void;
  nextRound?: { caseId: string; earliestDate: string; currentRound: number };
}) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const requestId = useRef<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  function selectFiles(files: FileList | null) {
    if (!files) return;
    const incoming = [...files];
    if (incoming.some((file) => !file.name.toLowerCase().endsWith(".pdf") || file.size > 10 * 1024 * 1024)) {
      setError("Choose PDF files up to 10 MB each.");
      return;
    }
    if (uploads.length + incoming.length > 10) {
      setError("You can attach up to 10 PDFs.");
      return;
    }
    const totalBytes = [...uploads.map(({ file }) => file), ...incoming].reduce((total, file) => total + file.size, 0);
    if (totalBytes > 25 * 1024 * 1024) {
      setError("The PDFs must be 25 MB or less in total.");
      return;
    }
    setError("");
    requestId.current = null;
    setUploads([...uploads, ...incoming.map((file, index): Upload => ({
      file, kind: uploads.length === 0 && index === 0 ? "rejection_notice" : "supporting",
    }))]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    onBusyChange?.(true);
    try {
      const fields = new FormData(event.currentTarget);
      if (!uploads.some((item) => item.kind === "rejection_notice")) {
        setError("Add at least one PDF marked as a rejection notice.");
        return;
      }
      const body = new FormData();
      body.set("rejectionDate", String(fields.get("rejectionDate")));
      if (!nextRound) {
        const claimed = toPaise(fields.get("claim"));
        const approved = toPaise(fields.get("approved"));
        if (claimed === undefined || claimed <= 0 || approved === undefined) {
          setError("Enter a positive claim amount and a valid approved amount.");
          return;
        }
        for (const name of ["category", "institution", "desiredOutcome"]) {
          const value = String(fields.get(name)).trim();
          if (value) body.set(name, value);
        }
        body.set("claimAmountPaise", String(claimed));
        body.set("approvedAmountPaise", String(approved));
      } else if (fields.get("approved")) {
        const approved = toPaise(fields.get("approved"));
        if (approved === undefined) {
          setError("Enter a valid approved amount.");
          return;
        }
        body.set("approvedAmountPaise", String(approved));
      }
      for (const { file, kind } of uploads) {
        body.append("documents", file);
        body.append("kind", kind);
      }
      if (nextRound) {
        body.set("requestId", requestId.current ??= crypto.randomUUID());
        body.set("expectedRound", String(nextRound.currentRound));
        const response = await fetchCaseAction(nextRound.caseId, "/rounds", { method: "POST", body });
        onCreated(await readApiReply(response, caseReply, "Could not add the rejection round."));
      } else {
        onCreated(await requestCase("/api/cases", body));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (nextRound ? "Could not add the rejection round." : "Could not create the case."));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return (
    <section id={nextRound ? undefined : "new-case"} className={nextRound ? undefined : "creation panel"}>
      {!nextRound && <div className="section-heading"><span className="icon-box"><FolderPlus size={21} /></span>
        <div><h2>Create a case</h2><p>Enter your claim details and attach the relevant PDFs.</p></div>
      </div>}
      <form onSubmit={submit} onChange={() => { requestId.current = null; }}>
        <fieldset disabled={busy} className="case-form">
          {!nextRound && <>
            <label>Category<input name="category" defaultValue="Medical reimbursement" required maxLength={100} /></label>
            <label>Institution<input name="institution" placeholder="Reimbursement office" required maxLength={150} /></label>
            <label>Claimed amount (₹)<input name="claim" inputMode="decimal" pattern="[0-9]{1,12}([.][0-9]{1,2})?" placeholder="350000" required /></label>
            <label>Approved amount (₹)<input name="approved" inputMode="decimal" pattern="[0-9]{1,12}([.][0-9]{1,2})?" placeholder="150000" required /></label>
            <label className="full">Desired outcome<textarea name="desiredOutcome" rows={2} placeholder="Recover the disputed reimbursement" maxLength={500} /></label>
          </>}
          {nextRound && <label>Updated approved amount (₹)
            <input name="approved" inputMode="decimal" pattern="[0-9]{1,12}([.][0-9]{1,2})?" placeholder="Optional" />
          </label>}
          <label className="full">Rejection notice date<input type="date" name="rejectionDate" min={nextRound?.earliestDate} required /></label>
          <div className="full">
            <input ref={picker} type="file" accept=".pdf,application/pdf" multiple hidden onChange={(event) => {
              selectFiles(event.target.files);
              event.target.value = "";
            }} />
            <button type="button" className="dropzone" onClick={() => picker.current?.click()}
              onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
                event.preventDefault();
                selectFiles(event.dataTransfer.files);
              }}>
              <UploadCloud size={25} /><strong>Drop PDFs here or browse files</strong>
              <span>Up to 10 files · 10 MB each · 25 MB total</span>
            </button>
            {uploads.length > 0 && <ul className="uploads">{uploads.map(({ file, kind }, index) => (
              <li key={index}><FileText size={18} /><span>{file.name}</span>
                <select aria-label={`Document type for ${file.name}`} value={kind} onChange={(event) => {
                  setUploads(uploads.map((item, itemIndex) => itemIndex === index
                    ? { ...item, kind: event.target.value as Kind } : item));
                }}>
                  <option value="rejection_notice">Rejection notice</option>
                  <option value="supporting">Supporting evidence</option>
                  <option value="policy">Policy</option>
                </select>
                <button type="button" className="icon-button" aria-label={`Remove ${file.name}`}
                  onClick={() => {
                    requestId.current = null;
                    setUploads(uploads.filter((_, itemIndex) => index !== itemIndex));
                  }}><X size={18} /></button>
              </li>
            ))}</ul>}
          </div>
          {error && <p className="error full" role="alert">{error}</p>}
          <div className="full"><button className="button primary" type="submit">
            {busy ? <LoaderCircle className="spin" size={18} /> : <FolderPlus size={18} />}
            {busy ? "Processing PDFs…" : nextRound ? "Add rejection round" : "Create case"}
          </button></div>
        </fieldset>
      </form>
    </section>
  );
}

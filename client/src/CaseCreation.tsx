import { FileText, FolderPlus, LoaderCircle, UploadCloud, X } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { requestCase, type CaseData } from "./caseData";

type Kind = "rejection_notice" | "supporting" | "policy";
interface Upload { file: File; kind: Kind }

function toPaise(value: string) {
  const [rupees, fraction = ""] = value.split(".");
  return BigInt(rupees) * 100n + BigInt(fraction.padEnd(2, "0"));
}

export function CaseCreation({ onCreated }: { onCreated: (value: CaseData) => void }) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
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
    setError("");
    setUploads([...uploads, ...incoming.map((file, index): Upload => ({
      file, kind: uploads.length === 0 && index === 0 ? "rejection_notice" : "supporting",
    }))]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const fields = new FormData(event.currentTarget);
    const body = new FormData();
    for (const name of ["institution", "desiredOutcome", "rejectionDate"]) {
      body.set(name, String(fields.get(name)));
    }
    if (!uploads.some((item) => item.kind === "rejection_notice")) {
      setError("Add at least one PDF marked as a rejection notice.");
      return;
    }
    if (toPaise(String(fields.get("disputed"))) > toPaise(String(fields.get("claim")))) {
      setError("The disputed amount cannot exceed the claim amount.");
      return;
    }
    body.set("claimAmountPaise", String(toPaise(String(fields.get("claim")))));
    body.set("disputedAmountPaise", String(toPaise(String(fields.get("disputed")))));
    body.set("analyze", fields.has("analyze") ? "true" : "false");
    for (const { file, kind } of uploads) {
      body.append("documents", file);
      body.append("kind", kind);
    }
    setBusy(true);
    try {
      onCreated(await requestCase("/api/cases", body));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the case.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="new-case" className="creation panel">
      <div className="section-heading"><span className="icon-box"><FolderPlus size={21} /></span>
        <div><h2>Create a case</h2><p>Enter your claim details and attach the relevant PDFs.</p></div>
      </div>
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="case-form">
          <label>Institution<input name="institution" placeholder="Reimbursement office" required maxLength={150} /></label>
          <label>Rejection notice date<input type="date" name="rejectionDate" required /></label>
          <label>Claim amount (₹)<input name="claim" inputMode="decimal" pattern="[0-9]{1,12}([.][0-9]{1,2})?" placeholder="350000" required /></label>
          <label>Disputed amount (₹)<input name="disputed" inputMode="decimal" pattern="[0-9]{1,12}([.][0-9]{1,2})?" placeholder="200000" required /></label>
          <label className="full">Desired outcome<textarea name="desiredOutcome" rows={2} placeholder="Recover the disputed reimbursement" required maxLength={500} /></label>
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
              <span>Up to 10 files · 10 MB each</span>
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
                  onClick={() => setUploads(uploads.filter((_, itemIndex) => index !== itemIndex))}><X size={18} /></button>
              </li>
            ))}</ul>}
          </div>
          <label className="check-label full"><input type="checkbox" name="analyze" defaultChecked={false} />
            <span>Send extracted PDF text to OpenAI for automated analysis. JusticeOS masks recognized Aadhaar, PAN, and phone numbers first.</span></label>
          {error && <p className="error full" role="alert">{error}</p>}
          <div className="full"><button className="button primary" type="submit">
            {busy ? <LoaderCircle className="spin" size={18} /> : <FolderPlus size={18} />}
            {busy ? "Creating case…" : "Create case"}
          </button></div>
        </fieldset>
      </form>
    </section>
  );
}

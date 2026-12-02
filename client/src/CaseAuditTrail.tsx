import { useEffect, useState } from "react";
import { fetchCaseAction } from "./caseData";
import { Modal } from "./ResolutionDrawer";

const actionLabels: Record<string, string> = {
  case_created: "Case created",
  demo_loaded: "Synthetic case loaded",
  document_uploaded: "Document uploaded",
  document_downloaded: "Original document downloaded",
  analysis_completed: "Automated analysis completed",
  analysis_failed: "Automated analysis did not complete verification",
  analysis_unavailable: "Automated analysis unavailable",
};

interface AuditEntry {
  id: number;
  action: string;
  timestamp: string;
}

export function CaseAuditTrail({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetchCaseAction(caseId, "/audit-log", { signal: controller.signal });
        if (!response.ok) throw new Error("Audit request failed");
        const { entries } = await response.json();
        if (!controller.signal.aborted) setEntries(entries);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [caseId, attempt]);

  return <Modal title="Case Audit Trail" drawer onClose={onClose}>
    <div className="drawer-body">
      {error ? <><p className="error" role="alert">Could not load the audit trail.</p>
        <button type="button" className="button secondary" onClick={() => {
          setError(false);
          setAttempt((value) => value + 1);
        }}>Try again</button></> : entries === null ? <p role="status">Loading audit trail…</p>
        : entries.length === 0 ? <p className="muted">No actions have been recorded for this case.</p>
          : <ol className="drawer-list">{entries.map(({ id, action, timestamp }) => <li key={id}>
            <strong>{actionLabels[action] ?? action}</strong>
            <time dateTime={timestamp}>{new Date(timestamp).toLocaleString()}</time>
          </li>)}</ol>}
    </div>
  </Modal>;
}

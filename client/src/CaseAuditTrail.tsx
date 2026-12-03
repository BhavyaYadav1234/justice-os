import { useEffect, useState } from "react";
import { auditReply, readApiReply, type AuditEntry } from "../../server/src/apiContracts";
import { fetchCaseAction } from "./caseData";
import { Modal } from "./ResolutionDrawer";

const actionLabels: Record<string, string> = {
  round_added: "Rejection round added",
  case_exported: "Case exported",
  case_created: "Case created",
  demo_loaded: "Synthetic case loaded",
  document_uploaded: "Document uploaded",
  document_downloaded: "Original document downloaded",
  analysis_completed: "Document analysis completed",
  analysis_failed: "Automated analysis did not complete verification",
  analysis_unavailable: "Automated analysis unavailable",
};

export function CaseAuditTrail({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageRequest, setPageRequest] = useState<{ before?: number }>({});

  useEffect(() => {
    const controller = new AbortController();
    const { before } = pageRequest;
    async function load() {
      try {
        const path = before === undefined ? "/audit-log" : `/audit-log?before=${before}`;
        const response = await fetchCaseAction(caseId, path, { signal: controller.signal });
        const page = await readApiReply(response, auditReply, "Could not load the audit trail.");
        if (controller.signal.aborted) return;
        setEntries((previous) => before === undefined ? page.entries : [...(previous ?? []), ...page.entries]);
        setNextCursor(page.nextCursor);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [caseId, pageRequest]);

  function requestPage(before?: number) {
    setError(false);
    setLoading(true);
    setPageRequest({ before });
  }

  return <Modal title="Case Audit Trail" drawer onClose={onClose}>
    <div className="drawer-body">
      {entries?.length === 0 && <p className="muted">No actions have been recorded for this case.</p>}
      {!!entries?.length && <ol className="drawer-list">{entries.map(({ id, action, timestamp }) => <li key={id}>
        <strong>{actionLabels[action] ?? action}</strong>
        <time dateTime={timestamp}>{new Date(timestamp).toLocaleString()}</time>
      </li>)}</ol>}
      {loading && <p role="status">Loading audit trail…</p>}
      {error && <p className="error" role="alert">Could not load the audit trail.</p>}
    </div>
    {(error || nextCursor !== null) && <div className="drawer-footer">
      <button type="button" className="button secondary" disabled={loading}
        onClick={() => requestPage(error ? pageRequest.before : nextCursor ?? undefined)}>
        {error ? "Try again" : "Load older actions"}
      </button>
    </div>}
  </Modal>;
}

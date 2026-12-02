import { useState } from "react";
import { evaluateEscalation, type EscalationTimeline } from "../../server/src/engines/escalationNavigator";
import { dateLabel, toPaise } from "./caseData";

function todayInIndia() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  return ["year", "month", "day"].map((part) => parts.find(({ type }) => type === part)?.value).join("-");
}

export function EscalationNavigator({ rejectionDate }: { rejectionDate: string }) {
  const [timeline, setTimeline] = useState<Omit<EscalationTimeline, "asOf">>({ insuranceCase: false });
  const [compensation, setCompensation] = useState("");
  const result = evaluateEscalation({
    ...timeline,
    asOf: todayInIndia(),
    compensationPaise: toPaise(compensation),
  });
  const update = (fields: Partial<typeof timeline>) => setTimeline((previous) => ({ ...previous, ...fields }));

  return <section className="panel case-tools" aria-labelledby="escalation-heading">
    <div className="section-heading"><div><h2 id="escalation-heading">Escalation Navigator</h2>
      <p>Latest claim rejection · {dateLabel(rejectionDate)}. Eligibility depends on the insurer grievance dates below.</p>
    </div></div>
    <label className="check-label"><input type="checkbox" checked={timeline.insuranceCase}
      onChange={(event) => update({ insuranceCase: event.target.checked })} />
      This dispute concerns an insurance policy or insurance broker in India
    </label>
    {timeline.insuranceCase && <div className="case-form escalation-form">
      <label>Grievance sent<input type="date" value={timeline.sent ?? ""}
        onChange={(event) => update({ sent: event.target.value })} /></label>
      <label>Insurer received grievance<input type="date" value={timeline.received ?? ""}
        onChange={(event) => update({ received: event.target.value })} /></label>
      <label>Insurer response<select value={timeline.reply ?? ""} onChange={(event) =>
        update({ reply: (event.target.value || undefined) as EscalationTimeline["reply"] })}>
        <option value="">Select response</option><option value="none">No reply</option>
        <option value="unsatisfactory">Rejected or unsatisfactory</option><option value="resolved">Resolved</option>
      </select></label>
      {timeline.reply === "unsatisfactory" && <label>Reply received<input type="date" value={timeline.replyDate ?? ""}
        onChange={(event) => update({ replyDate: event.target.value })} /></label>}
      <label>Compensation sought, including expenses (₹)<input inputMode="decimal" value={compensation}
        onChange={(event) => setCompensation(event.target.value)} /></label>
      <label>Same dispute before a court, consumer forum, or arbitrator<select
        value={timeline.parallelProceeding ?? ""} onChange={(event) =>
          update({ parallelProceeding: (event.target.value || undefined) as EscalationTimeline["parallelProceeding"] })}>
        <option value="">Select status</option><option value="no">Neither pending nor decided</option>
        <option value="yes">Pending or already decided</option>
      </select></label>
    </div>}
    <ol className="drawer-list escalation-steps" aria-label="Grievance escalation channels">
      <li><strong>1. Grievance Officer</strong><span className="badge blue" role="status">{result.officer}</span>
        <p>Send a written grievance to the insurer or broker and keep the dated acknowledgement.</p>
        <a href="https://irdai.gov.in/list-of-gros" target="_blank" rel="noreferrer">Find the insurer’s Grievance Officer</a></li>
      <li><strong>2. Bima Bharosa</strong><span className="badge blue" role="status">{result.bima}</span>
        <p>Escalate to IRDAI after two weeks without resolution or after an unsatisfactory reply.
          {result.bimaOn && <> Two-week mark · {dateLabel(result.bimaOn)}.</>}</p>
        <a href="https://bimabharosa.irdai.gov.in/Home/FAQ" target="_blank" rel="noreferrer">Bima Bharosa guidance</a></li>
      <li><strong>3. Insurance Ombudsman</strong><span className="badge blue" role="status">{result.ombudsman}</span>
        <p>After an unsatisfactory reply or one calendar month without a reply, check the usual one-year filing window.
          The compensation limit is ₹50 lakh including relevant expenses. The same dispute must be clear of court,
          consumer forum, or arbitration proceedings.</p>
        {result.ombudsmanOn && <p>No-reply threshold · {dateLabel(result.ombudsmanOn)}</p>}
        {result.filingBy && <p>Standard filing deadline · {dateLabel(result.filingBy)}</p>}
        <a href="https://www.cioins.co.in/Faqs" target="_blank" rel="noreferrer">Check Ombudsman eligibility and jurisdiction</a></li>
    </ol>
  </section>;
}

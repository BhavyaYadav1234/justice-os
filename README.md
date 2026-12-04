# JusticeOS

[Watch the 3-minute Demo Walkthrough ](https://youtu.be/va_67KubHIk)

LINK - https://justice-os-q9mk.onrender.com/

(Hosted on Render Free Tier — initial load may take ~45 seconds while the container wakes up.)

Medical reimbursement claims can be rejected round after round, even after a claimant supplies the requested evidence. Reconstructing which objection appeared, what the claimant sent, and which rule the office cited takes time and can leave gaps in an appeal.

JusticeOS is a local-first workspace for medical reimbursement rejections in India. A stateless chatbot can summarize an individual notice. JusticeOS saves rounds, findings, and supporting documents in SQLite so **Rejection Replay** can show when a ground returns and surface earlier evidence. Deterministic TypeScript guardrails reconcile amounts, check chronology, validate citations, and score readiness. The claimant reviews the findings and decides what to submit.

## Features

| Feature | What you can do |
| --- | --- |
| Rejection intelligence | Upload role-tagged PDFs and extract grounds with opt-in OpenAI Structured Outputs or the local PDF-text fallback. |
| Evidence and policy review | Open exact notice, evidence, and policy excerpts by document and page. Review applicability before treating a requirement as verified. |
| Rejection Replay | Compare saved rounds, see repeated grounds, and distinguish a repeated ground from one that reappeared after a documented correction. |
| Deterministic checks | Reconcile integer-paise amounts, check calendar chronology, and score appeal readiness on a 100-point checklist. |
| Resolution package | Edit the appeal letter and export it with the evidence index and chronology as a PDF. |
| Case management | Reopen cases, add rejection rounds, review the audit trail, and delete case records and uploaded originals. |

![JusticeOS landing page with the Load Demo Case button and multi-PDF case creation form](docs/screenshots/landing.png)

## Quickstart

### Docker Compose

1. Install Docker with Compose. From the repository root, create a root `.env` from [.env.example](.env.example) if needed. Set `JWT_SECRET` to a random value of at least 32 characters. Generate one with `openssl rand -hex 32`. Leave `OPENAI_API_KEY` empty for the offline walkthrough.
2. Create the writable bind-mount directory and start the app.

   ```bash
   mkdir -p data
   export JUSTICE_UID="$(id -u)" JUSTICE_GID="$(id -g)"
   docker compose up --build
   ```

3. Open **http://localhost:5000**. Choose **Create Account** with an email and a password of at least eight characters. In this production-mode container, use your account to load the synthetic demo.
4. Stop the service with `docker compose down`. SQLite and original uploads persist in the host’s `./data` directory, mounted at `/app/data` in the container.

### Local Node

1. Install npm and a supported Node.js version (20.19+ on the 20.x line, 22.13+ on the 22.x line, 24.x, or 26.x).
2. From the repository root, run the development stack.

   ```bash
   npm install && npm run dev
   ```

3. Open **http://localhost:5173**. Vite proxies API requests to Express on port `3001`. Choose **Create Account** for a reusable account or **Demo Judge Quick-Login** for a fresh development-only session.
4. Select **Load Demo Case (JOS-2026-001)** for the seeded walkthrough or **New case** for the PDF upload walkthrough.

### Analyze your own PDFs

1. Choose **New case**. Enter the category, institution, rejection notice date, claimed amount, and approved amount. Add a desired outcome if you have one.
2. Drop or browse for up to 10 PDFs, at most 10 MB each and 25 MB combined. Mark at least one file as a **Rejection notice**. Classify other files as supporting evidence or policy as appropriate. PDFs with selectable text work best. Scanned pages without a text layer need OCR before upload.
3. Choose **Create case**. The server extracts text and saves the original PDFs locally. To request automated analysis, start the server with `OPENAI_API_KEY` and open **Review redacted analysis preview** in the case workspace. Review the selected excerpts, then choose **Send reviewed excerpts**. JusticeOS masks recognized identifiers, email addresses, and labeled personal and claim fields. Review is required because other personal details may remain. Approval expires after five minutes and is bound to the case and the exact preview. The token map stays on the server and restores identifiers in the local appeal draft. Without an API key, JusticeOS uses a labeled local heuristic to identify common grounds and candidate evidence from PDF text. Policy applicability and deadlines still require human review.
4. Open the case from **Your cases** and choose **Add Next Rejection Round** in the workspace to upload the next notice and any related evidence or policy. The workspace compares the new grounds with earlier rounds and distinguishes a repeated ground from one with a documented prior correction.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | Express port. Set it at the root when starting both workspaces so the dev proxy uses the same port. |
| `DATA_DIR` | `./data` relative to the server process locally, `/app/data` with `NODE_ENV=production` | Directory for the SQLite database (`justice-os.sqlite`) and uploaded PDFs (`justice-os-uploads/`). |
| `OPENAI_API_KEY` | Unset | Optional server-side key for opted-in analysis. Supply it in the process environment and keep it out of client code and Git. |
| `NODE_ENV` | Production behavior for direct startup | `npm run dev` explicitly opts into development when unset. Deployments require HTTPS authentication cookies. |
| `CLIENT_ORIGIN` | `http://localhost:5173` in development | Trusted frontend origin for credentialed API requests. Required as an HTTPS origin for public deployments. Docker Compose defaults to `http://localhost:5000` for local use. `APP_ORIGIN` remains a fallback. Set this for a custom dev port or hostname. |
| `JWT_SECRET` | Random per process in development | Required in production. Use a high-entropy secret of at least 32 characters. |
| `TRUSTED_PROXY_HOPS` | Unset | Set this only when the API is reachable through a known proxy chain of fixed length. The auth limiter otherwise uses the direct connection's IP. |

Process environment values take precedence over `server/.env` and the root `.env`. Host the client and API on the same HTTPS origin for production.

Existing OTP account IDs, live sessions, and case ownership are preserved. Legacy accounts need a password provisioned after ownership verification before they can sign in with a password. Public registration rejects an email already in use.

Sign-in requests share a limit of 30 per IP every 15 minutes. Case uploads are limited to 10 requests per signed-in user every 15 minutes, before multipart processing. OpenAI analysis requests have a separate limit of five per signed-in user every 15 minutes. Requests above either limit return HTTP 429.

The SQLite migration preserves existing cases and documents. The migration quarantines legacy cases without a known owner. They remain inaccessible through the API until an administrator verifies ownership and assigns the appropriate user ID. Each account can load its own copy of the synthetic case.

In the workspace, **Case Audit Trail** shows timestamped case creation, demo loads, uploads, downloads, and automated analysis outcomes. Use **Load older actions** for longer histories. New events record the signed-in actor ID. **Delete case** removes the case, related records, audit trail, and uploaded originals after confirmation. If the filesystem purge is interrupted, the server retries it and checks for staged files at startup.

The **Escalation** tab uses the insurer grievance dates and jurisdiction details you enter during the current workspace session. The latest reimbursement rejection is shown for context. The panel links to the [IRDAI grievance guidance](https://bimabharosa.irdai.gov.in/Home/FAQ) and [Council for Insurance Ombudsmen eligibility guidance](https://www.cioins.co.in/Faqs).

### Verify or build

For the evaluator walkthrough, run `./scripts/verify-all.sh` from the repository root with Bash and curl. It installs missing dependencies, runs the checks and builds, then uses temporary storage to verify production serving, account registration, and loading `JOS-2026-001`. It checks the judge sign-in in a separate development instance. The [CI workflow](.github/workflows/ci.yml) also builds the Docker image on pushes and pull requests to `main`.

The individual checks are also available.

```bash
npm test
npm run typecheck
npm run build
```

Vitest covers the SQLite schema, deterministic engines, and the analysis pipeline with mocked OpenAI responses. The Supertest workflow exercises the production Express middleware and routers with a temporary SQLite database, local upload storage, and test accounts. It covers registration, password sign-in, and logout, real multipart PDFs, case ownership, readiness scoring from API data, three-round Replay, the audit trail, and deletion rollback. It runs without external services. [Authenticated workflow tests](server/tests/authenticatedWorkflow.test.ts)

Builds go to `client/dist/` and `server/dist/`. The dev proxy is the default local way to run the full app. In production, Express serves the built client and the same-origin `/api` routes.

## Demo Walkthrough video

## Walkthrough · JOS-2026-001

From either Quickstart, select **Load Demo Case (JOS-2026-001)** after signing in. A regular account lets you reopen its saved cases.

The synthetic case follows an 83-year-old retired employee with an original claim of **₹3,50,000** and **₹2,00,000** disputed. All the sample documents, rules, and correspondence are fictional. The document viewer displays seeded extracts for the demo and can download originals for cases created from uploaded PDFs.

### 1. Read the case analysis

Load the demo. The workspace opens on the third rejection and shows three objections:

- **Original invoice missing.** Open the hospital invoice or submission acknowledgement extract. The objection is marked recurring because the original invoice was previously submitted in response to Round 1.
- **Essentiality certificate incomplete.** Open the rule excerpt and certificate extract. The treating physician’s signature field is blank, so the signed certificate appears under **Missing evidence**.
- **Certain expenses inadmissible.** The supplied material gives no applicable exclusion. The card displays **Verification required** and identifies the missing itemized explanation and rule.

The demo starts at **43/100**. Check **Supporting documents complete** to see the gauge move to **53/100**. The checklist is intended for human review.

![Case analysis showing ₹2,00,000 disputed, three objections, and the readiness gauge at 43 out of 100](docs/screenshots/case-analysis.png)

### 2. Follow Rejection Replay

Open **Rejection Replay** to compare the three notices and the corrective submissions.

| Round | Notice date | What happened |
| --- | --- | --- |
| 1 | 10 Aug 2026 | Original invoice missing. The invoice and submission acknowledgement were provided on 15 Aug. |
| 2 | 25 Aug 2026 | Signature mismatch. Certified signature verification was provided on 30 Aug. |
| 3 | 12 Sep 2026 | The missing-invoice objection reappeared. The notice also cited the incomplete essentiality certificate and unspecified inadmissible expenses. |

The timeline marks the original invoice objection **Previously addressed** in Round 1 and **Reappeared** in Round 3. Replay ties the flag to the prior corrective document and round.

![Rejection Replay timeline highlighting the invoice objection in rounds one and three](docs/screenshots/rejection-replay.png)

### 3. Review and export the resolution package

Open **Resolution package**, edit the formal appeal letter, and review **Evidence index** and **Chronology**. Choose **Download Resolution Package (PDF)** to generate a PDF containing all three sections, including your edits. Include the original evidence when preparing your submission and review the package before filing it yourself.

![Resolution package drawer with the editable appeal letter, evidence index and chronology tabs, and the download button](docs/screenshots/resolution-package.png)

## Walkthrough · Upload the sample PDFs

The [four synthetic PDFs](samples/) form a separate two-round case, with fictional claim reference `JOS-SAMPLE-2026-001`. Run with `OPENAI_API_KEY` unset or empty to use the local heuristic analyzer.

1. Choose **New case**. Use **Medical reimbursement** as the category and **North District Public Employee Medical Claims Cell** as the institution. Enter `350000` for the claimed amount, `150000` as the walkthrough’s example approved amount, and `2026-10-12` as the first rejection notice date.
2. Upload [03_rejection_notice_round1.pdf](samples/03_rejection_notice_round1.pdf) as **Rejection notice**. Upload [01_hospital_invoice_and_receipt.pdf](samples/01_hospital_invoice_and_receipt.pdf) and [02_submission_acknowledgement.pdf](samples/02_submission_acknowledgement.pdf) as **Supporting evidence**. Choose **Create case** and inspect the invoice objection and its candidate evidence.
3. Choose **Add Next Rejection Round**. Enter `2026-11-03` and upload [04_rejection_notice_round2_recurring.pdf](samples/04_rejection_notice_round2_recurring.pdf) as **Rejection notice**. Leave the updated approved amount blank to keep the original amount, then choose **Add rejection round**.
4. Open **Rejection Replay** to compare the invoice ground across both notices. The acknowledgement is dated 28 September, before the first notice, so it documents earlier receipt. Use the seeded demo to see the **Previously addressed** and **Reappeared** labels for a dated correction after an earlier notice. Review the consumables ground separately. Its notice supplies no policy clause, so it remains **Verification required**.
5. Open **Resolution package**, review the draft, evidence index, and chronology, and choose **Download Resolution Package (PDF)**.

## Architecture

### End-to-End 7-Stage Rejection Intelligence & Replay Pipeline

```mermaid
flowchart TD
    Intake["1. Case intake · category, institution, amounts and notice date"]
    Upload["2. Document ingestion · role-tagged PDFs and per-page text"]
    Analyze["3. Rejection intelligence · approved Structured Outputs or local heuristics"]
    Ground["4. Evidence verification · exact excerpts, pages and policy review"]
    Strategy["5. Resolution strategy · discrepancies, missing evidence and readiness"]
    Prepare["6. Action preparation · editable appeal, evidence index and chronology"]
    Track["7. Human review and tracking · export PDF and compare saved rounds"]
    Intake --> Upload --> Analyze --> Ground --> Strategy --> Prepare --> Track
    Track -->|"Add Next Rejection Round"| Upload
    Ground -->|"Persist findings and source coordinates"| History[("SQLite case and round history")]
    History -->|"Prior grounds and documented corrections"| Track
```

### Security & Deterministic Guardrail Architecture

```mermaid
flowchart TD
    Browser["Browser"] --> Auth["Rate-limited scrypt password verification"]
    Auth -->|"Signed HttpOnly JWT cookie"| Browser
    Browser --> Gate["Trusted origin on mutations · live SQLite session · case ownership"]
    Gate --> Scope["Per-user case authorization"]
    Scope --> PDF["PDF magic-byte validation and bounded worker parsing"]
    Scope --> Stored
    subgraph Local["Local processing and persistence"]
      Stored[("Owner-scoped SQLite records and private case files under DATA_DIR")]
      Redact["Reversible PII redaction · token map stays local"]
      Review["Review redacted preview and approve exact revision"]
      Fallback["Local PDF-text heuristics"]
      Shape["Strict Zod response validation"]
      Engines["Pure TypeScript · integer-paise math, chronology, grounding and readiness"]
      Output["Grounded findings · human review · local draft rehydration"]
      Stored --> Redact --> Review
      Stored --> Fallback --> Engines
      Stored --> Engines
      Shape --> Engines --> Output
    end
    PDF --> Stored
    Review -->|"Escaped JSON inside &lt;document_content&gt; and &lt;untrusted_document&gt;"| Model["OpenAI Structured Outputs"]
    Model --> Shape
    Output --> Browser
```

The readiness score assigns 30 points to required documents, 25 to grounds addressed, 20 to evidence mapped, 15 to verified rules, and 10 to verified procedure and deadline. An exact citation establishes where a quote appears. Authority and applicability still require human review. Unverified requirements display **Verification required**.

The API checks the signed session cookie against a live SQLite row on protected requests. Production cookies use `Secure` and `SameSite=Strict`. Development uses `SameSite=Lax`. Logout revokes the session. Another user’s case returns `403`. Missing, quarantined, or mismatched nested records return `404`. Deletion stages originals and cascades the database records. On rollback the originals are restored, and after commit the staged originals are purged.

React, Vite, Tailwind CSS, and jsPDF power the [client](client/src/). Express, Multer, pdf-parse, SQLite, Zod, and the OpenAI SDK power the [server](server/src/). The [engineering evidence](CODEX_EVIDENCE.md) links the controls to source code and tests.

### API

| Method and path | Purpose |
| --- | --- |
| `GET /api/health` | Check API and database availability. |
| `POST /api/auth/register` | Create an account and set the session cookie. |
| `POST /api/auth/login` | Verify email and password and set the session cookie. |
| `GET /api/auth/me` | Read the current signed-in session. |
| `POST /api/auth/logout` | Revoke the session and clear the cookie. |
| `POST /api/auth/demo` | Create an isolated development-only judge session. |
| `POST /api/cases/load-sample` | Seed or load the offline demo, with objections, extracts, and Replay flags. |
| `POST /api/cases` | Upload multipart case details and PDFs, create the first round, and return the workspace data. |
| `GET /api/cases` | List owned cases with cursor pagination. |
| `GET /api/cases/:caseId` | Read saved case details, rounds, and analysis. |
| `POST /api/cases/:caseId/rounds` | Upload the next rejection notice and optional evidence and policy PDFs. Accepts an optional updated approved amount, a retry-safe `requestId`, and the `expectedRound` for stale-request detection. |
| `POST /api/cases/:caseId/analysis-preview` | Prepare owner-only redacted excerpts and a short-lived approval bound to the case revision. |
| `POST /api/cases/:caseId/analyze` | Validate the owner's approval, run bounded model analysis, and return grounded findings for review. |
| `GET /api/cases/:caseId/export` | Authorize and download a saved case snapshot as JSON. The workspace uses this snapshot for its PDF export. |
| `GET /api/cases/:caseId/documents/:documentId/file` | Download an original uploaded PDF associated with the case. |
| `GET /api/cases/:caseId/audit-log` | Read the owned case’s timestamped actions, newest first. Optional `before` and `limit` query parameters page through older events. |
| `DELETE /api/cases/:caseId` | Delete the owned case and linked records. Returns `204` after file cleanup or `202` if cleanup is pending. |

Analysis and Replay results are saved for each round. Manual readiness checklist changes and letter edits are held in the open workspace, so export the package before leaving it.

See [SPEC.md](SPEC.md) for the product specification, [AGENTS.md](AGENTS.md) for engineering rules, and [CODEX_EVIDENCE.md](CODEX_EVIDENCE.md) for the development record.

JusticeOS is available under the [MIT License](LICENSE).

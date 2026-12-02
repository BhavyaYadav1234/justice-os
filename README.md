# JusticeOS

**From rejection to resolution.** JusticeOS is a local-first workspace for analyzing medical reimbursement rejections in India. It links each objection to the documents that support or challenge it, tracks recurring objections across rejection rounds, and prepares a resolution package for human review.

![JusticeOS landing page with the Load Demo Case button and multi-PDF case creation form](docs/screenshots/landing.png)

## Run locally

You need one of the Node.js versions supported by the root package (22.13+ on the 22.x line, 24.x, or 26.x) and npm. From the repository root:

```bash
npm ci
npm run dev
```

Open **http://localhost:5173**. The root dev command starts Vite and Express together. Vite proxies `/api` requests to Express on port `3001`. Enter your email and read the six-digit sign-in code in the Express terminal. The code expires in five minutes and locks after three failed attempts. Each email can request a new code once the previous five-minute window ends.

Choose **Continue as demo judge** to sign in to a fresh development-only account, then choose **Load Demo Case (JOS-2026-001)** to try the workflow without an API key or uploads.

### Analyze your own PDFs

1. Choose **New case**. Enter the institution, rejection notice date, claim amount, disputed amount, and desired outcome.
2. Drop or browse for up to 10 PDFs, at most 10 MB each. Mark at least one file as a **Rejection notice**. Classify other files as supporting evidence or policy as appropriate. PDFs with selectable text work best. Scanned pages without a text layer need OCR before upload.
3. Choose **Create case**. The server extracts text and saves the original PDFs locally. To request automated analysis, start the server with `OPENAI_API_KEY` in its environment and select **Send extracted PDF text to OpenAI for automated analysis** in the form. JusticeOS masks recognized Aadhaar, PAN, and phone numbers before sending the text. Other personal details may remain in the text. The token map stays on the server for the duration of the analysis and restores identifiers in the local appeal draft.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | Express port. Set it at the root when starting both workspaces so the dev proxy uses the same port. |
| `DATABASE_PATH` | `server/data/justice-os.sqlite` | SQLite file. Uploaded originals live in the adjacent `justice-os-uploads/` directory. Use `:memory:` for a temporary database when testing. |
| `OPENAI_API_KEY` | Unset | Optional server-side key for opted-in analysis. Supply it in the process environment and keep it out of client code and Git. |
| `NODE_ENV` | Development when unset | Set to `production` for deployments. Production serves authentication cookies over HTTPS and delivers codes through the configured webhook. |
| `JWT_SECRET` | Random per process in development | Required in production. Use a high-entropy secret of at least 32 characters. |
| `OTP_DELIVERY_URL` | Unset | Required in production. HTTPS webhook that sends the sign-in code to the supplied email address. |
| `OTP_DELIVERY_TOKEN` | Unset | Optional bearer token for the delivery webhook. |
| `TRUSTED_PROXY_HOPS` | Unset | Set this only when the API is reachable through a known proxy chain of fixed length. The auth limiter otherwise uses the direct connection's IP. |

The webhook receives a JSON POST with `email` and `code` and must return a 2xx response once it accepts the delivery. Host the client and API on the same HTTPS origin for production.

Sign-in requests share a limit of 30 per IP every 15 minutes. OpenAI analysis requests have a separate limit of five per signed-in user every 15 minutes. Requests above either limit return HTTP 429.

The SQLite migration preserves existing cases and documents. Cases created before sign-in was added have no owner and remain inaccessible through the API until an administrator verifies ownership and assigns the appropriate user ID. Each account can load its own copy of the synthetic case.

In the workspace, **Case Audit Trail** shows timestamped case creation, demo loads, uploads, downloads, and automated analysis outcomes. **Delete case** removes the case, related records, audit trail, and uploaded originals after confirmation. If the filesystem purge is interrupted, the server retries it and checks for staged files at startup.

The **Escalation** tab uses the insurer grievance dates and jurisdiction details you enter during the current workspace session. The latest reimbursement rejection is shown for context. The panel links to the [IRDAI grievance guidance](https://bimabharosa.irdai.gov.in/Home/FAQ) and [Council for Insurance Ombudsmen eligibility guidance](https://www.cioins.co.in/Faqs).

### Verify or build

```bash
npm test
npm run typecheck
npm run build
```

Vitest covers OTP authentication, case isolation, the SQLite schema, scoring, replay, sample loading, and the pipeline with mocked OpenAI responses. Builds go to `client/dist/` and `server/dist/`. The dev proxy is the default local way to run the full app. A separate deployment must serve the client and route its same-origin `/api` requests to Express.

## Walkthrough · JOS-2026-001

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

## Architecture

```mermaid
flowchart LR
    UI["React workspace"] -->|"Same-origin /api"| API["Express"]
    API -->|"Multer and pdf-parse"| Files["Local PDFs and page extracts"]
    API --> DB["SQLite"]
    API -->|"Opted-in analysis"| AI["OpenAI Structured Outputs and Zod"]
    DB --> Replay["Rejection Replay"]
    Replay --> API
    UI --> Score["Shared TypeScript readiness scorer"]
    UI --> PDF["jsPDF export"]
```

| Area | Components |
| --- | --- |
| Client | [React and Vite entry point](client/src/main.tsx), [multi-PDF case form](client/src/CaseCreation.tsx), [case and Replay workspace](client/src/Workspace.tsx), [resolution drawer and PDF export](client/src/ResolutionDrawer.tsx). Styling uses Tailwind CSS and the Midnight Navy `#0F172A` and Intelligence Blue `#2563EB` palette. Icons use Lucide React. |
| API and persistence | [Express routes](server/src/routes/cases.ts) validate form data with Zod and parse uploaded PDFs by page. [SQLite schema](server/src/db/schema.ts) stores cases, rejection rounds, documents, objections, and evidence mappings. Foreign keys keep evidence linked to the correct case. |
| Optional analysis | [Rejection pipeline](server/src/ai/rejectionPipeline.ts) runs Rejection Analyst, Evidence Mapper, Policy Verifier, Contradiction Analyst, and Appeal Drafter. It checks proposed extracts against supplied document IDs and pages. Unverified requirements remain labeled `Verification required`. |
| Deterministic logic | The [readiness scorer](server/src/engines/readinessScorer.ts) is shared with the client. [Replay](server/src/engines/rejectionReplay.ts) compares matching ground keys against earlier rounds in SQLite and checks the correction and notice dates. |
| Offline demo | The [sample loader](server/src/seed/sampleCase.ts) seeds the same synthetic case on repeat requests and computes Replay from the stored history. |

The readiness score consists of required documents (30), rejection grounds addressed (25), evidence mapped (20), rules verified (15), and submission procedure and deadline verified (10). Each checklist category awards proportional whole points rounded down. The last 10 points require both procedure and deadline verification.

### API

| Method and path | Purpose |
| --- | --- |
| `GET /api/health` | Check API and database availability. |
| `POST /api/cases/load-sample` | Seed or load the offline demo, with objections, extracts, and Replay flags. |
| `POST /api/cases` | Upload multipart case details and PDFs, create the first round, and return the workspace data. |
| `GET /api/cases/:caseId/documents/:documentId` | Download an original uploaded PDF associated with the case. |

The current UI creates the first round for an uploaded case. Use the synthetic case to exercise multi-round Replay. Readiness checklist changes and letter edits are held in the open workspace, so export the package before leaving it.

See [SPEC.md](SPEC.md) for the product specification, [AGENTS.md](AGENTS.md) for engineering rules, and [CODEX_EVIDENCE.md](CODEX_EVIDENCE.md) for the development record.

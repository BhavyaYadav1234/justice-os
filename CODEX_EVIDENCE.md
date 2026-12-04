# JusticeOS Codex evidence

**GeeksforGeeks × OpenAI Build with Codex submission**

**Lifecycle:** Understand → Plan → Build → Test → Review → Fix → Document → Automate

The eight stages describe the engineering lifecycle. The seven stages in the [README pipeline](README.md#end-to-end-7-stage-rejection-intelligence--replay-pipeline) describe the product workflow.

## Eight-stage lifecycle traceability

| Stage | Actual Git commits and artifacts | Engineering decision | Reasoning effort rationale |
| --- | --- | --- | --- |
| 1 · Understand | `e1b60b9` introduced [SPEC.md](SPEC.md) and [AGENTS.md](AGENTS.md). `853fec2` audited baseline `d44edb3` in the [repository assessment](docs/STAGE1_UNDERSTAND.md). | Trace the requirements to code and identify gaps in real-case Replay, grounding and deterministic checks. | **High** suits a cross-layer audit of code, data, and trust boundaries. |
| 2 · Plan | `5392da8` added the [implementation blueprint](docs/STAGE2_PLAN.md). `50613fd` supplies the workspace and schema baseline. | Specify same-case foreign keys, repeatable migrations, preview approval, integer paise and normalized calendar dates. | **High** suits security and schema contracts that constrain later stages. |
| 3 · Build | `89be707` added scoring and Replay, `20fcbb2` added analysis and the demo, and `3661ef1` built the workspace. `3f996a8` replaced OTP with scrypt. `385ed82` connected live uploads and later rounds, `362f5fc` added PDF validation and redaction, `df8b2d7` added the deterministic engines, and `77134f7` enforced per-user case and file isolation. | Store case history in SQLite and combine structured extraction with a local fallback. | **High** suits auth, migrations, and persisted analysis. **Medium** suits wiring the UI to established contracts. |
| 4 · Test | `89be707` added engine tests, `d44edb3` added the [Supertest workflow](server/tests/authenticatedWorkflow.test.ts), `385ed82` tested later-round Replay, and `adfb208` added a Compose auth regression. `77134f7` added tenant isolation tests and `ec6eca4` added data-path tests. | Use synthetic PDF buffers, separate cookie agents, isolated SQLite data, and mocked OpenAI responses. | **Medium** suits focused assertions. **High** suits deriving failure cases for consent, isolation, and rollback. |
| 5 · Review | `e8daa3f` committed the [security review and remediation](docs/STAGE5_REVIEW.md). | The Codex `/review` scope covered ingestion budgets, same-origin access, preview binding, citation integrity, and error handling. The review records the OTP-era implementation. | **High** suits reasoning about interactions between independent controls. |
| 6 · Fix | `0139f4b` fixed the OTP-era proxy and origin checks. `e8daa3f` hardened uploads and approvals. `adfb208` fixed local Compose startup. `ec6eca4` fixed bind-mount persistence for SQLite and PDF uploads and added graceful shutdown. | Bind consent to the exact preview and require trusted origins. Resolve both storage paths under `DATA_DIR` and drain requests before closing SQLite. | **Medium** suits the narrow proxy and startup fixes. **High** suits ingestion recovery, consent, and persistent state across container restarts. |
| 7 · Document | `ae64f88`, `d44edb3`, and `7b5fb60` are prior documentation commits. `eb7b8be` established Stage 7 with the [README](README.md), evidence record, license, and environment example. `c18bf51` updated walkthrough screenshots, and `74e50f0` added the [sample PDFs](samples/). | Explain both startup paths and label historical evidence separately from present behavior. | **Medium** suits checking documentation claims against source and history. |
| 8 · Automate | `d44edb3` added repeatable Supertest checks. `5edc502` added the [Docker build](Dockerfile) and [Compose startup](docker-compose.yml). `adfb208` added the startup regression. `1d19ebe` added [GitHub Actions CI](.github/workflows/ci.yml) and [the evaluator script](scripts/verify-all.sh). | CI checks clean installs, both workspaces, Vitest, production builds, and Docker image creation. The local verifier registers a user and loads the demo on the compiled production server. It also checks the judge sign-in on a separate development server. | **Medium** suits packaging and verifying established commands and API contracts. |

### Reasoning-effort discipline

The High and Medium labels describe the project’s task-level rationale. The inspected history provides implementation evidence. Exact per-turn Codex settings and model IDs are pending a session export.

- **High** for password auth and tenant isolation because the password migration, JWT and live session checks, owner-scoped queries, and filesystem access must agree across the full request lifecycle. **High** for deterministic engines because integer overflow, calendar boundaries, and exact source coordinates affect which findings can safely be persisted. **High** for Docker persistence because container UID/GID, bind mounts, and shutdown order affect whether SQLite and uploaded PDFs survive a restart. **High** for `/review` because authorization, consent, ingestion budgets, and rollback interact across layers.
- **Medium** for UI, test generation, and documentation when API contracts and expected outcomes are defined. The UI wires existing responses to controls. Focused tests express known behavior with synthetic fixtures. Documentation checks the code, commands, and history against the walkthrough.

## Prompt record

| Stage | What the record supports |
| --- | --- |
| Understand | Original prompt unavailable. The [assessment](docs/STAGE1_UNDERSTAND.md) identifies the inspected baseline, requirements, and findings. |
| Plan | Original prompt unavailable. The [blueprint](docs/STAGE2_PLAN.md) records the resulting architecture and contracts. |
| Build | The password migration and live analysis prompts appear verbatim below. |
| Test | Verbatim requirements in those requests appear below. A separate Stage 4 prompt is unavailable. |
| Review | Original prompt unavailable. The [review](docs/STAGE5_REVIEW.md) records the issues and verification. |
| Fix | The Docker command and exact failing startup message are preserved below. |
| Document | The original Stage 7 request appears verbatim below. |
| Automate | The containerization and Stage 8 CI prompts appear verbatim below. |

### Build and test prompts

```text
Replace the email OTP authentication flow with standard email + password authentication while keeping the existing `HttpOnly` JWT session cookies, rate limiting, and Demo Judge Quick-Login intact:
1. Database (`server/src/db/schema.ts`): Add a `password_hash` column to `users` (and drop/deprecate `otp_challenges` and Nodemailer SMTP code).
2. Backend Auth Routes (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`):
   - Use Node's built-in `crypto.scryptSync` with a random per-user salt (and `crypto.timingSafeEqual`) to hash and verify passwords (minimum 8 characters), requiring zero external native dependencies.
   - Issue the same `HttpOnly` JWT cookie on successful registration or login, and keep the Demo Judge Quick-Login endpoint working for one-click evaluator testing.
3. Frontend (`/client`): Update the sign-in screen to a clean Email + Password form with a Sign In / Create Account toggle, plus the Demo Judge Quick-Login button.
4. Tests: Update the auth unit and integration tests in `/server` to cover registration, valid login, wrong-password rejection (`401`), and cross-user case isolation (`403`). Run `tsc --noEmit` and `npm test` to verify all tests pass.
```

```text
Ensure the custom case creation and live analysis flow works end-to-end in `/server` and `/client`:
1. Backend (`POST /api/cases` and `POST /api/cases/:id/rounds`): Accept multipart PDF uploads (rejection notice, supporting evidence, policy rules) plus case metadata (category, institution, claimed amount, approved amount, rejection date).
2. Extract per-page text with `pdf-parse`, apply `piiRedactor`, run the OpenAI Structured Outputs pipeline when `OPENAI_API_KEY` is set, and provide a deterministic PDF-text heuristic fallback analyzer (clearly labeled `analysisMode: 'heuristic_fallback'`) when `OPENAI_API_KEY` is absent so custom uploads never fail.
3. Run `financialReconciler`, `chronologyValidator`, `groundingGuard`, `rejectionReplay`, and `readinessScorer` on the results and persist everything in SQLite.
4. Frontend: Ensure the "New Case" modal/page allows entering all fields, uploading multiple PDFs with document role tags, submitting for live analysis, and uploading a subsequent rejection letter (`Add Next Rejection Round`) on any case to trigger Rejection Replay live.
5. Add a Supertest integration test creating a custom case with synthetic PDF buffers and verifying the analyzed JSON response. Run `npm test`.
```

### Containerization prompt and startup fix

```text
Add clean containerization support without altering native `npm run dev` behavior:
1. Create a multi-stage `Dockerfile` in the root directory that builds `/client` (`npm run build`), compiles `/server`, serves the built static client from Express in production mode, and persists SQLite data in `/app/data`.
2. Create `docker-compose.yml` exposing port `5000`, mounting `./data:/app/data` for SQLite persistence, and loading `.env`.
3. Create `.dockerignore` excluding `node_modules`, `.git`, `dist`, and local `.env` / `*.sqlite` files.
```

The user then ran `docker compose up --build`. The image built, then origin validation failed with this exact message. The fix is in `adfb208`.

> Invalid input: expected string, received undefined

### Stage 7 prompt

```text
Inspect `git log --oneline`, `AGENTS.md`, `SPEC.md`, `Dockerfile`, `docker-compose.yml`, `/server`, and `/client`, then complete Stage 7 (Document) for the GeeksforGeeks x OpenAI Build with Codex submission:

1. Update `README.md` with:
   - Project overview, value proposition (stateful Rejection Replay + deterministic guardrails vs. generic chatbots), and feature breakdown.
   - Two clean Mermaid diagrams: (a) End-to-End 7-Stage Rejection Intelligence & Replay Pipeline, and (b) Security & Deterministic Guardrail Boundary (scrypt password auth + HttpOnly JWT cookies, case-level authorization, PDF magic-byte validation, reversible PII redaction, `<untrusted_document>` delimiters, and pure TypeScript financial/chronology/grounding/readiness engines).
   - Quickstart instructions for BOTH native local mode (`npm install && npm run dev`) and containerized mode (`docker compose up --build`), plus a walkthrough of the Demo Judge Quick-Login and synthetic case `JOS-2026-001`.
2. Create `CODEX_EVIDENCE.md` documenting:
   - Complete 8-stage lifecycle traceability table (`Understand -> Plan -> Build -> Test -> Review -> Fix -> Document -> Automate`) mapped to our actual `git log` commits.
   - Exact prompts and engineering decisions used across each stage, explicitly explaining why High vs. Medium reasoning effort was selected per task.
   - Summary of security controls, deterministic guardrails, and current Vitest test suite results (113+ tests passing).
   - A dedicated "Screenshots & Session Artifacts" section linking to `docs/evidence/` (create `docs/evidence/.gitkeep` and a brief checklist of screenshots to drop in).
3. Ensure an MIT `LICENSE` file exists in the root directory and `.env.example` accurately lists all current environment variables (`PORT`, `JWT_SECRET`, `OPENAI_API_KEY`, `NODE_ENV`, `CLIENT_ORIGIN`).
```

### Stage 8 prompt

```text
Complete Stage 8 (Automate) by creating automated CI checks and a one-command evaluator verification script:

1. Create `.github/workflows/ci.yml` triggered on every `push` and `pull_request` to `main`:
   - Uses `actions/checkout@v4` and `actions/setup-node@v4` (Node 20 with npm cache).
   - Runs `npm ci`, TypeScript typechecking (`npx tsc --noEmit` across workspaces), the full Vitest test suite (`npm test`), and production builds (`npm run build`).
   - Also validates that the Docker image builds cleanly (`docker build -t justice-os:ci .`).
2. Create `scripts/verify-all.sh` (and make it executable with `chmod +x`) so any evaluator or judge can verify the entire prototype with one command:
   - Checks Node/npm versions, installs dependencies if missing, runs `tsc --noEmit`, runs `npm test`, builds `/client` and `/server`, boots the production server temporarily on a test port with a temporary SQLite path, verifies `GET /api/health` and Demo Judge authentication + `JOS-2026-001` case loading via `curl`, cleans up the background process, and prints a clear pass/fail summary.
3. Reference `.github/workflows/ci.yml` and `./scripts/verify-all.sh` in `CODEX_EVIDENCE.md` under Stage 8 (Automate).
```

### Stage 8 CI and local verification

GitHub Actions runs on pushes to `main` and pull requests targeting `main`. The Ubuntu job uses Node 20 with npm caching and runs `npm ci`, `npx tsc --noEmit`, `npm run typecheck`, `npm test`, `npm run build`, and `docker build -t justice-os:ci .`. [CI workflow](.github/workflows/ci.yml)

Run `./scripts/verify-all.sh` from the repository root. It checks prerequisites, installs dependencies if needed, and runs TypeScript, Vitest, and both production builds. The script starts the compiled server on loopback with a fresh temporary `DATA_DIR`. Using curl, it checks `/api/health`, built client serving, account registration (HTTP 201), the resulting session cookie, and the three-round `JOS-2026-001` response with a recurring objection. It verifies that judge sign-in is disabled in production and checks judge sign-in against a separate temporary development instance. Exit traps stop the server and remove temporary files. Failures report the step and exit code. [Evaluator script](scripts/verify-all.sh)

The updated verifier passed on Node 22.22.1 with all 121 Vitest tests passing across 16 files. The local Docker build produced `justice-os:ci`.

## Security and deterministic guardrails

| Control | Implementation and evidence |
| --- | --- |
| Authentication and authorization | Node scrypt with a per-user salt and timing-safe comparison. Signed HttpOnly JWT cookies backed by live SQLite sessions, logout revocation, origin allowlisting, rate limits and owner-scoped access. [Auth routes](server/src/routes/auth.ts) · [Auth tests](server/tests/auth.test.ts) |
| PDF ingestion | PDF magic-byte validation, file and request limits, worker page/text/time limits, and bounded concurrency. Per-user authorization gates SQLite queries and access to private originals. Originals use case-scoped paths with recoverable storage operations. [Upload checks](server/src/security/pdfUpload.ts) · [Worker](server/src/security/pdfExtraction.ts) · [Deletion tests](server/tests/caseDeletion.test.ts) |
| Consent and model boundary | Reversible PII masking, signed short-lived approval of the exact preview, escaped excerpts within `<document_content>` and `<untrusted_document>`, and strict Zod response validation. Originals and token maps stay local. [Redactor](server/src/security/piiRedactor.ts) · [Preview and analysis](server/src/routes/caseAnalysis.ts) · [Pipeline tests](server/tests/rejectionPipeline.test.ts) |
| Grounding and human review | Check allowed sources, page coordinates and contiguous quotes, then recheck against local source text. Policy authority and applicability need human review. Unverified rules show **Verification required**. [Grounding guard](server/src/engines/groundingGuard.ts) · [Persistence](server/src/db/analysisResults.ts) |
| Deterministic evaluation | Pure TypeScript checks safe-integer paise, calendar dates, and readiness using weights of 30/25/20/15/10. Replay compares grounds across saved rounds and checks correction dates. A deadline requires a source-backed, human-verified rule. [Engines](server/src/engines/) · [Replay tests](server/tests/rejectionReplay.test.ts) |
| Offline operation | The synthetic case and local `heuristic_fallback` are usable without a model key. Users can review and export a package for their own submission. [Synthetic fixture](server/src/seed/sampleCase.ts) · [Heuristics](server/src/ai/heuristicAnalysis.ts) |

## Verification

This Stage 7 refresh passed **121 tests across 16 files** with `npm test -- --maxWorkers=2`. The default-worker run reached the five-second timeout in the credential rate-limit test. Root `tsc --noEmit` passed. A localhost API smoke test loaded the three-round seeded demo, uploaded all four checked-in sample PDFs as a separate two-round case, confirmed the repeated invoice ground, and downloaded the case snapshot. The suite covers authentication, owner isolation, multipart uploads, grounding, replay, safe retries, and storage recovery. OpenAI responses are mocked. In the historical verification, the Compose troubleshooting session rebuilt and started the container, checked HTTP 200 at the homepage and `/api/health`, and verified SQLite on the bind mount. Stage 8 also verified the evaluator script on Node 20 and Node 22 and the CI Docker build command locally.

## Screenshots & Session Artifacts

### Codex in the editor

![VS and Codex](docs/evidence/VS%20and%20Codex.png)

### Test run in Codex

![Test run in Codex](docs/evidence/test%20in%20codex.png)

Walkthrough captures show the [landing page](docs/screenshots/landing.png), [case analysis](docs/screenshots/case-analysis.png), [Rejection Replay](docs/screenshots/rejection-replay.png), and [resolution package](docs/screenshots/resolution-package.png).

### Codex session and feedback ID

- **Codex session ID or link** — bhavyayadav3987@gmail.com
- **Codex feedback ID or link** — 
  Thread ID: 01a23f97-0402-79f1-a534-980bd09696e3

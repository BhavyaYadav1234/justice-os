# Codex evidence

This record follows JusticeOS from the initial medical reimbursement specification through authenticated workflow verification and handoff. The evidence comes from the development session, repository history, source files, automated tests, and the original local browser walkthrough.

## Five-phase SDLC log

| Phase | Work completed with Codex | Evidence |
| --- | --- | --- |
| **1 · Requirements and planning** | Scoped the MVP around medical reimbursement rejections, evidence mapping, recurring objections, five readiness weights, and an editable resolution package. Set human review, source verification, and an offline synthetic case as acceptance criteria. Later requirements added passwordless sign-in, case isolation, upload and privacy controls, deterministic verification, case audit and deletion, and escalation guidance. | Starting commit `e1b60b9`, [product specification](SPEC.md), [engineering and agent guidelines](AGENTS.md) |
| **2 · Architecture and design** | Scaffolded React/Vite and Express npm workspaces with a same-origin development proxy. Designed SQLite case-scoped foreign keys, server-side OTP challenges and sessions, and per-case upload directories. Established the boundary between local originals and opt-in redacted model input. Designed deletion around staging the upload directory, a SQLite cascade, rollback restoration, and recoverable file purge. | `50613fd`, [root scripts](package.json), [SQLite schema](server/src/db/schema.ts), [security diagrams](README.md#security-architecture), [deletion service](server/src/db/caseDeletion.ts) |
| **3 · Implementation** | Built readiness scoring and three-round Replay, the strict five-stage analysis pipeline, and the synthetic offline fixture. Connected multipart uploads, the workspace, evidence navigation, and the editable jsPDF export. Added OTP and case ownership, PDF and prompt controls, reversible PII masking, financial reconciliation, chronology and grounding, plus audit logs, hard deletion, and the Escalation Navigator. | Core commits `89be707`, `20fcbb2`, `3661ef1`; security and lifecycle commits `ea76380`, `740b161`, `1945671`, `2193878`; [auth routes](server/src/routes/auth.ts), [case routes](server/src/routes/cases.ts), [workspace](client/src/Workspace.tsx) |
| **4 · Verification and refinement** | Used Vitest for schema invariants, OTP expiry and lockout, ownership, PDF size and signatures, PII round-tripping, strict mocked OpenAI outputs, deterministic engines, escalation dates, and deletion recovery. Added Supertest against the same Express app factory used at runtime, with real multipart uploads and independent cookie agents. Checked both the successful cascade and an injected SQLite rollback. The suite passes response data into the same checklist and scorer as the workspace to verify the 43-to-53 change. Earlier browser checks exercised the offline demo, uploads and downloads, Replay navigation, PDF export, and mobile layout. | [Supertest workflow](server/tests/authenticatedWorkflow.test.ts), [OTP tests](server/tests/auth.test.ts), [pipeline tests](server/tests/rejectionPipeline.test.ts), [deletion tests](server/tests/caseDeletion.test.ts), [walkthrough screenshots](README.md#walkthrough--jos-2026-001) |
| **5 · Release documentation and handoff** | Wrote the local setup and configuration guide, API inventory, and synthetic-case walkthrough. Documented the current security boundaries, the limits of identifier masking, ownerless legacy cases, local workspace state, and deletion recovery. Kept the offline judge workflow reproducible without an OpenAI key or an OTP delivery service. | `ae64f88`, [setup and verification commands](README.md#run-locally), [API inventory](README.md#api), [synthetic screenshots](docs/screenshots/) |

The authenticated-workflow verification run passed all 86 tests across 13 files with `npm test -- --maxWorkers=2`. Both workspaces passed `npm run typecheck`.

## Model selection record

The available session record identifies Codex as the coding agent for the backend and UI work. Exact coding model IDs and reasoning-effort settings were unrecorded.

| Workstream | Selection evidence |
| --- | --- |
| Backend logic and validation | Codex implemented the schema, deterministic engines, structured-output integration, and tests. |
| UI implementation and integration | Codex implemented the React views, upload flow, appeal workspace, and PDF export with the repository’s existing stack. |
| JusticeOS runtime analysis | The application pipeline defaults to `gpt-4o-mini` and accepts an explicit model option when called programmatically. This applies to opted-in analysis. The synthetic demo runs offline. [Pipeline configuration](server/src/ai/rejectionPipeline.ts) |

## How AGENTS.md shaped the implementation

| Rule | Implementation and evidence |
| --- | --- |
| Deterministic arithmetic, chronology, and readiness | Financial reconciliation uses integer paise, chronology uses calendar dates, and Replay compares stored correction and notice dates. The workspace uses the shared TypeScript scorer with fixed weights. [Engines](server/src/engines/) |
| Strict validation of OpenAI responses | Each stage requests structured output against a strict Zod schema and parses the result before passing it to later stages or persistence. [Pipeline tests](server/tests/rejectionPipeline.test.ts) |
| Ground legal citations in supplied documents | The pipeline checks exact extracts and document kinds. The case route also verifies the case-scoped SQLite document, filename, and page count. Unsupported sources or missing policy clauses produce `Verification required`. [Grounding tests](server/tests/groundingGuard.test.ts) |
| Treat PDF text as untrusted | Model context uses `<untrusted_document>` inside `<document_content>`. Delimiter characters are escaped, recognized identifiers are masked, and the prompt instructs the model to ignore commands in document text. [Pipeline and privacy tests](server/tests/rejectionPipeline.test.ts), [redaction tests](server/tests/piiRedactor.test.ts) |
| Preserve human review | SQLite defaults `requires_human_review` to true. The workspace lets people edit and export the appeal. Users submit it themselves. [Schema](server/src/db/schema.ts), [resolution drawer](client/src/ResolutionDrawer.tsx) |
| Preserve offline operation | Signed-in users can load independent copies of the synthetic case without OpenAI. Case creation preserves the original PDFs for manual review when analysis is unavailable. [Sample loader](server/src/seed/sampleCase.ts), [authenticated workflow](server/tests/authenticatedWorkflow.test.ts) |
| Verify each feature stage | The repository records scoped feature commits. Run `npm test`, `npm run typecheck`, and `npm run build` from the root to reproduce the verification. [Root scripts](package.json) |

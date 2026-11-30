# Codex evidence

This record covers how Codex contributed to JusticeOS, from reading the initial specification to verifying the local app and documenting the synthetic case. The evidence comes from the development session, Git history, source files, and local test and browser runs.

## Development lifecycle

| Stage | How Codex was used | Evidence |
| --- | --- | --- |
| Requirements and planning | Read the user-provided product specification and repository guidelines. Used the medical reimbursement MVP, five readiness weights, three-round synthetic case, and human review requirement to scope the implementation. | [Product specification](SPEC.md), [agent guidelines](AGENTS.md), starting commit `e1b60b9` |
| Architecture and setup | Scaffolded npm workspaces, a React/Vite client, an Express server, and a root command to start both. Created the SQLite schema with case-scoped foreign keys and tested the development proxy. | `50613fd`, [root scripts](package.json), [SQLite schema](server/src/db/schema.ts), [schema tests](server/test/schema.test.ts) |
| Deterministic backend logic | Implemented the 100-point readiness scorer and SQLite-backed Replay. Added tests for partial and empty checklists, cross-case isolation, late or missing correction records, and duplicate evidence mappings. | `89be707`, [readiness tests](server/tests/readinessScorer.test.ts), [Replay tests](server/tests/rejectionReplay.test.ts) |
| AI integration and fixtures | Implemented the five-stage pipeline using OpenAI Structured Outputs with Zod and source checks. Created the idempotent sample loader and exercised repeated sample loads without an API key. | `20fcbb2`, [pipeline](server/src/ai/rejectionPipeline.ts), [sample case](server/src/seed/sampleCase.ts), [pipeline tests](server/tests/rejectionPipeline.test.ts) |
| UI scaffolding and integration | Built the themed landing view, multi-PDF form, analysis workspace, Replay timeline, and resolution drawer. Connected upload and download endpoints, reused the TypeScript scorer, and exported edited letters with jsPDF. | `3661ef1`, [workspace](client/src/Workspace.tsx), [resolution drawer](client/src/ResolutionDrawer.tsx), [case routes](server/src/routes/cases.ts) |
| Verification and refinement | Ran Vitest, TypeScript, and production builds. Exercised the development proxy, offline demo, local PDF ingestion and download, gauge updates, timeline and document navigation, edited PDF export, and mobile layout. Used mocked OpenAI responses to test structured parsing and source checks. | [Root scripts](package.json), [pipeline tests](server/tests/rejectionPipeline.test.ts), [sample tests](server/tests/sampleCase.test.ts), [walkthrough screenshots](README.md#walkthrough--jos-2026-001) |
| Documentation and handoff | Wrote the local setup guide, architecture overview, API summary, and screen-by-screen walkthrough. Captured the walkthrough using the seeded case in a local browser. | [README.md](README.md), [screenshots](docs/screenshots/) |

## Model selection record

The available session record identifies Codex as the coding agent for both workstreams. The exact developer-facing model IDs and reasoning-effort settings are unavailable for both stages, so a deliberate model split cannot be substantiated.

| Workstream | Selection evidence |
| --- | --- |
| Backend logic and validation | Codex implemented the schema, deterministic engines, structured-output integration, and tests. The selected coding model and reasoning effort were unrecorded. |
| UI scaffolding and integration | Codex implemented the React views, upload flow, and PDF export with the repository’s existing stack. The selected coding model and reasoning effort were unrecorded. |
| JusticeOS runtime analysis | The application pipeline defaults to `gpt-4o-mini` and accepts an explicit model option when called programmatically. This choice governs in-app analysis of opted-in cases. The synthetic demo runs without a model. [Pipeline configuration](server/src/ai/rejectionPipeline.ts) |

## How AGENTS.md shaped the implementation

| Rule | Implementation and verification |
| --- | --- |
| Deterministic financial, date, and readiness logic | Amounts are represented in integer paise, and the pipeline computes the financial difference in TypeScript. SQLite compares Replay submission and rejection dates. The same TypeScript scorer calculates the readiness breakdown for the UI. Tests cover weights, rounding, and late or invalid correction dates. |
| Strict validation of OpenAI responses | Every stage uses a strict Zod schema through `zodResponseFormat`. The parsed result is validated again before later stages or persistence. The mocked SDK test confirms malformed structured output halts the pipeline. |
| No invented legal citations | The pipeline checks that a proposed rule comes from a supplied policy document and that its extract appears on the referenced page. Missing or unsupported rules produce `Verification required`, and the appeal draft asks for clarification. Source grounding establishes where the text came from. A reviewer still checks whether the rule applies. |
| Treat PDFs as untrusted input | Stage context is wrapped in `<document_content>`. Angle brackets in serialized input are escaped so a document cannot create literal closing delimiters. The system prompt directs the model to ignore instructions in that data. Tests check that a supplied closing delimiter remains inside a single wrapper. |
| Require human review | SQLite defaults `requires_human_review` to true, the pipeline returns `requiresHumanReview: true`, and the UI labels the appeal as a draft. A person edits, reviews, downloads, and submits the package. |
| Preserve offline operation | The demo is labeled synthetic and loaded from SQLite without OpenAI. Sample loading is repeatable and preserves IDs. The uploaded-case workflow also retains local documents when automated analysis is unavailable. |
| Verify each feature stage | The history records separate scaffold, engine, pipeline, and UI commits. Vitest and TypeScript checks were run during implementation. The UI was also verified with a production build and a local browser walkthrough. |

See [AGENTS.md](AGENTS.md) for the full policy and [README.md](README.md) for the reproducible demo.

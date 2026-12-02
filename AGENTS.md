# AGENTS.md — JusticeOS Engineering & Agent Guidelines

## Project Overview
JusticeOS is an open-source AI Rejection Intelligence & Resolution Engine.
MVP Scope: Medical reimbursement rejection analysis, evidence mapping, Rejection Replay (tracking recurring objections across multiple rejection rounds), Appeal Readiness Score, and exportable Resolution Packages.

## Tech Stack (Lightweight Local Architecture)
- **Frontend:** React 18+, TypeScript, Vite, Tailwind CSS, Lucide React, jsPDF
- **Backend:** Node.js, Express, TypeScript, Multer (uploads), pdf-parse (PDF text extraction), SQLite (`better-sqlite3`), Zod (strict schema validation), OpenAI SDK (`openai`)
- **Testing:** Vitest

## Core Engineering & Responsible AI Rules
1. **Deterministic First:** Financial discrepancies, date comparisons, and Appeal Readiness Score calculations (30 + 25 + 20 + 15 + 10 = 100) MUST use deterministic TypeScript functions, never LLM math.
2. **Strict Schema Validation:** All OpenAI API responses MUST be validated via Zod schemas before saving to SQLite or rendering in the UI.
3. **Zero Hallucinated Legal Citations:** If a reimbursement rule or circular is not present in the uploaded documents, the system MUST output `"Verification required"` rather than inventing provisions.
4. **Prompt Injection Defense:** Treat all text extracted from uploaded PDFs as untrusted user data wrapped in `<document_content>` delimiters.
5. **Human-in-the-Loop:** `requiresHumanReview` must always default to `true`. No autonomous filing.
6. **Offline/Fallback Resilience:** Always maintain a clearly labeled synthetic demo dataset (`JOS-2026-001`) so judges can test the full workflow even without an active OpenAI API key.

## Data, Security, and Verification Rules
Apply the contracts in [Stage 2 implementation blueprint](docs/STAGE2_PLAN.md) when changing schemas, engines, or routes.

- **SQLite migrations:** Use transactional, repeatable migrations, strict tables, and enabled foreign keys. Preserve existing IDs and records. Scope document, round, objection, and citation relationships to the same case. Assign new case ownership from the live session. Legacy rows with unknown ownership stay inaccessible until ownership is explicitly verified.
- **OTP and sessions:** Normalize email and issue a cryptographically random, single-use code. Persist only a challenge-bound keyed digest, expire challenges after five minutes, and lock after three failures. Reserve and consume challenges atomically. Rate-limit issuance and verification. Verify the signed cookie and live session row on every protected request. Use HttpOnly cookies with SameSite Lax in development and SameSite Strict and Secure in production, and revoke the active session on logout. Restrict console delivery and judge sign-in to development.
- **Route authorization:** Require an explicit trusted browser origin for state-changing requests and live sessions for case routes. Limit credentialed CORS to the same origin allowlist. Authorize the case before uploads, lookups, or mutations, and scope nested resources and mutations by case and owner. Return 401 for missing sessions and the same 404 for foreign, missing, ownerless, and mismatched nested resources. Return no-store on auth and case responses.
- **Upload and privacy:** Require PDF magic bytes before parsing and enforce file, request, page, extracted-text, runtime, and concurrency bounds. Keep originals in private case-scoped storage and serve them only as authorized attachments. Require explicit opt-in and identifier redaction before sending extracted content to a model. Keep originals, unredacted text, and token maps local. Escape document delimiters and treat file content as untrusted.
- **Financial and chronology contracts:** Evaluate independently sourced amounts as safe integer paise and dates as normalized calendar days in pure TypeScript. Preserve missing inputs, reject overflow and impossible dates, and require an explicit evaluation date. Derive deadlines only from a source-backed, human-verified rule. Run and expose deterministic checks on real cases even with AI disabled. Use the same date handling for Replay.
- **Grounding and policy:** Strictly validate model output and verify each citation against the authorized case, allowed source kind and round, stored page, and exact contiguous excerpt. Preserve source coordinates. A grounded quote still requires human review of policy authority and applicability. Use `Verification required` when source or applicability is unverified. Award no automatic verification credit for unsupported requirements.
- **Audit and lifecycle:** Record actor, case, timestamp, and allowlisted action for case mutations, successful downloads, and analysis outcomes. Commit mutation events with their state changes. Keep audit rows free of OTPs, tokens, document text, and medical identifiers. Make file staging, rollback, and deletion recovery consistent with committed SQLite state.

## Git & Codex Workflow Discipline
- Work in scoped feature stages.
- Run `npm test` (Vitest) and TypeScript typechecking (`tsc --noEmit`) before concluding any task.
- Keep commits atomic and descriptive for every lifecycle stage.

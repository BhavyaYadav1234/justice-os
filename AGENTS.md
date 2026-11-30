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

## Git & Codex Workflow Discipline
- Work in scoped feature stages.
- Run `npm test` (Vitest) and TypeScript typechecking (`tsc --noEmit`) before concluding any task.
- Keep commits atomic and descriptive for every lifecycle stage.
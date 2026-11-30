# JusticeOS — AI Rejection Intelligence & Resolution Engine

## Tagline & Identity
- Tagline: From rejection to resolution
- Primary Colour: Midnight Navy (#0F172A)
- Secondary Colour: Intelligence Blue (#2563EB)
- Signature Feature: Rejection Replay
- MVP Vertical: Medical reimbursement rejection recovery (India)

## Core Workflow (7 Stages)
1. Case creation: Select category, institution, claim amount, and desired outcome.
2. Document ingestion: Upload rejection letters, original applications, receipts, policies, and correspondence.
3. Rejection intelligence: Extract rejection grounds, dates, amounts, stated requirements, and relevant clauses.
4. Evidence verification: Compare every objection against supporting documents and authoritative requirements.
5. Resolution strategy: Identify missing evidence, contradictions, corrective actions, and escalation options.
6. Action preparation: Generate appeal draft, evidence index, document checklist, and submission instructions.
7. Human approval and tracking: User reviews, exports, and uploads subsequent rejection rounds for Rejection Replay.

## Core Product Features (MVP Scope)
- **Rejection Intelligence Engine:** Converts unstructured rejection notices into structured findings (`Missing documentation`, `Documentation mismatch`, `Eligibility failure`, `Procedural non-compliance`, `Deadline-related rejection`, `Financial discrepancy`, `Potential administrative error`, `Insufficient rejection explanation`).
- **Evidence Mapping Engine:** Connects every finding to the exact supporting document, page number, and extract.
- **Policy & Rules Intelligence:** Compares rejection against verified requirements. If a rule cannot be verified from supplied documents, output `"Verification required"`.
- **Contradiction Detection Engine:** Highlights inconsistencies between rejection reasons, submitted evidence, previous notices, claimed/approved amounts, and dates.
- **Rejection Replay (Signature Feature):** Tracks history across multiple rejection rounds and flags when a previously addressed objection reappears after corrective evidence was submitted.
- **Appeal Readiness Score (Deterministic 100-Point Scale):**
  - Required documents available: 30 pts
  - Rejection grounds addressed: 25 pts
  - Supporting evidence mapped: 20 pts
  - Relevant requirements verified: 15 pts
  - Submission procedure and deadline verified: 10 pts
- **Automated Resolution Package:** Editable formal appeal letter, indexed supporting evidence, chronology of events, outstanding objections, and missing-document checklist exportable as PDF (`jsPDF`).

## Synthetic Demonstration Case (`JOS-2026-001`)
- Category: Medical reimbursement claim (83-year-old retired employee)
- Original Claim: ₹3,50,000 | Disputed Amount: ₹2,00,000
- Documents: `Original_reimbursement_application.pdf`, `Hospital_invoices.pdf`, `Payment_receipts.pdf`, `Rejection_letter.pdf`, `Submission_acknowledgement.pdf`, `Applicable_reimbursement_rules.pdf`
- Rejection Replay History:
  - Round 1 (10 Aug): "Original invoice missing" -> Corrective invoice & acknowledgement submitted.
  - Round 2 (25 Aug): "Signature mismatch" -> Certified signature verification submitted.
  - Round 3 (12 Sep): "Original invoice missing" reappears + "Essentiality certificate incomplete" + "Certain expenses inadmissible" (unverified rule).

## Tech Stack
- Frontend: React + TypeScript + Vite + Tailwind CSS + Lucide React + jsPDF
- Backend: Node.js + Express + TypeScript + Multer + pdf-parse + better-sqlite3 + Zod + OpenAI SDK
- Testing: Vitest
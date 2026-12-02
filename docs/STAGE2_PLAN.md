# Stage 2 — Implementation blueprint

[Stage 1](STAGE1_UNDERSTAND.md) found existing OTP, ownership, PDF validation, identifier masking, and deterministic engines. This plan extends those implementations and makes their results available in the real-case workflow. [AGENTS.md](../AGENTS.md) defines the repository rules that apply to the work.

## 1. SQLite schema and migration

Extend `initializeSchema` using the existing strict tables and SQLite foreign keys. Apply schema changes transactionally, make migrations repeatable, and test them against both a fresh database and one from before case ownership was introduced. Verify referential integrity with `PRAGMA foreign_key_check`. [Current schema](../server/src/db/schema.ts)

| Table | Target contract and migration |
| --- | --- |
| `users` | Keep immutable UUID `id TEXT PRIMARY KEY` and unique, non-null normalized `email TEXT`. Trim and lowercase email at challenge reservation. Verification derives the identity from the stored challenge. Create real users only after consuming a valid challenge. Keep development judge identities separately identifiable by the reserved domain and reject that domain in public OTP requests. Preserve all existing IDs and relations. If an older database has inconsistent normalized emails, resolve collisions explicitly before enforcing uniqueness. |
| `otp_challenges` | Keep normalized `email` as the primary key for the one-active-challenge rule, unique UUID `id`, `code_hash BLOB`, expiry in integer Unix milliseconds, bounded integer `attempts` from 0 through 3, and boolean integer `used`. Add an index on `expires_at` for pruning. Store a keyed SHA-256 digest bound to the challenge ID. Reserve and verify in immediate transactions. Atomically consume a successful challenge, create or retrieve the user, and create the session. A failed delivery may delete only its own reservation by challenge ID. Run bounded expiry cleanup so stale entries do not depend solely on future sign-ins. |
| `auth_sessions` | Keep the UUID session ID, required user foreign key with cascade, and integer expiry. Add an expiry index if using scheduled expiry cleanup and a user index for scoped revocation queries. Verify the signed token and matching live row on each authenticated request. Logout revokes the presenting session. Keep the current policy that other valid devices remain signed in. |
| `cases` | Retain the nullable owner FK for legacy compatibility. Require every API-created real or demo case to have a server-assigned owner. Never guess a legacy owner from an email, filename, or first access. Add an owner/listing index on `(user_id, created_at, id)`. Keep human review true. |
| `audit_logs` | Keep integer event ID, case FK with cascade, action, and UTC timestamp. Add nullable `actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL` and nullable `round_id INTEGER` with a same-case composite FK to rounds. Preserve historical rows with unknown actors. New user actions record the session user. Use a typed action allowlist in the writer and retain the `(case_id, id)` index for cursor pagination. Record create, demo, round/evidence changes, downloads, verification changes, and analysis outcomes. Store action metadata only. Keep the existing deletion contract that purges the case audit trail. |

Persist source coordinates alongside findings. Add an objection-citation relation keyed to the same-case objection and document, with citation role, positive page, and exact extract. Retain the existing evidence mapping relation. For structured observations and reconciliation results, use a case/round-scoped record with a schema version, Zod-validated input and result payloads, and evaluation date. Store citation references as rows with same-case composite foreign keys. Bind evaluations to their saved input revision so later edits cannot silently reuse a stale result. Existing records without source coordinates remain reviewable as legacy data and receive no automatic upgrade to verified. [Case routes](../server/src/routes/cases.ts) · [Grounding guard](../server/src/engines/groundingGuard.ts)

Write successful mutation events in the same transaction as the state they describe. Record downloads only after successful transfer. Keep case deletion staged with rollback restoration and startup recovery. For new upload and round flows, stage files under generated names, remove staged data on rejection, and define startup recovery for files written before a database commit. Depend on SQLite uniqueness and transaction checks for concurrent round numbering. [Deletion service](../server/src/db/caseDeletion.ts)

## 2. Deterministic TypeScript contracts

The declarations below describe the intended interfaces. Extend the existing engines and adapt their callers. Validate at the API and AI boundaries with Zod. Use branded types only behind runtime validators. AI may propose candidates with citations for review. Only independently entered or human-confirmed values enter evaluations. Version and return evaluation results from the case API even when AI is disabled or unavailable. [Financial engine](../server/src/engines/financialReconciler.ts) · [Chronology engine](../server/src/engines/chronologyValidator.ts)

```ts
type Paise = number; // Nonnegative safe integer.
type CalendarDate = string; // Validated and normalized to YYYY-MM-DD.

interface Citation {
  documentId: string;
  pageNumber: number;
  extract: string;
}

type Observation<T> =
  | { value: T; origin: "entered" }
  | { value: T; origin: "document"; source: Citation }; // Grounded and human-confirmed.

interface FinancialReconciliationInput {
  claimedPaise: Observation<Paise>;
  approvedPaise?: Observation<Paise>;
  disputedPaise?: Observation<Paise>;
  invoiceItemsPaise?: readonly Observation<Paise>[];
}

type FinancialCheck = "approval" | "invoice_total" | "disputed_balance";

interface FinancialReconciliationResult {
  invoiceTotalPaise: Paise | null;
  differencePaise: number | null; // Signed claim minus approval.
  expectedDisputedPaise: Paise | null;
  checks: Record<FinancialCheck, "match" | "mismatch" | "missing_input">;
  discrepancies: readonly {
    code: "approved_exceeds_claimed" | "invoice_total_mismatch" | "disputed_balance_mismatch";
    differencePaise: number;
  }[];
}

type ClaimEvent = "admission" | "discharge" | "claimSubmission" | "rejection";

type DeadlineRule =
  | { dueDate: CalendarDate }
  | { calendarDaysAfterRejection: number };

interface ChronologyInput {
  events: Partial<Record<ClaimEvent, Observation<string>>>;
  asOf: CalendarDate;
  verifiedDeadline?: {
    rule: DeadlineRule;
    source: Citation;
  };
}

type DeadlineResult =
  | { status: "Verification required"; dueDate: null; daysRemaining: null }
  | { status: "upcoming" | "due_today" | "overdue"; dueDate: CalendarDate; daysRemaining: number };

interface ChronologyResult {
  valid: boolean;
  normalizedEvents: Partial<Record<ClaimEvent, CalendarDate>>;
  missingEvents: readonly ClaimEvent[];
  invalidEvents: readonly ClaimEvent[];
  outOfOrder: readonly { earlier: ClaimEvent; later: ClaimEvent }[];
  deadline: DeadlineResult;
}

declare function reconcileFinances(input: FinancialReconciliationInput): FinancialReconciliationResult;
declare function validateChronology(input: ChronologyInput): ChronologyResult;
```

- **Money.** Parse decimal INR input exactly into paise and reject unsafe values, negative amounts, fractional paise, and overflow. Preserve zero as an observed value. Keep the invoice total unknown if line items are absent or empty. Compare the invoice total to the claim, flag approval above claim, and compare an independently reported dispute to the expected nonnegative balance. Use the existing discrepancy conventions for signed deltas. If approval is missing, leave both approval and disputed-balance checks incomplete. The approval check passes when a reported approval is at most the claim. Never derive approval from the dispute before checking the two values against each other.
- **Dates.** Normalize valid ISO or supported day-first inputs to a UTC calendar day. Reject impossible dates and allow same-day claim events. Compare all known pairs in event order, including across missing events. Take `asOf` explicitly. API callers supply the case evaluation date using the configured India calendar and persist that date with the result. A deadline requires a grounded, human-verified rule and a valid rejection date. Reject deadlines before rejection, invalid or overflowing offsets, and unresolved or conflicting rules. Reuse the TypeScript calendar parser and comparisons for Replay, preserving the requirement that the correction and addressed dates precede the later rejection. [Replay engine](../server/src/engines/rejectionReplay.ts)

### Grounding and verification

```ts
type CitationRole = "notice" | "supporting_evidence" | "policy_rule" | "contradiction";

interface GroundingInput {
  caseId: string;
  roundId: number;
  role: CitationRole;
  citation: Citation;
}

type GroundingFailure =
  | "source_unavailable" | "wrong_kind_or_round" | "invalid_page" | "extract_mismatch";

type GroundingResult =
  | { status: "Grounded"; citation: Citation; filename: string }
  | { status: "Verification required"; reason: GroundingFailure };

declare function verifyGrounding(
  input: GroundingInput,
  resolveCaseDocument: (caseId: string, documentId: string) => GroundingDocument | undefined,
): GroundingResult;

interface GroundingDocument {
  id: string;
  caseId: string;
  roundId: number | null;
  roundNumber: number | null;
  filename: string;
  kind: "rejection_notice" | "supporting" | "policy";
  pageCount: number;
  pages: readonly { pageNumber: number; text: string }[];
}
```

- The service resolves trusted metadata and source pages from the authorized case. The deterministic checker verifies identity and case, allowed document kind and round, positive page within the saved count, and an exact nonblank contiguous excerpt on that page. A current notice must belong to the evaluated round. Historical notice citations for contradictions must come from an earlier round of the same case. Resolve round order from stored round numbers. Case-wide supporting and policy documents may be used where relevant. The public contract collapses foreign and missing sources to the same failure.
- Validate model output against the redacted page it actually saw. Resolve model document IDs to trusted database IDs and revalidate the exact excerpt against the local source page after local token restoration before storing local citation coordinates. Run strict Zod validation before passing model output downstream. Keep raw originals, token maps, filenames, account details, and unredacted text out of model requests.
- `Grounded` describes source provenance. Mark a requirement verified only after human review of authority, applicability, and the grounded provision. Otherwise return `Verification required`, leave the rule unverified for readiness, and withhold derived deadlines. Require a citation for each side of a claimed contradiction and preserve them for review. No requirement or contradiction becomes a finding solely on the strength of a model classification.

## 3. API route security contracts

Use Helmet and same-origin HTTPS in production. Auth and case responses use `Cache-Control: no-store`. State-changing browser requests require a configured same-origin `Origin` and reject cross-origin requests, including same-site sibling origins. Automated test clients should provide the expected origin. Validate content type and size before decoding and use strict Zod for request bodies, query parameters, and IDs. Keep external errors generic and exclude document text, identifiers, credentials, and filesystem paths from operational logs.

| Route | Access and contract |
| --- | --- |
| `GET /api/health` | Public liveness response with coarse status only. |
| `POST /api/auth/request-otp` | Public same-origin JSON. Respond `202` with an opaque challenge ID for accepted requests independent of account existence. Apply per-IP request/verify limits and the per-email cooldown. Return `429` for throttling and generic `503` on delivery failure. Use shared limiter state if deploying multiple instances. Only development may print codes. |
| `POST /api/auth/verify-otp` | Public same-origin JSON containing challenge ID and code. Return `200` and the session cookie on success, `401` for invalid, expired, or used challenges, and `429` when locked or throttled. Verify the HMAC in constant time. Cookie is HttpOnly, SameSite Strict, and Secure in production. |
| `GET /api/auth/session`, `POST /api/auth/logout` | Return the current minimal session view or an unauthenticated state. Logout accepts same-origin JSON, revokes the presented live session when available, clears the matching cookie, and returns idempotent `204`. |
| `POST /api/auth/demo`, `POST /api/cases/load-sample` | Judge sign-in is development-only and rate-limited. Loading the sample requires a live session and returns an idempotent per-owner synthetic case, with an audit event. It works with AI disabled. |
| `POST /api/cases` | Authenticate and limit upload capacity before multipart buffering. Assign ownership from the session and create Round 1. Accept only classified PDFs with at least one rejection notice. Validate claimed values, text lengths, and dates. Return `201` with the case and deterministic evaluation, including incomplete checks and human review status. The target flow moves the model call to the preview-and-confirm routes after saving the case locally. |
| `GET /api/cases`, `GET /api/cases/:caseId` **(new)** | List only cases owned by the authenticated user, with bounded cursor pagination. The detail response returns rounds, source references, and deterministic findings. Exclude local paths, auth material, and unrelated case data. |
| `POST /api/cases/:caseId/rounds` **(new)** | Authenticate, authorize ownership, and enforce upload budgets before buffering. Validate and persist the new notice and associated evidence under the same case. Allocate the round in a transaction, and return `201` with the updated evaluation and Replay. Use a client request ID scoped to the case to make a retry safe. Conflicting reuse or a stale expected case revision returns `409`. |
| `POST /api/cases/:caseId/rounds/:roundId/corrections` **(new)** | Verify ownership and same-case membership for the round, objection, and documents. Validate the entered correction date and require recorded evidence before marking a ground addressed. Update Replay and audit transactionally. Use the same revision and retry rules as round creation. Return `200` with the updated round. |
| `PATCH /api/cases/:caseId/rounds/:roundId/verification` **(new)** | Owner only. Accept strict structured observations and human rule-review decisions for the round. Resolve referenced documents against the case, verify cited pages locally, and require an expected revision. Save changed inputs, evaluation and audit event atomically. Return `200` with the new revision or `409` for stale input. |
| `POST /api/cases/:caseId/rounds/:roundId/analysis-preview`, `POST /api/cases/:caseId/rounds/:roundId/analysis` **(new)** | Owner only. The preview prepares redacted text locally and returns a short-lived approval reference bound to the user, round and exact document revision. Analyze only after explicit confirmation of that preview. Recheck ownership, approval expiry and document revision at dispatch and recheck ownership and revision before saving results. Rate-limit dispatch per user and reject a stale revision with `409`. |
| `GET /api/cases/:caseId/documents/:documentId` | Owner only. Resolve by case and document ID, enforce a path under that case's storage directory, and serve as an attachment with `nosniff`. Record a successful download. |
| `GET /api/cases/:caseId/audit-log`, `DELETE /api/cases/:caseId` | Owner only. Return bounded audit pages ordered by event ID. Recheck owner in the deletion transaction. Return `204` after successful deletion and cleanup or `202` when the case is deleted and file cleanup is queued. |

For case routes, return `401` without a live session and identical `404` responses for missing, foreign, ownerless, and mismatched nested resources. This intentionally replaces the current foreign-case `403`. Use `400` for invalid fields or unreadable PDFs, `415` for unsupported request media types or non-PDF file signatures, `413` for size or parser-budget limits, and `429` for throttle or concurrency limits. Update client error handling and route tests with the contract changes. [Auth routes](../server/src/routes/auth.ts) · [Case routes](../server/src/routes/cases.ts)

Retain the 10-file and 10 MiB per-file limits and enforce an aggregate file-byte cap. Check `%PDF-` before parsing. Set explicit server-side limits for concurrent uploads, page count, extracted text, and parse duration. Parse in an isolated worker that can be terminated at the budget. Set the exact parser limits using local resource measurements and test rejection and cleanup at each boundary. For AI analysis, keep originals local, mask recognized identifiers, expand coverage to contact and claim identifiers, and allow review of the redacted text before transmission. If masking or review fails, keep the documents available locally and skip the model call. Escape delimiters and wrap all extracted content in `<document_content>`. [Upload filter](../server/src/security/pdfUpload.ts) · [Redactor](../server/src/security/piiRedactor.ts) · [Pipeline](../server/src/ai/rejectionPipeline.ts)

## Implementation order and acceptance

1. Land the schema migration, controlled audit writer, and session/owner middleware. Test fresh and legacy databases, repeat migration, foreign keys, OTP expiry, attempt exhaustion, single consumption, delivery failure, logout, cross-origin requests, and identical foreign/missing results.
2. Add bounded ingestion, local observation entry, and redacted analysis preview, then wire the financial, chronology, and grounding contracts into case creation and retrieval. Test zero versus missing values, unsafe paise and overflow, leap dates and out-of-order events, unsupported deadlines, mismatched citations, and relevant quotes whose authority or applicability is unverified.
3. Add later rounds and correction recording, move Replay comparisons to TypeScript, and surface verified sources and deterministic findings in the workspace and export. Test two independent accounts, subsequent-round Replay on real uploads, safe retry, failed persistence cleanup, deletion rollback, and the offline synthetic case.
4. Run `npm test` and `npm run typecheck`. Exercise production-style OTP delivery with a controlled test callback or stub server, proxy configuration, multipart limits, and the browser workflow before calling the implementation complete.

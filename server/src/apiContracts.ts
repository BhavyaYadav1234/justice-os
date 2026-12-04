import { z } from "zod";

const id = z.string().regex(/^[A-Za-z0-9-]+$/);
const rowId = z.number().int().positive();
const date = z.string().refine((value) => Number.isFinite(Date.parse(value)));
export const apiError = z.object({ error: z.string() });
const user = z.object({ id: z.uuid(), email: z.email() });
export const loginReply = z.object({ user });
export const sessionReply = z.object({ user: user.nullable(), development: z.boolean() });
export type SessionUser = z.infer<typeof user>;
export const sandboxDomain = "@justiceos.local";

const page = z.object({ pageNumber: rowId, text: z.string() });
const citation = z.object({ documentId: id, pageNumber: rowId, extract: z.string() });
const objection = z.object({
  objectionKey: z.string(), category: z.string(), description: z.string(), addressedAt: date.nullable(),
  ruleVerification: z.enum(["Verified", "Verification required"]), rule: citation.nullable(),
  notice: citation.optional(),
});
const round = z.object({
  roundNumber: rowId, rejectionDate: date, submittedAt: date.nullable(), correctiveAction: z.string().nullable(),
  objections: z.array(objection),
});
const caseDocument = z.object({
  id, filename: z.string(), kind: z.string(), roundNumber: rowId.nullable(),
  pages: z.array(page), pdfUrl: z.string().regex(/^\/api\/cases\/[A-Za-z0-9-]+\/documents\/[0-9]+(?:\/file)?$/).optional(),
});
const evidence = citation.extend({ documentId: z.union([id, rowId]), roundNumber: rowId, objectionKey: z.string() });
const replay = z.array(z.object({
  objection: objection.pick({ objectionKey: true, category: true, description: true, addressedAt: true }),
  flag: z.literal("recurring_unresolved_objection").nullable(),
  priorRounds: z.array(rowId).optional(),
  priorCorrections: z.array(z.object({ roundNumber: rowId, documentId: rowId, submittedAt: date })),
}));
const analysisMode = z.enum(["heuristic_fallback", "structured_outputs", "pending_review"]);
const check = z.enum(["match", "mismatch", "missing_input"]);
const amount = z.number().int();
const financialComparison = z.object({
  claimedPaise: amount, approvedPaise: amount.nullable(), reportedDisputedPaise: amount.nullable(),
  invoiceTotalPaise: amount.nullable(), differencePaise: amount.nullable(), expectedDisputedPaise: amount.nullable(),
  checks: z.object({ approval: check, invoice_total: check, disputed_balance: check }),
  discrepancies: z.array(z.object({
    code: z.enum(["approved_exceeds_claimed", "invoice_total_mismatch", "disputed_balance_mismatch"]),
    differencePaise: amount,
  })),
});
const claimEvent = z.enum(["admission", "discharge", "claimSubmission", "rejection"]);
const chronology = z.object({
  valid: z.boolean(), normalizedEvents: z.partialRecord(claimEvent, date), missingEvents: z.array(claimEvent),
  invalidEvents: z.array(claimEvent), outOfOrder: z.array(z.object({ earlier: claimEvent, later: claimEvent })),
  deadline: z.object({
    status: z.enum(["Verification required", "overdue", "due_today", "upcoming"]),
    dueDate: date.nullable(), daysRemaining: amount.nullable(),
  }),
});
const readiness = z.object({
  score: amount, breakdown: z.object({
    requiredDocuments: amount, rejectionGroundsAddressed: amount, supportingEvidenceMapped: amount,
    rulesVerified: amount, procedureAndDeadlineVerified: amount,
  }),
});
export const analysisDetails = z.object({
  objections: z.array(objection), evidenceMappings: z.array(evidence), appealDraft: z.string(), analysisMessage: z.string(),
  contradictions: z.array(z.object({ objectionKey: z.string(), source: citation })).optional(),
});
export const roundResult = z.object({
  analysisMode, financialComparison, chronology, evaluationDate: date, readiness, replay,
  analysis: analysisDetails.optional(),
});
export type RoundResult = z.infer<typeof roundResult>;
export const caseReply = z.object({
  id, displayId: id.optional(), category: z.string().optional(), institution: z.string(), desiredOutcome: z.string(),
  claimAmountPaise: z.number().int().nonnegative(), disputedAmountPaise: z.number().int().nonnegative(),
  approvedAmountPaise: z.number().int().nonnegative().nullable().optional(),
  isSynthetic: z.boolean(), requiresHumanReview: z.boolean().optional(),
  rounds: z.tuple([round.extend({ analysisMode: analysisMode.optional() })], round.extend({ analysisMode: analysisMode.optional() })),
  documents: z.array(caseDocument), evidenceMappings: z.array(evidence), replay,
  analysisAvailable: z.boolean().optional(), analysisMessage: z.string().optional(), appealDraft: z.string().optional(),
  analysisMode: analysisMode.optional(), financialComparison: financialComparison.optional(),
  chronology: chronology.optional(), evaluationDate: date.optional(), readiness: readiness.optional(),
});
export const demoLoginReply = loginReply.extend({ case: caseReply });
export const analysisReply = analysisDetails.extend({ case: caseReply });
export const previewReply = z.object({
  approval: z.string().regex(/^\d{13}\.[a-f0-9]{64}\.[a-f0-9]{64}$/),
  documents: z.array(z.object({ id, kind: z.enum(["rejection_notice", "supporting", "policy"]), pages: z.array(page) })),
});
const auditEntry = z.object({ id: rowId, action: z.string(), timestamp: date, actorUserId: id.nullable() });
export const caseListReply = z.object({
  cases: z.array(z.object({ id, category: z.string(), institution: z.string(), isSynthetic: z.boolean() })),
  nextCursor: z.string().nullable(),
});
export type CaseList = z.infer<typeof caseListReply>;
export const auditReply = z.object({ entries: z.array(auditEntry), nextCursor: rowId.nullable() });
export type AuditEntry = z.infer<typeof auditEntry>;
export type CaseData = z.infer<typeof caseReply>;
export type Citation = z.infer<typeof citation>;
export type Evidence = z.infer<typeof evidence>;
export type Objection = z.infer<typeof objection>;
export type AnalysisPreview = z.infer<typeof previewReply>;

export async function readApiReply<T>(
  response: Response,
  schema: { parse(input: unknown): T },
  fallback: string,
): Promise<T> {
  const payload: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = apiError.safeParse(payload);
    throw new Error(error.success ? error.data.error : fallback);
  }
  try {
    return schema.parse(payload);
  } catch {
    throw new Error(fallback);
  }
}

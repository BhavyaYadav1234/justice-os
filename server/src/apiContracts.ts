import { z } from "zod";

const id = z.string().regex(/^[A-Za-z0-9-]+$/);
const rowId = z.number().int().positive();
const date = z.string().refine((value) => Number.isFinite(Date.parse(value)));
export const apiError = z.object({ error: z.string() });
const user = z.object({ id: z.uuid(), email: z.email() });
export const loginReply = z.object({ user });
export const sessionReply = z.object({ user: user.nullable(), development: z.boolean() });
export const otpReply = z.object({ challengeId: z.uuid() });
export type SessionUser = z.infer<typeof user>;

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
  pages: z.array(page), pdfUrl: z.string().regex(/^\/api\/cases\/[A-Za-z0-9-]+\/documents\/[0-9]+$/).optional(),
});
const evidence = citation.extend({ documentId: z.union([id, rowId]), roundNumber: rowId, objectionKey: z.string() });
export const caseReply = z.object({
  id, displayId: id.optional(), institution: z.string(), desiredOutcome: z.string(),
  claimAmountPaise: z.number().int().nonnegative(), disputedAmountPaise: z.number().int().nonnegative(),
  isSynthetic: z.boolean(), rounds: z.tuple([round], round), documents: z.array(caseDocument),
  evidenceMappings: z.array(evidence), replay: z.array(z.object({
    objection: objection.pick({ objectionKey: true, category: true, description: true, addressedAt: true }),
    flag: z.literal("recurring_unresolved_objection").nullable(),
    priorCorrections: z.array(z.object({ roundNumber: rowId, documentId: rowId, submittedAt: date })),
  })),
  analysisAvailable: z.boolean().optional(), analysisMessage: z.string().optional(), appealDraft: z.string().optional(),
});
export const analysisReply = z.object({
  objections: z.array(objection), evidenceMappings: z.array(evidence), appealDraft: z.string(), analysisMessage: z.string(),
});
export const previewReply = z.object({
  approval: z.string().regex(/^\d{13}\.[a-f0-9]{64}\.[a-f0-9]{64}$/),
  documents: z.array(z.object({ id, kind: z.enum(["rejection_notice", "supporting", "policy"]), pages: z.array(page) })),
});
const auditEntry = z.object({ id: rowId, action: z.string(), timestamp: date, actorUserId: id.nullable() });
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

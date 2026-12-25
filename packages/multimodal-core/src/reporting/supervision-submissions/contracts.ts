/** 监管确认只提交说明事项或复核原回复；企业业务更正、资金与处罚均不在此合同。 */
import { z } from "zod";
import { BillingEvidence } from "../../billing/contracts";
import { OpenSupervisionCase, ReportingId, ReviewSupervisionCase, SupervisionCaseDetail, SupervisionCaseSchema,
  SupervisionIssuance, SupervisionRequirements } from "../contracts";
const Hash = z.string().regex(/^[0-9a-f]{64}$/), Time = z.string().datetime(), Version = z.string().min(1).max(191);
export const PrepareSupervisionRequest = OpenSupervisionCase.extend({ kind: z.literal("request"), enterpriseId: ReportingId, dueAt: Time,
  requirements: SupervisionRequirements.optional() }).strict();
export const PrepareSupervisionReview = ReviewSupervisionCase.extend({ kind: z.literal("review"), enterpriseId: ReportingId, caseId: ReportingId }).strict();
export const PrepareSupervisionSubmission = z.discriminatedUnion("kind", [PrepareSupervisionRequest, PrepareSupervisionReview]);
export const SubmitSupervisionRequest = PrepareSupervisionRequest.extend({ sourceVersion: Version, sourceHash: Hash, issuanceHash: Hash.optional() }).strict();
export const SubmitSupervisionReview = PrepareSupervisionReview.extend({ replyEventId: ReportingId, replyHash: Hash }).strict();
export const SubmitSupervision = z.discriminatedUnion("kind", [SubmitSupervisionRequest, SubmitSupervisionReview]);
export type SubmitSupervision = z.infer<typeof SubmitSupervision>;
export function supervisionSelectionFromCommand(command: SubmitSupervision) {
  if (command.kind === "request") {
    const { sourceVersion, sourceHash, issuanceHash, ...selection } = command;
    return selection;
  }
  const { replyEventId, replyHash, ...selection } = command;
  return selection;
}
export const SupervisionTerms = z.object({ tenantId: z.string().min(1).max(191), enterpriseId: ReportingId, caseId: ReportingId, dueAt: Time,
  sourceHash: Hash, operationId: ReportingId, requestedBy: z.string().min(1).max(191), requestedAt: Time, issuance: SupervisionIssuance.optional() }).strict();
export type SupervisionTerms = z.infer<typeof SupervisionTerms>;
export const SupervisionSubmissionPreview = z.object({ enterpriseId: ReportingId, responsibleEnterprise: z.string().min(1).max(160),
  reference: SupervisionCaseSchema.shape.reference, sourceVersion: Version, dueAt: Time.nullable(), caseId: ReportingId.nullable(), caseRevision: z.number().int().min(1).nullable(),
  question: SupervisionCaseSchema.shape.question, issuance: SupervisionIssuance.optional(), replyEventId: ReportingId.nullable(), replyText: z.string().max(5000).nullable(),
  replyEvidence: BillingEvidence.nullable(), replyAttachmentCount: z.number().int().min(0), correctionCount: z.number().int().min(0),
  decision: z.enum(["request", "supplement", "close"]), text: z.string().min(1).max(5000), evidence: BillingEvidence,
  businessExecution: z.literal(false) }).strict();
export const PreparedSupervisionSubmission = z.object({ command: SubmitSupervision, preview: SupervisionSubmissionPreview }).strict();
export const SupervisionSubmissionResult = z.object({ operationId: ReportingId, enterpriseId: ReportingId, caseId: ReportingId, revision: z.number().int().min(1),
  state: SupervisionCaseSchema.shape.state, sourceUpdatedAt: Time, dueAt: Time.nullable(), receiptReference: z.string().min(1).max(191), businessExecution: z.literal(false) }).strict();
export const SupervisionSubmissionDetail = SupervisionCaseDetail.extend({ terms: SupervisionTerms.nullable() }).strict();

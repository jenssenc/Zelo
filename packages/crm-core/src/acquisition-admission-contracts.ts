/** 候选接纳记录原核定、规则和目标用例收据；待分配不创建销售事实，也不授联系许可。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmAcquisitionScoreSchema, CrmAcquisitionVerificationSchema } from "./acquisition-contracts";
import { CrmLeadReceiptSchema } from "./lead-contracts";
import { CrmLeadContactPointReceiptSchema } from "./lead-contact-point-contracts";
import { CreateCrmLeadTaskSchema, CrmLeadTaskReceiptSchema } from "./lead-task-contracts";
import { CrmCustomerAccessCandidateQuerySchema, CrmCustomerAccessCandidatesSchema } from "./customer-access-contracts";

const at = z.string().datetime({ precision: 3 });
const reason = z.string().trim().min(1).max(240);
export const AdmitCrmAcquisitionCandidateSchema = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  ownerId: CrmMemberIdSchema, sourceId: CrmIdSchema, task: CreateCrmLeadTaskSchema.omit({ operationId: true }), reason }).strict();
export type CrmAcquisitionAdmissionCommand = z.infer<typeof AdmitCrmAcquisitionCandidateSchema>;
export const CancelCrmAcquisitionAdmissionSchema = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema, reason }).strict();
export const CrmAcquisitionAdmissionIntentSchema = AdmitCrmAcquisitionCandidateSchema.extend({
  verification: CrmAcquisitionVerificationSchema, score: CrmAcquisitionScoreSchema, requestedAt: at
}).strict();
export type CrmAcquisitionAdmissionIntent = z.infer<typeof CrmAcquisitionAdmissionIntentSchema>;
export const CrmAcquisitionAdmissionResultSchema = z.object({ ownerId: CrmMemberIdSchema, lead: CrmLeadReceiptSchema,
  points: z.array(z.object({ kind: z.enum(["email", "phone"]), receipt: CrmLeadContactPointReceiptSchema }).strict()).max(2),
  task: CrmLeadTaskReceiptSchema, assignment: CrmLeadReceiptSchema.optional(), admittedAt: at }).strict();
export type CrmAcquisitionAdmissionResult = z.infer<typeof CrmAcquisitionAdmissionResultSchema>;
export const CrmAcquisitionAdmissionSchema = z.object({ planId: CrmIdSchema, candidateId: CrmIdSchema, ownerId: CrmMemberIdSchema,
  revision: CrmRevisionSchema, candidateRevision: CrmRevisionSchema, state: z.enum(["pending", "admitted", "cancelled"]),
  intent: CrmAcquisitionAdmissionIntentSchema, pendingReason: z.enum(["receiver_unavailable", "review_required"]).optional(),
  result: CrmAcquisitionAdmissionResultSchema.optional(), cancellation: z.object({ reason, at }).strict().optional(),
  createdAt: at, updatedAt: at }).strict();
export type CrmAcquisitionAdmission = z.infer<typeof CrmAcquisitionAdmissionSchema>;
export const CrmAcquisitionAdmissionLookupSchema = z.object({ admission: CrmAcquisitionAdmissionSchema.nullable(),
  available: z.boolean(), basisCurrent: z.boolean() }).strict();
export const CrmAcquisitionAdmissionOptionsSchema = z.object({ timeZone: z.string().min(1).max(80),
  sources: z.array(z.object({ id: CrmIdSchema, name: z.string().min(1).max(80) }).strict()).max(100), canAssign: z.boolean() }).strict();
export const CrmAcquisitionAssignmentCandidateQuerySchema = CrmCustomerAccessCandidateQuerySchema;
export const CrmAcquisitionAssignmentCandidatesSchema = CrmCustomerAccessCandidatesSchema;
export const CrmAcquisitionAssignmentQuerySchema = z.object({ planId: CrmIdSchema.optional(),
  before: z.object({ candidateId: CrmIdSchema, updatedAt: at }).strict().optional(), limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmAcquisitionAssignmentPageSchema = z.object({ rows: z.array(z.object({ planId: CrmIdSchema, candidateId: CrmIdSchema,
  name: z.string().min(1).max(160), revision: CrmRevisionSchema, candidateRevision: CrmRevisionSchema,
  requestedOwnerId: CrmMemberIdSchema, pendingReason: z.enum(["receiver_unavailable", "review_required"]),
  basisCurrent: z.boolean(), updatedAt: at }).strict()).max(30),
  next: CrmAcquisitionAssignmentQuerySchema.shape.before.nullable(), available: z.boolean() }).strict();

/** 运营数据治理仅保存未分派草稿与原客服移交引用；不创建企业业务命令、权限修改或另一工单状态机。 */
import { z } from "zod";
import { EnterpriseSchema } from "../../enterprise-contracts";
import { BillingEvidence } from "../../billing/contracts";
import { CommunicationReceipt, SupportAssignment, SupportCase } from "../../communications/contracts";
import { OperationsDataset, OperationsRow } from "../operations/contracts";
const Id = z.string().uuid(), UserId = z.string().min(1).max(191), Hash = z.string().regex(/^[a-f0-9]{64}$/), Time = z.string().datetime(), Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
export const OperationsCaseSource = z.object({ enterpriseId: Id, dataset: OperationsDataset, id: Id, revision: Revision.nullable(), sourceVersion: z.string().min(1).max(191).nullable() }).strict();
export const OperationsCaseContent = z.object({ category: z.enum(["data_quality", "organization", "cooperation", "complaint"]), title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(2000), evidence: BillingEvidence, requirement: z.string().trim().min(1).max(2000),
  sources: z.array(OperationsCaseSource).min(1).max(20), responsibleEnterpriseId: Id, assigneeUserId: UserId, dueAt: Time }).strict();
export const SaveOperationsCaseDraft = OperationsCaseContent.extend({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2) }).strict();
export const PrepareOperationsCaseSubmission = z.object({ operationId: Id, enterpriseId: Id, draftId: Id, expectedRevision: Revision }).strict();
export const SubmitOperationsCase = PrepareOperationsCaseSubmission.extend({ draftHash: Hash, responsibilityVersion: z.string().min(1).max(191) }).strict();
export type SubmitOperationsCase = z.infer<typeof SubmitOperationsCase>;
export const OperationsCaseDraft = OperationsCaseContent.extend({ id: Id, tenantId: UserId, enterpriseId: Id, revision: Revision, state: z.enum(["draft", "submitted"]),
  sourceSnapshots: z.array(OperationsRow).min(1).max(20), responsibilityVersion: z.string().min(1).max(191), contentHash: Hash,
  createdBy: UserId, createdAt: Time, updatedBy: UserId, updatedAt: Time,
  submission: z.object({ operationId: Id, submittedRevision: Revision, inputHash: Hash, originalReceipt: CommunicationReceipt, submittedAt: Time }).strict().nullable() }).strict();
export type OperationsCaseDraft = z.infer<typeof OperationsCaseDraft>;
export const OperationsCaseDraftReceipt = z.object({ operationId: Id, enterprise: EnterpriseSchema,
  reporting: z.object({ kind: z.literal("operations_case_draft"), value: OperationsCaseDraft }).strict() }).strict();
export type OperationsCaseDraftReceipt = z.infer<typeof OperationsCaseDraftReceipt>;
export const OperationsCaseQuery = z.object({ enterpriseId: Id, offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(20) }).strict();
export const OperationsCasePage = z.object({ rows: z.array(OperationsCaseDraft), total: z.number().int().min(0) }).strict();
export const OperationsCaseAssigneeQuery = z.object({ search: z.string().trim().min(1).max(191).optional(), selectedUserId: UserId.optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(20) }).strict();
export const OperationsCaseAssignee = z.object({ userId: UserId, name: z.string().trim().min(1).max(191).nullable(),
  role: z.enum(["administrator", "business", "operations"]), memberRevision: Revision, updatedAt: Time.nullable() }).strict();
export const OperationsCaseAssigneePage = z.object({ tenantId: UserId, enterpriseId: Id, enterpriseRevision: Revision,
  authorityVersion: Hash, query: OperationsCaseAssigneeQuery, rows: z.array(OperationsCaseAssignee).max(50), selected: OperationsCaseAssignee.nullable().optional(),
  total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), nextOffset: z.number().int().min(0).nullable() }).strict();
export const OperationsCasePreview = z.object({ command: SubmitOperationsCase, draft: OperationsCaseDraft, financialOrPermissionExecution: z.literal(false) }).strict();
export const OperationsCaseResponsibility = SupportCase.pick({ enterpriseId: true, assignedUserId: true, dueAt: true }).strict();
/** enterpriseId定位原草稿；当前工单责任取currentResponsibility，pendingAssignment尚待目标确认接手。 */
export const OperationsCaseSubmissionResult = z.object({ operationId: Id, tenantId: UserId, enterpriseId: Id, draftId: Id, draftRevision: Revision,
  originalReceipt: CommunicationReceipt, caseId: Id, caseRevision: Revision, state: SupportCase.shape.state,
  currentResponsibility: OperationsCaseResponsibility,
  pendingAssignment: SupportAssignment.extend({ enterpriseId: Id, assignedUserId: UserId, dueAt: Time }).strict(),
  sourceUpdatedAt: Time, receiptReference: z.string().min(1).max(191), financialOrPermissionExecution: z.literal(false) }).strict();
export const OperationsCaseDetail = z.object({ draft: OperationsCaseDraft, original: SupportCase.nullable() }).strict();

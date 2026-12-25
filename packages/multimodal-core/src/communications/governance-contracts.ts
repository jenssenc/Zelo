/** 原治理草稿的不可变引用和共享释放依据；不复制工单或财务账。独立于事项服务，避免合同初始化成环。 */
import { z } from "zod";
import { OperationsRow } from "../reporting/operations/contracts";
import { ReportingQuery, ReportSnapshotSchema } from "../reporting/contracts";
const Id = z.string().uuid(), User = z.string().min(1).max(191), Hash = z.string().regex(/^[a-f0-9]{64}$/);
const sourceReference = OperationsRow.pick({ enterpriseId: true, dataset: true, id: true, revision: true, sourceVersion: true }).strict();
export const GovernanceSupportReference = z.object({
  enterpriseId: Id, draftId: Id, draftRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 2),
  operationId: Id, contentHash: Hash, authorityVersion: Hash,
  responsibilityReference: z.string().min(1).max(191), responsibilityVersion: z.string().min(1).max(191),
  audience: z.object({ visibility: z.literal("support_shared"), requesterUserId: User,
    currentEnterpriseId: Id.nullable(), currentAssigneeUserId: User, pendingEnterpriseId: Id, pendingAssigneeUserId: User }).strict(),
  releases: z.array(z.object({ source: sourceReference,
    reference: z.string().min(1).max(191), version: Hash }).strict()).min(1).max(20)
}).strict();
export type GovernanceSupportReference = z.infer<typeof GovernanceSupportReference>;
export const GovernanceSupportView = z.object({ category: z.enum(["data_quality", "organization", "cooperation", "complaint"]),
  requirement: z.string().min(1).max(2000), evidence: z.string().min(1).max(2000),
  sources: z.array(OperationsRow).min(1).max(20) }).strict();
export type GovernanceSupportView = z.infer<typeof GovernanceSupportView>;
/** 当前原值只给有独立复核权限的运营人员。共享办理记录仅保留所核版本和引用。 */
export const GovernanceReview = z.object({ version: Hash, sources: z.array(OperationsRow).min(1).max(20),
  correctionRequired: z.boolean() }).strict();
export type GovernanceReview = z.infer<typeof GovernanceReview>;
// 共享历史只保留通知与关闭轮次、报告版本的关联摘要。报告身份与标题每次按当前报表读权取得。
export const GovernanceReviewEvidence = z.object({ version: Hash, sources: z.array(sourceReference).min(1).max(20),
  reportNoticeKey: Hash.optional() }).strict();
export const GovernanceReportTarget = ReportSnapshotSchema.pick({ enterpriseId: true, id: true, revision: true });
export type GovernanceReportTarget = z.infer<typeof GovernanceReportTarget>;
export const GovernanceReportQuery = ReportingQuery.pick({ offset: true, limit: true }).extend({ enterpriseId: Id }).strict();
export type GovernanceReportQuery = z.infer<typeof GovernanceReportQuery>;
export const GovernanceReportPage = z.object({
  caseId: Id, caseRevision: ReportSnapshotSchema.shape.revision, enterpriseId: Id,
  rows: z.array(GovernanceReportTarget.extend({ title: ReportSnapshotSchema.shape.title, cutoff: z.string().datetime(),
    matches: z.array(sourceReference.pick({ dataset: true, id: true }).extend({ version: z.string().min(1).max(191).nullable() })).min(1),
    notifiedAt: z.string().datetime().nullable(), canNotify: z.boolean() }).strict()).max(100),
  total: z.number().int().nonnegative()
}).strict();
export type GovernanceReportPage = z.infer<typeof GovernanceReportPage>;

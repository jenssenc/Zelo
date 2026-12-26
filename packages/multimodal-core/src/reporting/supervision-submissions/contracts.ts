/** 监管确认只提交说明事项或复核原回复；企业业务更正、资金与处罚均不在此合同。 */
import { z } from "zod";
import { BillingEvidence } from "../../billing/contracts";
import { MetricId, OpenSupervisionCase, ReportingId, ReportQuery, ReportSnapshotSchema, ReviewSupervisionCase, SupervisionCaseDetail, SupervisionCaseSchema,
  sameReportReference, SupervisionIssuance, SupervisionMetricBasis, SupervisionRequirements, type ReportOutput, type ReportReference } from "../contracts";
const Hash = z.string().regex(/^[0-9a-f]{64}$/), Time = z.string().datetime(), Version = z.string().min(1).max(191);
const QueryMetric = z.object({ query: ReportQuery, metricId: MetricId }).strict();
export const SupervisionMetricSelection = z.discriminatedUnion("origin", [
  z.object({ origin: z.literal("report"), reportId: ReportingId, revision: ReportSnapshotSchema.shape.revision, metricId: MetricId }).strict(),
  QueryMetric.extend({ origin: z.literal("supervision") }),
  QueryMetric.extend({ origin: z.literal("enterprise") })
]);
export type SupervisionMetricSelection = z.infer<typeof SupervisionMetricSelection>;
// 审批卡与后台按同一脱敏口径显示范围，保留筛选维度，不展示筛选对象标识。
export function supervisionMetricDescription(metric: z.infer<typeof SupervisionMetricBasis>) {
  const origin = { report: "原周期报告", enterprise: "企业统计", supervision: "全市监管统计" }[metric.origin];
  const fields = { mode: "运输方式", customerId: "客户", routeId: "线路", region: "区域" };
  const status = { ready: "口径齐全", incomplete: "存在缺项", unavailable: "来源未接通" }[metric.status];
  return { label: [metric.label, metric.unit, status].filter(Boolean).join(" · "),
    scope: [origin, ...metric.filteredBy.map(field => fields[field])].join(" · ") };
}

// 明细和签发共同核对四元组，不能从另一指标或其他修订借用同号记录。
export function supervisionMetricSource(output: ReportOutput, selection: SupervisionMetricSelection, reference: ReportReference) {
  const matches = output.metrics.filter(item => item.id === selection.metricId);
  const metric = matches[0];
  if (matches.length !== 1) return;
  const rows = metric.id === "receivables" ? [...metric.rows, ...(output.receivables?.separateRows ?? [])] : metric.rows;
  if (!rows.some(row => row.references.some(item => sameReportReference(item, reference)))) return;
  const { filter, ...window } = output.query;
  const basis = SupervisionMetricBasis.parse({ ...window, definitionVersion: output.definitionVersion, metricId: metric.id,
    label: metric.label, unit: metric.unit, timeBasis: metric.timeBasis, status: metric.status, filteredBy: Object.keys(filter).sort(),
    origin: selection.origin, ...(selection.origin === "report" && { report: { id: selection.reportId, revision: selection.revision } }) });
  return { basis, metric };
}
export const PrepareSupervisionRequest = OpenSupervisionCase.extend({ kind: z.literal("request"), enterpriseId: ReportingId, dueAt: Time,
  requirements: SupervisionRequirements.optional(), metric: SupervisionMetricSelection.optional() }).strict();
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

/** 报表合同保存时间口径、来源及缺项；期间补充资料单独确认，不把业务毛利冒充企业完整净利润。 */
import { z } from "zod";
import { BillingDecimal, BillingEvidence, BillingMoney } from "../billing/contracts";
import { BusinessReference, SignedSettlementMoney } from "../settlements/contracts";
export const ReportingId = z.string().uuid();
const PlatformId = z.string().min(1).max(191), Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const stamp = { id: ReportingId, tenantId: PlatformId, enterpriseId: ReportingId, revision: Revision, createdBy: PlatformId, updatedBy: PlatformId,
  createdAt: z.string().datetime(), updatedAt: z.string().datetime() };
export const ReportMode = z.enum(["road", "rail", "water", "air", "transfer"]);
export const ReportWindow = z.object({ from: z.string().datetime(), until: z.string().datetime(), timeZone: z.string().min(1).max(80) }).strict();
export type ReportWindow = z.infer<typeof ReportWindow>;
export const ReportFilter = z.object({ customerId: ReportingId.optional(), routeId: ReportingId.optional(), mode: ReportMode.optional(), region: z.string().max(160).optional() }).strict();
const revenueGrouping = {
  revenueShareBy: z.enum(["customer", "route", "region"]).optional(),
  revenueInterval: z.enum(["day", "month"]).optional()
};
export const ReportQuery = ReportWindow.extend({ cutoff: z.string().datetime(), filter: ReportFilter, comparison: ReportWindow.nullable(), ...revenueGrouping }).strict();
export type ReportQuery = z.infer<typeof ReportQuery>;
export const ReportReference = z.object({ enterpriseId: ReportingId, kind: z.enum(["order", "waybill", "trip", "freight", "capacity", "transfer", "performance", "charge", "revenue", "allocation", "movement", "statement", "cost", "invoice", "period"]),
  id: z.string().min(1).max(191), version: z.string().min(1).max(191) }).strict();
export type ReportReference = z.infer<typeof ReportReference>;
export function sameReportReference(left: ReportReference, right: ReportReference) {
  return left.enterpriseId === right.enterpriseId && left.kind === right.kind && left.id === right.id && left.version === right.version;
}
const StationBasis = z.object({ id: ReportingId, revision: Revision, title: z.string().min(1).max(160) }).strict();
export const ReportRow = z.object({ key: z.string().min(1).max(300), label: z.string().max(300), value: z.string().nullable(), unit: z.string().max(30), at: z.string().datetime().nullable(),
  station: StationBasis.optional(),
  receivable: z.object({ counterpartyId: ReportingId, category: z.enum(["outstanding", "excess", "settled", "advance", "draft"]) }).strict().optional(),
  region: z.string().nullable(), references: z.array(ReportReference).min(1), facts: z.array(z.object({ label: z.string(), value: z.string().nullable() }).strict()) }).strict();
export type ReportRow = z.infer<typeof ReportRow>;
// 正负待收仍在原指标逐行列示。未核销收款和草稿独立保存，不参加待收求和。
export const ReceivableBreakdown = z.object({ outstanding: BillingMoney.nullable(), excess: BillingMoney.nullable(),
  advance: BillingMoney.nullable(), draft: BillingMoney.nullable(), separateRows: z.array(ReportRow), missing: z.array(z.string()) }).strict();
export type ReceivableBreakdown = z.infer<typeof ReceivableBreakdown>;
// 同一场站版本、工序和单位才可合计。监管岗位须能回查整组作业。
const Count = z.number().int().nonnegative();
export const ReportStationGroup = z.object({ station: StationBasis, perHour: BillingDecimal, unreported: Count,
  process: z.string().min(1), unit: z.string().min(1), planned: Count, finished: Count, pending: Count,
  cancelled: Count, overruns: Count, workingHours: z.string(), handled: z.string().nullable(), references: z.array(ReportReference).min(1) }).strict();
export const MetricId = z.enum(["orders_created", "orders_completed", "orders_in_transit", "orders_waiting", "duration_trend", "region_ranking", "order_map", "orders_trend", "latest_orders",
  "first_received_weight", "freight_publications", "route_adoptions", "online_deals", "regional_weight", "revenue", "receivables", "gross_margin", "net_profit", "revenue_share", "year_over_year", "taxes", "revenue_trend", "regional_revenue"]);
export const ReportMetric = z.object({ id: MetricId, label: z.string(), unit: z.string(), timeBasis: z.string(), value: z.string().nullable(),
  status: z.enum(["ready", "incomplete", "unavailable"]), missing: z.array(z.string()), rows: z.array(ReportRow) }).strict();
export type ReportMetric = z.infer<typeof ReportMetric>;
export const ReportAggregate = z.object({ metricId: MetricId, key: z.string().max(300), label: z.string().max(300), unit: z.string(),
  revenueNet: SignedSettlementMoney.nullable().optional(),
  value: z.string().nullable(), samples: z.number().int().min(0), references: z.array(ReportReference), missing: z.array(z.string()) }).strict();
export const ReportOrderComposition = z.object({ effective: z.number().int().min(0).nullable(), effectiveGross: BillingMoney.nullable(),
  projectCount: z.number().int().min(0).nullable().default(null), contractCount: z.number().int().min(0).nullable().default(null),
  onlineContractCount: z.number().int().min(0).nullable().default(null), offlineContractCount: z.number().int().min(0).nullable().default(null),
  onlineContractGross: BillingMoney.nullable().default(null), offlineContractGross: BillingMoney.nullable().default(null),
  actualMultimodal: z.number().int().min(0).nullable(), plannedMultimodalOnly: z.number().int().min(0).nullable(), singleMode: z.number().int().min(0).nullable(),
  actualModeUnknown: z.number().int().min(0).nullable(), cancelled: z.number().int().min(0).nullable(), terminated: z.number().int().min(0).nullable(),
  references: z.array(ReportReference), missing: z.array(z.string()) }).strict();
export const ReportTripSummary = z.object({ mode: ReportMode, finishedTrips: z.number().int().min(0), verifiedLoadingTrips: z.number().int().min(0),
  emptyTrips: z.number().int().min(0), emptyTripRate: z.string().nullable(), unknownLoadingTrips: z.number().int().min(0),
  knownEmptyDistanceKm: BillingDecimal.nullable(), consumption: z.array(z.object({ unit: z.string().min(1), quantity: BillingDecimal.nullable(), references: z.array(ReportReference) }).strict()),
  references: z.array(ReportReference), missing: z.array(z.string()) }).strict();
export const CoreFinancialSummary = z.object({ revenueNet: SignedSettlementMoney.nullable(), cost: SignedSettlementMoney.nullable(), receivableGross: SignedSettlementMoney.nullable(),
  invoiceTax: SignedSettlementMoney.nullable(), estimatedCost: SignedSettlementMoney.nullable(), missing: z.array(z.string()), fingerprint: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export type CoreFinancialSummary = z.infer<typeof CoreFinancialSummary>;
const ReviewFingerprint = CoreFinancialSummary.shape.fingerprint;
// 核对只返回本企业待确认的汇总。账内金额、原合同范围及版本均由服务端重读。
export const PeriodLedgerReview = z.object({ enterpriseId: ReportingId, periodId: ReportingId, revision: Revision,
  cutoff: stamp.updatedAt, businessCount: Count, revenueNet: SignedSettlementMoney.nullable(), cost: SignedSettlementMoney.nullable(),
  estimatedCost: SignedSettlementMoney.nullable(), missing: z.array(z.string()), fingerprint: ReviewFingerprint }).strict();
export type PeriodLedgerReview = z.infer<typeof PeriodLedgerReview>;
export const PeriodCategory = z.enum(["external_revenue", "external_cost", "period_expense", "tax_paid", "other_gain", "other_loss"]);
export const PeriodItem = z.object({ category: PeriodCategory, amount: BillingMoney.nullable(), sourceReference: z.string().trim().min(1).max(191),
  coreExclusionConfirmed: z.boolean(), evidence: BillingEvidence }).strict();
export const PeriodCoverage = z.object({ revenue: z.boolean(), cost: z.boolean(), expenses: z.boolean(), taxes: z.boolean(), otherPnl: z.boolean() }).strict();
export const PeriodFields = ReportWindow.extend({ currency: z.literal("CNY"), accountingBasis: z.string().trim().min(1).max(500), coverage: PeriodCoverage,
  items: z.array(PeriodItem).min(1).max(600), replacesId: ReportingId.nullable(), evidence: BillingEvidence }).strict();
// 退补在原草稿上办理。只记录最近一轮，过往修订及操作依据沿原收据回读。
const PeriodReviewEntry = z.object({ revision: Revision, by: PlatformId, at: stamp.updatedAt, text: BillingEvidence }).strict();
const PeriodSupplement = z.object({ request: PeriodReviewEntry, reply: PeriodReviewEntry.nullable() }).strict();
export const PeriodDataSchema = PeriodFields.extend({ ...stamp, state: z.enum(["draft", "confirmed"]), confirmedBy: PlatformId.nullable(), confirmedAt: z.string().datetime().nullable(),
  reconciliation: CoreFinancialSummary.nullable(), supplement: PeriodSupplement.optional(),
  businessReview: z.object({ fingerprint: ReviewFingerprint, businessCount: Count }).strict().optional() }).strict();
export type PeriodData = z.infer<typeof PeriodDataSchema>;
export const SavePeriodData = PeriodFields.extend({ operationId: ReportingId, id: ReportingId.optional(),
  expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1), supplementReply: BillingEvidence.optional() }).strict();
export const ReturnPeriodData = z.object({ operationId: ReportingId, expectedRevision: Revision, reason: BillingEvidence }).strict();
export const ConfirmPeriodData = z.object({ operationId: ReportingId, expectedRevision: Revision, evidence: BillingEvidence,
  reviewFingerprint: ReviewFingerprint.optional() }).strict();
export const ReportCapacitySummary = z.object({ mode: ReportMode, resourceId: z.string(), unit: z.string(), window: ReportWindow,
  supply: BillingDecimal.nullable(), occupied: BillingDecimal.nullable(), utilization: z.string().nullable(), missing: z.array(z.string()), references: z.array(ReportReference) }).strict();
export const PerformanceWeights = z.object({ onTime: BillingDecimal, completion: BillingDecimal, safety: BillingDecimal, damage: BillingDecimal, rating: BillingDecimal }).strict();
export const ReportPerformanceSummary = z.object({ enterpriseId: ReportingId, policyId: ReportingId.nullable(), subjectId: z.string(), subjectKind: z.enum(["driver", "carrier"]), sampleCount: z.number().int().min(0),
  onTimeRate: z.string().nullable(), completionRate: z.string().nullable(), confirmedSafetyEvents: z.number().int().min(0), confirmedDamageEvents: z.number().int().min(0),
  averageRating: z.string().nullable(), weightedScore: z.string().nullable(), weights: PerformanceWeights.nullable(), missing: z.array(z.string()), references: z.array(ReportReference) }).strict();
export const ReportOutputSchema = z.object({ query: ReportQuery, generatedAt: z.string().datetime(), definitionVersion: z.literal("multimodal-v0.2"),
  scope: z.object({ tenantId: PlatformId, enterpriseIds: z.array(ReportingId).min(1), audience: z.literal("operator"), supervision: z.boolean() }).strict(),
  metrics: z.array(ReportMetric), financial: CoreFinancialSummary, capacities: z.array(ReportCapacitySummary), performance: z.array(ReportPerformanceSummary),
  // 只随本次计算保存。历史快照缺项不能用当前账或已舍入的百分比倒推。
  financialBasis: z.object({ grossProfit: SignedSettlementMoney.nullable(), comparisonRevenue: SignedSettlementMoney.nullable(),
    samePeriodLastYear: z.boolean(), costPeriod: ReportReference.extend({ kind: z.literal("period"), id: ReportingId }).optional() }).strict().optional(),
  receivables: ReceivableBreakdown.optional(),
  modeRows: z.array(ReportRow), transferRows: z.array(ReportRow), stationGroups: z.array(ReportStationGroup).optional(),
  aggregates: z.array(ReportAggregate), orderComposition: ReportOrderComposition,
  trips: z.array(ReportTripSummary), missing: z.array(z.string()) }).strict();
export type ReportOutput = z.infer<typeof ReportOutputSchema>;
export const ReportSnapshotSchema = z.object({ ...stamp, kind: z.enum(["overview", "road", "rail", "water", "air", "transfer"]), title: z.string().trim().min(1).max(160),
  query: ReportQuery, output: ReportOutputSchema, evidence: BillingEvidence }).strict();
export type ReportSnapshot = z.infer<typeof ReportSnapshotSchema>;
export const SaveReport = z.object({ operationId: ReportingId, kind: ReportSnapshotSchema.shape.kind, title: ReportSnapshotSchema.shape.title,
  query: ReportQuery, evidence: BillingEvidence }).strict();
export const ReportingQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20),
  from: z.string().datetime().optional(), until: z.string().datetime().optional() }).strict();
export type ReportingQuery = z.infer<typeof ReportingQuery>;
// from/until 沿用创建时间。核算期按半开时间段相交，已确认更正另有独立编号。
export const PeriodListQuery = ReportingQuery.extend({
  state: PeriodDataSchema.shape.state.optional(), replacesId: ReportingId.optional(),
  supplementStatus: z.enum(["pending", "replied"]).optional(),
  periodFrom: ReportWindow.shape.from.optional(), periodUntil: ReportWindow.shape.until.optional(),
  revision: Revision.optional(), sourceReference: PeriodItem.shape.sourceReference.optional(), currency: PeriodFields.shape.currency.optional(),
  includeAmounts: z.literal("true").optional()
});
export type PeriodListQuery = z.infer<typeof PeriodListQuery>;
export const ReportListQuery = ReportingQuery.extend({ periodId: ReportingId.optional() });
const PeriodListRow = PeriodDataSchema.extend({ confirmedAmounts: z.object({
  externalRevenue: BillingMoney.nullable(), externalCost: BillingMoney.nullable(), expenses: BillingMoney.nullable(),
  taxesPaid: BillingMoney.nullable(), otherPnl: SignedSettlementMoney.nullable()
}).strict().optional() });
export type PeriodListRow = z.infer<typeof PeriodListRow>;
export const PeriodPage = z.object({ rows: z.array(PeriodListRow), total: z.number().int().min(0) }).strict();
export const ReportPage = z.object({ rows: z.array(ReportSnapshotSchema), total: z.number().int().min(0) }).strict();
export const ReportExportSchema = z.object({ fileName: z.string(), mediaType: z.literal("application/json"), content: z.string() }).strict();
export const SupervisionNoteSchema = z.object({ ...stamp, reference: ReportReference, sourceVersion: z.string().min(1).max(191),
  text: z.string().trim().min(1).max(5000), evidence: BillingEvidence, previousId: ReportingId.nullable() }).strict();
export type SupervisionNote = z.infer<typeof SupervisionNoteSchema>;
export const SaveSupervisionNote = z.object({ operationId: ReportingId, reference: ReportReference, text: z.string().trim().min(1).max(5000),
  evidence: BillingEvidence, previousId: ReportingId.nullable() }).strict();
export const ReportingReferenceDetail = z.object({ tenantId: PlatformId, enterpriseId: ReportingId, reference: ReportReference, sourceVersion: z.string().min(1).max(191),
  fields: z.array(z.object({ label: z.string(), value: z.string().nullable() }).strict()),
  attachments: z.array(z.object({ attachmentId: PlatformId, fileName: z.string() }).strict()), notes: z.array(SupervisionNoteSchema) }).strict();
export const ReportAttachment = z.object({ attachmentId: PlatformId, fileName: z.string().min(1).max(300), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export const SupervisionCaseSchema = z.object({ ...stamp, reference: ReportReference, sourceVersion: z.string().min(1).max(191),
  question: z.string().trim().min(1).max(5000), state: z.enum(["awaiting_reply", "awaiting_review", "closed"]), evidence: BillingEvidence }).strict();
export type SupervisionCase = z.infer<typeof SupervisionCaseSchema>;
export const SupervisionCaseEventSchema = z.object({ ...stamp, caseId: ReportingId, caseRevision: Revision, kind: z.enum(["requested", "replied", "supplement_requested", "closed"]),
  actorKind: z.enum(["government", "enterprise"]), text: z.string().trim().min(1).max(5000), evidence: BillingEvidence,
  attachments: z.array(ReportAttachment).max(20), withheldAttachments: z.number().int().min(0).default(0), corrections: z.array(ReportReference).max(50) }).strict();
export type SupervisionCaseEvent = z.infer<typeof SupervisionCaseEventSchema>;
// 期限来自原签发材料。旧事项可没有期限，原收据和未请求期限的客户端沿用原结构。
export const SupervisionSchedule = z.object({ dueAt: z.string().datetime().nullable(), overdue: z.boolean() }).strict();
export type SupervisionSchedule = z.infer<typeof SupervisionSchedule>;
// from / until 沿用报表记录的创建区间，即首次签发时间。退补或催办不改变该区间。
export const SupervisionFilters = ReportingQuery.pick({ from: true, until: true }).extend({
  state: SupervisionCaseSchema.shape.state.optional(), search: z.string().trim().max(191).optional(),
  sourceKind: ReportReference.shape.kind.optional(), metricId: MetricId.optional(), includeMetric: z.literal("true").optional(),
  timing: z.enum(["all", "overdue", "pending", "unspecified"]).optional(),
  dueFrom: z.string().datetime().optional(), dueUntil: z.string().datetime().optional()
}).strict();
export type SupervisionFilters = z.infer<typeof SupervisionFilters>;
// 经办归属只供本企业答复岗位使用，不进入市级统计筛选或对外事项。
export const ReplyAssignmentFilter = z.enum(["mine", "unclaimed", "assigned"]);
export const SupervisionCaseQuery = ReportingQuery.extend(SupervisionFilters.shape).extend({ assignment: ReplyAssignmentFilter.optional() });
export const SupervisionDetailQuery = z.object({ include: z.enum(["schedule", "followup", "timeline"]).optional() }).strict();
export const RemindSupervisionCase = z.object({ operationId: ReportingId, expectedRevision: Revision,
  previousReminders: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1) }).strict();
// 催办沿原要求轮次单独计次。企业经办与监管往返的版本均不随催办递增。
export const SupervisionReminder = z.object({ ...stamp, caseId: ReportingId, caseRevision: Revision, dueAt: z.string().datetime() }).strict();
export type SupervisionReminder = z.infer<typeof SupervisionReminder>;
const ReminderSummary = SupervisionReminder.pick({ caseRevision: true, revision: true, updatedAt: true });
export const ReplyAssignment = z.object({ mine: z.boolean(), name: PlatformId.nullable(), revision: Revision }).strict();
export const SupervisionMetricSummary = z.object({ metricId: MetricId, label: ReportMetric.shape.label }).strict();
export const SupervisionListItem = SupervisionCaseSchema.extend({ schedule: SupervisionSchedule.optional(), assignment: ReplyAssignment.nullable().optional(),
  metric: SupervisionMetricSummary.optional() });
export type SupervisionListItem = z.infer<typeof SupervisionListItem>;
export const SupervisionCasePage = z.object({ rows: z.array(SupervisionListItem), total: z.number().int().min(0) }).strict();
// 签发材料说明用途与最少披露内容。签发人及所属组织只从宿主本次核权取得。
export const SupervisionRequirements = z.object({ purpose: z.string().trim().min(1).max(500),
  materials: z.string().trim().min(1).max(2000) }).strict();
// 责任企业只收到核查口径。其他企业、筛选原值、汇总金额与逐单组成不随签发材料外发。
export const SupervisionMetricBasis = ReportWindow.extend({ cutoff: ReportQuery.shape.cutoff, comparison: ReportQuery.shape.comparison,
  ...revenueGrouping,
  definitionVersion: ReportOutputSchema.shape.definitionVersion, ...SupervisionMetricSummary.shape,
  unit: ReportMetric.shape.unit, timeBasis: ReportMetric.shape.timeBasis, status: ReportMetric.shape.status,
  filteredBy: z.array(ReportFilter.keyof()), origin: z.enum(["supervision", "enterprise", "report"]),
  report: z.object({ id: ReportingId, revision: Revision }).strict().optional() }).strict();
export const SupervisionIssuance = z.object({ requirements: SupervisionRequirements, metric: SupervisionMetricBasis.optional(),
  signer: z.object({ name: PlatformId, organizationName: PlatformId.nullable() }).strict() }).strict();
export type SupervisionIssuance = z.infer<typeof SupervisionIssuance>;
// 事项号只用于查验关联。业务原件和企业回复中的更正引用有不同的证据归属。
export const ReportSourceRequest = ReportReference.extend({ caseId: ReportingId.optional() });
export const ReportSourceDetail = ReportingReferenceDetail.extend({ supervision: z.discriminatedUnion("relation", [
  z.object({ caseId: ReportingId, relation: z.literal("original"), metric: SupervisionMetricBasis.optional(), replyRevisions: z.array(Revision) }).strict(),
  z.object({ caseId: ReportingId, relation: z.literal("correction"), replyRevisions: z.array(Revision).min(1) }).strict()
]).optional() });
const SupervisionStep = SupervisionCaseEventSchema.extend({ inboxAt: z.string().datetime().nullable().optional() });
export const SupervisionCaseDetail = z.object({ record: SupervisionCaseSchema, events: z.array(SupervisionStep),
  issuance: SupervisionIssuance.optional(), schedule: SupervisionSchedule.optional(), reminders: z.array(ReminderSummary).optional() }).strict();
export const OpenSupervisionCase = z.object({ operationId: ReportingId, reference: ReportReference, question: SupervisionCaseSchema.shape.question, evidence: BillingEvidence }).strict();
export const ReplySupervisionCase = z.object({ operationId: ReportingId, expectedRevision: Revision, text: SupervisionCaseEventSchema.shape.text, evidence: BillingEvidence,
  attachments: z.array(ReportAttachment).max(20), corrections: z.array(ReportReference).max(50) }).strict();
// 企业内审只存在于本轮经办材料中。对外提交只接受版本，正文由原保存件投影。
export const SupervisionReplyDraft = z.object({ text: z.string().trim().max(5000), evidence: z.string().trim().max(2000),
  measures: z.string().trim().max(2000), nextSteps: z.string().trim().max(2000), disclosure: z.string().trim().max(500),
  internalReview: z.string().trim().max(2000), attachments: ReplySupervisionCase.shape.attachments, corrections: ReplySupervisionCase.shape.corrections }).strict();
export type SupervisionReplyDraft = z.infer<typeof SupervisionReplyDraft>;
export function externalReplyText(draft: SupervisionReplyDraft) {
  return [draft.text, draft.measures && "已办措施：" + draft.measures, draft.nextSteps && "未决计划：" + draft.nextSteps,
    draft.disclosure && "披露范围：" + draft.disclosure].filter(Boolean).join("\n");
}
export const SupervisionReplyWork = z.object({ ...stamp, caseId: ReportingId, caseRevision: Revision,
  action: z.enum(["claim", "save", "transfer"]), assigneeId: PlatformId, assigneeName: PlatformId.nullable(),
  draft: SupervisionReplyDraft.nullable() }).strict();
export type SupervisionReplyWork = z.infer<typeof SupervisionReplyWork>;
export const ReplyWorkIndex = SupervisionReplyWork.pick({ id: true, tenantId: true, enterpriseId: true, caseId: true, caseRevision: true,
  revision: true, assigneeId: true, assigneeName: true, updatedBy: true }).extend({ operationId: ReportingId });
export type ReplyWorkIndex = z.infer<typeof ReplyWorkIndex>;
export const ReplyCandidate = z.object({ userId: PlatformId, name: PlatformId, memberRevision: Revision }).strict();
export const SupervisionReplyDesk = z.object({ tenantId: PlatformId, enterpriseId: ReportingId, caseId: ReportingId, caseRevision: Revision,
  assignment: ReplyAssignment.nullable(), draft: SupervisionReplyDraft.nullable(), candidates: z.array(ReplyCandidate) }).strict();
const replyAction = z.object({ operationId: ReportingId, expectedRevision: Revision, workRevision: Revision }).strict();
export const ChangeSupervisionReply = z.discriminatedUnion("action", [
  replyAction.extend({ action: z.literal("claim"), workRevision: z.literal(0) }),
  replyAction.extend({ action: z.literal("save"), draft: SupervisionReplyDraft }),
  replyAction.extend({ action: z.literal("transfer"), userId: PlatformId, memberRevision: Revision }),
  replyAction.extend({ action: z.literal("submit") })
]);
export const ReviewSupervisionCase = z.object({ operationId: ReportingId, expectedRevision: Revision, decision: z.enum(["supplement", "close"]),
  text: SupervisionCaseEventSchema.shape.text, evidence: BillingEvidence }).strict();
export const PerformancePolicySchema = z.object({ ...stamp, weights: PerformanceWeights, effectiveAt: z.string().datetime(), replacesId: ReportingId.nullable(), evidence: BillingEvidence }).strict();
export type PerformancePolicy = z.infer<typeof PerformancePolicySchema>;
export const SavePerformancePolicy = z.object({ operationId: ReportingId, weights: PerformanceWeights, effectiveAt: z.string().datetime(),
  replacesId: ReportingId.nullable(), evidence: BillingEvidence }).strict();
export const PerformancePolicyPage = z.object({ rows: z.array(PerformancePolicySchema), total: z.number().int().min(0) }).strict();
export const PerformanceReviewSchema = z.object({ ...stamp, reportId: ReportingId, subjectId: z.string().min(1).max(191), subjectKind: z.enum(["driver", "carrier"]),
  action: z.enum(["reward", "improvement"]), text: z.string().trim().min(1).max(5000), evidence: BillingEvidence,
  replacesId: ReportingId.nullable(), snapshot: ReportPerformanceSummary, confirmedBy: PlatformId, confirmedAt: z.string().datetime() }).strict();
export type PerformanceReview = z.infer<typeof PerformanceReviewSchema>;
export const ConfirmPerformanceReview = z.object({ operationId: ReportingId, reportId: ReportingId, subjectId: PerformanceReviewSchema.shape.subjectId,
  subjectKind: PerformanceReviewSchema.shape.subjectKind, action: PerformanceReviewSchema.shape.action, text: PerformanceReviewSchema.shape.text,
  evidence: BillingEvidence, replacesId: ReportingId.nullable() }).strict();
export const PerformanceReviewPage = z.object({ rows: z.array(PerformanceReviewSchema), total: z.number().int().min(0) }).strict();
export const ReportingResultSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("period"), value: PeriodDataSchema }).strict(),
  z.object({ kind: z.literal("report"), value: ReportSnapshotSchema }).strict(), z.object({ kind: z.literal("supervision_note"), value: SupervisionNoteSchema }).strict(),
  z.object({ kind: z.literal("supervision_case"), value: SupervisionCaseSchema }).strict(), z.object({ kind: z.literal("performance_policy"), value: PerformancePolicySchema }).strict(),
  z.object({ kind: z.literal("supervision_reply_work"), value: SupervisionReplyWork }).strict(),
  z.object({ kind: z.literal("supervision_reminder"), value: SupervisionReminder }).strict(),
  z.object({ kind: z.literal("performance_review"), value: PerformanceReviewSchema }).strict()]);
export type ReportingResult = z.infer<typeof ReportingResultSchema>;
export const REPORTING_PERMISSIONS = ["reporting:read", "reporting:period", "reporting:reports", "reporting:supervision-note", "reporting:supervision-reply", "reporting:performance-configure", "reporting:performance-confirm"] as const;
export type ReportingPermission = typeof REPORTING_PERMISSIONS[number];

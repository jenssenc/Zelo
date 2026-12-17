/** MM-T15至23、T30及T37至43的闭合业务输入；身份、授权、原批准和执行事务不来自模型参数。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../src/billing/contracts";
import { BusinessReference, MoneyMovementSchema, ReconciliationCandidate, SaveReconciliationDraft, SaveRefund } from "../../src/settlements/contracts";
import { CreateCustomerRefundDraft } from "../../src/settlements/customer-contracts";
import { InvoiceId, SaveInvoiceCorrectionRequest, SaveInvoiceRequest } from "../../src/invoices/contracts";
import { SubmitCustomerInvoice } from "../../src/invoices/customer-contracts";
import { MetricId, ReportQuery } from "../../src/reporting/contracts";
import { NotificationSource, PreviewView, SaveNotificationDraft, SendNotification } from "../../src/communications/publishing/contracts";
import { OperationsAnalysisInput } from "../../src/reporting/operations/contracts";
import { PrepareInvoiceDraftSubmission } from "../../src/invoices/submission-contracts";
import { PrepareRefundApplication } from "../../src/settlements/refund-applications/contracts";
import { PrepareSupervisionRequest, PrepareSupervisionReview } from "../../src/reporting/supervision-submissions/contracts";
import { SaveOperationsCaseDraft, PrepareOperationsCaseSubmission } from "../../src/reporting/operations-cases/contracts";
const scope = z.object({ enterpriseId: InvoiceId }).strict();
const page = { offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(20) };
export const FinanceExplainInput = scope.extend({ target: z.enum(["charge", "statement", "movement", "refund", "business", "report", "customer_business"]), recordId: InvoiceId.nullable(),
  customerId: InvoiceId.nullable(), business: BusinessReference.nullable(), ...page,
  section: z.enum(["summary", "adjustments", "revenues", "allocations", "lines", "metrics", "metric_rows", "charges", "statements", "movements", "refunds",
    "issues", "quantities", "documents", "exceptions", "invoice_obligations"]).default("summary"), metric: MetricId.nullable().default(null) }).strict();
export const ReconciliationInput = scope.extend(SaveReconciliationDraft.shape).strict();
export const InvoiceCheckInput = scope.extend({ target: z.enum(["quota", "red_quota", "request", "book", "customer_book", "customer_request"]), recordId: InvoiceId,
  customerId: InvoiceId.nullable(), ...page, section: z.enum(["summary", "lines", "matches", "allocations", "events", "corrections", "observations", "differences", "transcriptions"]).default("summary"), matchId: InvoiceId.nullable().default(null) }).strict();
export const InvoiceDraftInput = z.discriminatedUnion("kind", [scope.extend({ kind: z.literal("business"), command: SaveInvoiceRequest }).strict(),
  scope.extend({ kind: z.literal("correction"), command: SaveInvoiceCorrectionRequest }).strict(), scope.extend({ kind: z.literal("customer"), customerId: InvoiceId, command: SubmitCustomerInvoice }).strict()]);
export const RefundDraftInput = z.discriminatedUnion("kind", [scope.extend({ kind: z.literal("enterprise"), command: SaveRefund }).strict(),
  scope.extend({ kind: z.literal("customer"), customerId: InvoiceId, command: CreateCustomerRefundDraft }).strict()]);
export const OnboardingCheckInput = scope.extend(page).strict();
export const SupervisionInput = scope.extend({ query: ReportQuery, metric: MetricId, ...page }).strict();
export const OperationsAnalyzeInput = OperationsAnalysisInput;
export const InvoiceSubmitInput = PrepareInvoiceDraftSubmission;
export const RefundSubmitInput = PrepareRefundApplication;
export const SupervisionRequestInput = PrepareSupervisionRequest;
export const SupervisionReviewInput = PrepareSupervisionReview;
export const OperationsCaseDraftInput = SaveOperationsCaseDraft;
export const OperationsCaseSubmitInput = PrepareOperationsCaseSubmission;
export const FinanceSourceReference = NotificationSource;
const contentDraft = z.object({ operationId: InvoiceId, source: FinanceSourceReference.extend({ kind: z.literal("content") }),
  mode: z.enum(["new", "revise"]), title: z.string().trim().min(1).max(160), summary: z.string().trim().min(1).max(1000),
  text: z.string().trim().min(1).max(5000), evidence: BillingEvidence }).strict();
/** 分类、受众、来源许可与有效期只取获权原内容版本；工具仅编辑文案，不用模型补齐发布依据。 */
export const ContentDraftInput = z.discriminatedUnion("category", [contentDraft.extend({ category: z.literal("news") }),
  contentDraft.extend({ category: z.literal("notice") }), z.object({ category: z.literal("support_reply"), operationId: InvoiceId,
    enterpriseId: InvoiceId.nullable(), source: FinanceSourceReference.extend({ kind: z.literal("support") }),
    text: z.string().trim().min(1).max(2000), evidence: BillingEvidence, visibility: z.enum(["shared", "internal"]) }).strict()]);
/** 原业务通知不允许模型以手写公告替换业务来源；公共来源沿原合同允许 enterpriseId=null。 */
export const NotificationDraftInput = SaveNotificationDraft.omit({ content: true }).extend({ source: NotificationSource }).strict();
export const NotificationSendInput = SendNotification;
export const FinanceDraftReference = z.object({ operationId: InvoiceId, recordId: InvoiceId, revision: z.number().int().min(1),
  state: z.literal("draft"), sourceVersion: z.string().min(1), receiptReference: z.string().min(1).max(191) }).strict();
export const FinanceNotificationDraft = FinanceDraftReference.extend({ preview: PreviewView }).strict();
export const ReconciliationProposal = z.object({ operationId: InvoiceId, recordId: InvoiceId, revision: z.number().int().min(1), state: z.literal("draft"),
  movementId: InvoiceId, movementRevision: z.number().int().min(1), movementState: MoneyMovementSchema.shape.state, currency: z.literal("CNY"), availableAmount: BillingMoney.nullable(),
  candidates: z.array(ReconciliationCandidate).max(50), unmatchedAmount: BillingMoney.nullable(), sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  sourceUpdatedAt: z.string().datetime(), receiptReference: z.string().min(1).max(191), persisted: z.literal(true), humanAction: z.literal("核对到账及费用依据后到原财务页面办理") }).strict();
export const FINANCE_SUPERVISION_TOOLS = [
  { task: "MM-T15", code: "multimodal.finance.explain", version: "1", risk: "R0", input: FinanceExplainInput, sideEffect: "none", manualPage: "settlements-enterprise" },
  { task: "MM-T16", code: "multimodal.reconciliation.propose", version: "1", risk: "R1", input: ReconciliationInput, sideEffect: "draft_only", manualPage: "settlement-form" },
  { task: "MM-T17", code: "multimodal.invoice.check", version: "1", risk: "R0", input: InvoiceCheckInput, sideEffect: "none", manualPage: "invoices-enterprise" },
  { task: "MM-T18", code: "multimodal.invoice.request.draft.save", version: "1", risk: "R1", input: InvoiceDraftInput, sideEffect: "draft_only", manualPage: "invoice-form" },
  { task: "MM-T19", code: "multimodal.refund.request.draft.save", version: "1", risk: "R1", input: RefundDraftInput, sideEffect: "draft_only", manualPage: "settlement-form" },
  { task: "MM-T20", code: "multimodal.enterprise.onboarding.check", version: "1", risk: "R0", input: OnboardingCheckInput, sideEffect: "none", manualPage: "detail" },
  { task: "MM-T21", code: "multimodal.supervision.analyze", version: "1", risk: "R0", input: SupervisionInput, sideEffect: "none", manualPage: "reporting-workspace" },
  { task: "MM-T22", code: "multimodal.content.draft.save", version: "1", risk: "R1", input: ContentDraftInput, sideEffect: "draft_only", manualPage: "portal" },
  { task: "MM-T23", code: "multimodal.notification.draft.save", version: "1", risk: "R1", input: NotificationDraftInput, sideEffect: "draft_only", manualPage: "notification-publishing" },
  { task: "MM-T30", code: "multimodal.notification.send", version: "1", risk: "R2", input: NotificationSendInput, sideEffect: "original_notification_delivery", manualPage: "notification-publishing" },
  { task: "MM-T37", code: "multimodal.invoice.request.submit", version: "1", risk: "R2", input: InvoiceSubmitInput, sideEffect: "original_application_submission", manualPage: "invoice-detail" },
  { task: "MM-T38", code: "multimodal.refund.request.submit", version: "1", risk: "R2", input: RefundSubmitInput, sideEffect: "original_application_submission", manualPage: "settlement-refund-applications" },
  { task: "MM-T39", code: "multimodal.supervision.request.submit", version: "1", risk: "R2", input: SupervisionRequestInput, sideEffect: "original_supervision_case", manualPage: "reporting-supervision-submission" },
  { task: "MM-T40", code: "multimodal.supervision.review.submit", version: "1", risk: "R2", input: SupervisionReviewInput, sideEffect: "original_supervision_case", manualPage: "reporting-supervision-submission" },
  { task: "MM-T41", code: "multimodal.operations.analyze", version: "1", risk: "R0", input: OperationsAnalyzeInput, sideEffect: "none", manualPage: "reporting-operations" },
  { task: "MM-T42", code: "multimodal.operations.case.draft.save", version: "1", risk: "R1", input: OperationsCaseDraftInput, sideEffect: "draft_only", manualPage: "reporting-operations-case" },
  { task: "MM-T43", code: "multimodal.operations.case.submit", version: "1", risk: "R2", input: OperationsCaseSubmitInput, sideEffect: "original_support_assignment", manualPage: "reporting-operations-case" }
] as const;
export type FinanceToolCode = typeof FINANCE_SUPERVISION_TOOLS[number]["code"];

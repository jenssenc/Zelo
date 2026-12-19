"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FINANCE_SUPERVISION_TOOLS = exports.ReconciliationProposal = exports.FinanceNotificationDraft = exports.FinanceDraftReference = exports.NotificationSendInput = exports.NotificationDraftInput = exports.ContentDraftInput = exports.FinanceSourceReference = exports.OperationsCaseSubmitInput = exports.OperationsCaseDraftInput = exports.SupervisionReviewInput = exports.SupervisionRequestInput = exports.RefundSubmitInput = exports.InvoiceSubmitInput = exports.OperationsAnalyzeInput = exports.SupervisionInput = exports.OnboardingCheckInput = exports.RefundDraftInput = exports.InvoiceDraftInput = exports.InvoiceCheckInput = exports.ReconciliationInput = exports.FinanceExplainInput = void 0;
/** MM-T15至23、T30及T37至43的闭合业务输入；身份、授权、原批准和执行事务不来自模型参数。 */
const zod_1 = require("zod");
const contracts_1 = require("../../src/billing/contracts");
const contracts_2 = require("../../src/settlements/contracts");
const customer_contracts_1 = require("../../src/settlements/customer-contracts");
const contracts_3 = require("../../src/invoices/contracts");
const customer_contracts_2 = require("../../src/invoices/customer-contracts");
const contracts_4 = require("../../src/reporting/contracts");
const contracts_5 = require("../../src/communications/publishing/contracts");
const contracts_6 = require("../../src/reporting/operations/contracts");
const submission_contracts_1 = require("../../src/invoices/submission-contracts");
const contracts_7 = require("../../src/settlements/refund-applications/contracts");
const contracts_8 = require("../../src/reporting/supervision-submissions/contracts");
const contracts_9 = require("../../src/reporting/operations-cases/contracts");
const scope = zod_1.z.object({ enterpriseId: contracts_3.InvoiceId }).strict();
const page = { offset: zod_1.z.number().int().min(0).max(1000000).default(0), limit: zod_1.z.number().int().min(1).max(50).default(20) };
exports.FinanceExplainInput = scope.extend({ target: zod_1.z.enum(["charge", "statement", "movement", "refund", "business", "report", "customer_business"]), recordId: contracts_3.InvoiceId.nullable(),
    customerId: contracts_3.InvoiceId.nullable(), business: contracts_2.BusinessReference.nullable(), ...page,
    section: zod_1.z.enum(["summary", "adjustments", "revenues", "allocations", "lines", "metrics", "metric_rows", "charges", "statements", "movements", "refunds",
        "issues", "quantities", "documents", "exceptions", "invoice_obligations"]).default("summary"), metric: contracts_4.MetricId.nullable().default(null) }).strict();
exports.ReconciliationInput = scope.extend(contracts_2.SaveReconciliationDraft.shape).strict();
exports.InvoiceCheckInput = scope.extend({ target: zod_1.z.enum(["quota", "red_quota", "request", "book", "customer_book", "customer_request"]), recordId: contracts_3.InvoiceId,
    customerId: contracts_3.InvoiceId.nullable(), ...page, section: zod_1.z.enum(["summary", "lines", "matches", "allocations", "events", "corrections", "observations", "differences", "transcriptions"]).default("summary"), matchId: contracts_3.InvoiceId.nullable().default(null) }).strict();
exports.InvoiceDraftInput = zod_1.z.discriminatedUnion("kind", [scope.extend({ kind: zod_1.z.literal("business"), command: contracts_3.SaveInvoiceRequest }).strict(),
    scope.extend({ kind: zod_1.z.literal("correction"), command: contracts_3.SaveInvoiceCorrectionRequest }).strict(), scope.extend({ kind: zod_1.z.literal("customer"), customerId: contracts_3.InvoiceId, command: customer_contracts_2.SubmitCustomerInvoice }).strict()]);
exports.RefundDraftInput = zod_1.z.discriminatedUnion("kind", [scope.extend({ kind: zod_1.z.literal("enterprise"), command: contracts_2.SaveRefund }).strict(),
    scope.extend({ kind: zod_1.z.literal("customer"), customerId: contracts_3.InvoiceId, command: customer_contracts_1.CreateCustomerRefundDraft }).strict()]);
exports.OnboardingCheckInput = scope.extend(page).strict();
exports.SupervisionInput = scope.extend({ query: contracts_4.ReportQuery, metric: contracts_4.MetricId, ...page }).strict();
exports.OperationsAnalyzeInput = contracts_6.OperationsAnalysisInput;
exports.InvoiceSubmitInput = submission_contracts_1.PrepareInvoiceDraftSubmission;
exports.RefundSubmitInput = contracts_7.PrepareRefundApplication;
exports.SupervisionRequestInput = contracts_8.PrepareSupervisionRequest;
exports.SupervisionReviewInput = contracts_8.PrepareSupervisionReview;
exports.OperationsCaseDraftInput = contracts_9.SaveOperationsCaseDraft;
exports.OperationsCaseSubmitInput = contracts_9.PrepareOperationsCaseSubmission;
exports.FinanceSourceReference = contracts_5.NotificationSource;
const contentDraft = zod_1.z.object({ operationId: contracts_3.InvoiceId, source: exports.FinanceSourceReference.extend({ kind: zod_1.z.literal("content") }),
    mode: zod_1.z.enum(["new", "revise"]), title: zod_1.z.string().trim().min(1).max(160), summary: zod_1.z.string().trim().min(1).max(1000),
    text: zod_1.z.string().trim().min(1).max(5000), evidence: contracts_1.BillingEvidence }).strict();
/** 分类、受众、来源许可与有效期只取获权原内容版本；工具仅编辑文案，不用模型补齐发布依据。 */
exports.ContentDraftInput = zod_1.z.discriminatedUnion("category", [contentDraft.extend({ category: zod_1.z.literal("news") }),
    contentDraft.extend({ category: zod_1.z.literal("notice") }), zod_1.z.object({ category: zod_1.z.literal("support_reply"), operationId: contracts_3.InvoiceId,
        enterpriseId: contracts_3.InvoiceId.nullable(), source: exports.FinanceSourceReference.extend({ kind: zod_1.z.literal("support") }),
        text: zod_1.z.string().trim().min(1).max(2000), evidence: contracts_1.BillingEvidence, visibility: zod_1.z.enum(["shared", "internal"]) }).strict()]);
/** 原业务通知不允许模型以手写公告替换业务来源；公共来源沿原合同允许 enterpriseId=null。 */
exports.NotificationDraftInput = contracts_5.SaveNotificationDraft.omit({ content: true }).extend({ source: contracts_5.NotificationSource }).strict();
exports.NotificationSendInput = contracts_5.SendNotification;
exports.FinanceDraftReference = zod_1.z.object({ operationId: contracts_3.InvoiceId, recordId: contracts_3.InvoiceId, revision: zod_1.z.number().int().min(1),
    state: zod_1.z.literal("draft"), sourceVersion: zod_1.z.string().min(1), receiptReference: zod_1.z.string().min(1).max(191) }).strict();
exports.FinanceNotificationDraft = exports.FinanceDraftReference.extend({ preview: contracts_5.PreviewView }).strict();
exports.ReconciliationProposal = zod_1.z.object({ operationId: contracts_3.InvoiceId, recordId: contracts_3.InvoiceId, revision: zod_1.z.number().int().min(1), state: zod_1.z.literal("draft"),
    movementId: contracts_3.InvoiceId, movementRevision: zod_1.z.number().int().min(1), movementState: contracts_2.MoneyMovementSchema.shape.state, currency: zod_1.z.literal("CNY"), availableAmount: contracts_1.BillingMoney.nullable(),
    candidates: zod_1.z.array(contracts_2.ReconciliationCandidate).max(50), unmatchedAmount: contracts_1.BillingMoney.nullable(), sourceFingerprint: zod_1.z.string().regex(/^[0-9a-f]{64}$/),
    sourceUpdatedAt: zod_1.z.string().datetime(), receiptReference: zod_1.z.string().min(1).max(191), persisted: zod_1.z.literal(true), humanAction: zod_1.z.literal("核对到账及费用依据后到原财务页面办理") }).strict();
exports.FINANCE_SUPERVISION_TOOLS = [
    { task: "MM-T15", code: "multimodal.finance.explain", version: "1", risk: "R0", input: exports.FinanceExplainInput, sideEffect: "none", manualPage: "settlements-enterprise" },
    { task: "MM-T16", code: "multimodal.reconciliation.propose", version: "1", risk: "R1", input: exports.ReconciliationInput, sideEffect: "draft_only", manualPage: "settlement-form" },
    { task: "MM-T17", code: "multimodal.invoice.check", version: "1", risk: "R0", input: exports.InvoiceCheckInput, sideEffect: "none", manualPage: "invoices-enterprise" },
    { task: "MM-T18", code: "multimodal.invoice.request.draft.save", version: "1", risk: "R1", input: exports.InvoiceDraftInput, sideEffect: "draft_only", manualPage: "invoice-form" },
    { task: "MM-T19", code: "multimodal.refund.request.draft.save", version: "1", risk: "R1", input: exports.RefundDraftInput, sideEffect: "draft_only", manualPage: "settlement-form" },
    { task: "MM-T20", code: "multimodal.enterprise.onboarding.check", version: "1", risk: "R0", input: exports.OnboardingCheckInput, sideEffect: "none", manualPage: "detail" },
    { task: "MM-T21", code: "multimodal.supervision.analyze", version: "1", risk: "R0", input: exports.SupervisionInput, sideEffect: "none", manualPage: "reporting-workspace" },
    { task: "MM-T22", code: "multimodal.content.draft.save", version: "1", risk: "R1", input: exports.ContentDraftInput, sideEffect: "draft_only", manualPage: "portal" },
    { task: "MM-T23", code: "multimodal.notification.draft.save", version: "1", risk: "R1", input: exports.NotificationDraftInput, sideEffect: "draft_only", manualPage: "notification-publishing" },
    { task: "MM-T30", code: "multimodal.notification.send", version: "1", risk: "R2", input: exports.NotificationSendInput, sideEffect: "original_notification_delivery", manualPage: "notification-publishing" },
    { task: "MM-T37", code: "multimodal.invoice.request.submit", version: "1", risk: "R2", input: exports.InvoiceSubmitInput, sideEffect: "original_application_submission", manualPage: "invoice-detail" },
    { task: "MM-T38", code: "multimodal.refund.request.submit", version: "1", risk: "R2", input: exports.RefundSubmitInput, sideEffect: "original_application_submission", manualPage: "settlement-refund-applications" },
    { task: "MM-T39", code: "multimodal.supervision.request.submit", version: "1", risk: "R2", input: exports.SupervisionRequestInput, sideEffect: "original_supervision_case", manualPage: "reporting-supervision-submission" },
    { task: "MM-T40", code: "multimodal.supervision.review.submit", version: "1", risk: "R2", input: exports.SupervisionReviewInput, sideEffect: "original_supervision_case", manualPage: "reporting-supervision-submission" },
    { task: "MM-T41", code: "multimodal.operations.analyze", version: "1", risk: "R0", input: exports.OperationsAnalyzeInput, sideEffect: "none", manualPage: "reporting-operations" },
    { task: "MM-T42", code: "multimodal.operations.case.draft.save", version: "1", risk: "R1", input: exports.OperationsCaseDraftInput, sideEffect: "draft_only", manualPage: "reporting-operations-case" },
    { task: "MM-T43", code: "multimodal.operations.case.submit", version: "1", risk: "R2", input: exports.OperationsCaseSubmitInput, sideEffect: "original_support_assignment", manualPage: "reporting-operations-case" }
];

/** 客户助手只引用原 Task、Proposal 与业务对象；这些定位和预览摘要均不是授权。 */
import { z } from "zod";
import { AI_TASK_STATUSES_DRAFT } from "@rental-os/platform-contracts/ai-task";
import { DemandCargo, DemandPayload, RequestedService, SaveDemand, ServiceDemandPayload, TransportDemandPayload } from "../../src/orders/contracts";
import { BusinessReference } from "../../src/settlements/contracts";

export const AssistantId = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
export const AssistantHash = z.string().regex(/^[a-f0-9]{64}$/);
const Id = z.string().uuid(), Revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1);
const customer = { enterpriseId: Id, customerId: Id };
export const CustomerSourceReference = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("demand"), id: Id }).strict(),
  z.object({ kind: z.literal("quote"), id: Id }).strict(),
  z.object({ kind: z.literal("order"), id: Id }).strict(),
  z.object({ kind: z.literal("tracking"), orderId: Id }).strict(),
  z.object({ kind: z.literal("delivery"), id: Id }).strict(),
  z.object({ kind: z.literal("change_request"), id: Id }).strict(),
  z.object({ kind: z.literal("incident"), id: Id }).strict(),
  z.object({ kind: z.literal("finance"), ...customer, business: BusinessReference }).strict(),
  z.object({ kind: z.literal("payment"), ...customer, id: Id }).strict(),
  z.object({ kind: z.literal("invoice_request"), ...customer, id: Id }).strict(),
  z.object({ kind: z.literal("refund_draft"), ...customer, id: Id }).strict(),
  z.object({ kind: z.literal("refund_application"), ...customer, id: Id }).strict(),
  z.object({ kind: z.literal("support"), id: Id }).strict()
]);
export type CustomerSourceReference = z.infer<typeof CustomerSourceReference>;
export const CustomerDestination = z.object({ routeId: z.enum(["transport-demand", "transport-quote", "transport-order", "transport-tracking",
  "transport-exception", "transport-delivery-confirm", "transport-change-submit", "finance-business", "finance-invoice-request",
  "finance-payment-order", "finance-refund-application", "finance-refund-applications", "customer-communications-support-detail"]), params: z.record(z.string().max(191)) }).strict();
export const CustomerReviewField = z.object({ name: z.string().min(1).max(300), label: z.string().min(1).max(300), value: z.string().max(16000).nullable() }).strict();
export const CustomerReviewCard = z.object({ source: CustomerSourceReference, title: z.string().min(1).max(300),
  state: z.string().min(1).max(80), revision: Revision.nullable(), sourceHash: AssistantHash,
  fields: z.array(CustomerReviewField).max(6000), destination: CustomerDestination,
  // 仅交付本人核对编辑；模型成果须另走发布门禁，不能直接透传此处联系人等字段。
  demand: z.object({ id: Id, expectedRevision: Revision, payload: DemandPayload, evidence: SaveDemand.shape.evidence }).strict().optional(),
  meaning: z.string().min(1).max(600) }).strict();
export type CustomerReviewCard = z.infer<typeof CustomerReviewCard>;
const cargoEdit = DemandCargo.partial().required({ lineId: true }).strict();
const serviceEdit = RequestedService.partial().required({ lineId: true }).strict();
export const CustomerDemandEdit = z.object({ operationId: Id, id: Id, expectedRevision: Revision, reviewedSourceHash: AssistantHash,
  evidence: SaveDemand.shape.evidence, addressSelections: SaveDemand.shape.addressSelections,
  patch: z.discriminatedUnion("kind", [
    TransportDemandPayload.omit({ cargo: true, kind: true }).partial().extend({ kind: z.literal("transport"), cargo: z.array(cargoEdit).min(1).max(100).optional() }).strict(),
    ServiceDemandPayload.omit({ services: true, kind: true }).partial().extend({ kind: z.literal("service"), services: z.array(serviceEdit).min(1).max(100).optional() }).strict()
  ]) }).strict();
export type CustomerDemandEdit = z.infer<typeof CustomerDemandEdit>;
export const CustomerTaskLocator = z.object({ creationKey: AssistantId.max(128), sceneCode: AssistantId.max(128), inputRef: AssistantId }).strict();
export type CustomerTaskLocator = z.infer<typeof CustomerTaskLocator>;
export const CustomerTaskQuery = z.object({ sceneCode: AssistantId.max(128), limit: z.number().int().min(1).max(20).default(20),
  cursor: z.string().max(512).optional(), status: z.enum(AI_TASK_STATUSES_DRAFT).optional() }).strict();
export const CustomerProposalReference = z.object({ taskId: AssistantId, proposalId: AssistantId, proposalRevision: Revision }).strict();
export type CustomerProposalReference = z.infer<typeof CustomerProposalReference>;
export const CustomerDecision = CustomerProposalReference.extend({ reviewedPayloadHash: AssistantHash, reviewedSourceHash: AssistantHash,
  decision: z.enum(["approved", "rejected"]) }).strict();
export type CustomerDecision = z.infer<typeof CustomerDecision>;
export const CustomerConfirmationKind = z.enum(["demand_submit", "quote_accept", "delivery_confirm", "incident_report", "change_submit", "invoice_submit", "refund_submit"]);
export type CustomerConfirmationKind = z.infer<typeof CustomerConfirmationKind>;
export const CustomerBusinessObservation = z.object({ operationId: Id, status: z.enum(["recorded", "unknown"]),
  receiptReference: z.string().min(1).max(191).nullable(), state: z.string().min(1).max(80).nullable(),
  meaning: z.string().min(1).max(600), financialExecution: z.literal(false) }).strict().superRefine((value, ctx) => {
  if (value.status === "recorded" && (!value.state || value.receiptReference !== `multimodal:operation:${value.operationId}`)
    || value.status === "unknown" && (value.state !== null || value.receiptReference !== null)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "原业务收据不符" });
});
export type CustomerBusinessObservation = z.infer<typeof CustomerBusinessObservation>;
export const CustomerDecisionReceipt = CustomerProposalReference.extend({ status: z.enum(["recorded", "unknown"]),
  approvalId: AssistantId.nullable(), decision: z.enum(["approved", "rejected"]).nullable(), payloadHash: AssistantHash,
  business: CustomerBusinessObservation, businessExecution: z.literal(false) }).strict().superRefine((value, ctx) => {
  if (value.status === "recorded" && (!value.approvalId || !value.decision) || value.status === "unknown" && (value.approvalId !== null || value.decision !== null))
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "原批准观察不符" });
});
export type CustomerDecisionReceipt = z.infer<typeof CustomerDecisionReceipt>;
export const CustomerConfirmationReview = CustomerProposalReference.extend({ payloadHash: AssistantHash, reviewHash: AssistantHash,
  proposalStatus: z.enum(["pending_confirmation", "confirmed", "superseded", "cancelled", "expired"]), expiresAt: z.string().datetime({ offset: true }),
  kind: CustomerConfirmationKind, operationId: Id, card: CustomerReviewCard, canDecide: z.boolean() }).strict();
export type CustomerConfirmationReview = z.infer<typeof CustomerConfirmationReview>;
export const CustomerReleasedResult = z.object({ taskId: AssistantId, resultId: AssistantId, text: z.string().min(1).max(16000),
  sources: z.array(CustomerSourceReference).min(1).max(20), business: z.array(CustomerBusinessObservation).max(20),
  modelTextIsBusinessReceipt: z.literal(false) }).strict();
export type CustomerReleasedResult = z.infer<typeof CustomerReleasedResult>;

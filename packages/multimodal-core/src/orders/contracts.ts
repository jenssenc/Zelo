/** 需求份额、报价与合同的闭合合同；计价和权益沿原MM16/MM19，独立服务不伪造运输主单。 */
import { z } from "zod";
import { BillingCalculationLine, BillingCalculationSchema, BillingMoney, BillingTotals } from "../billing/contracts";
import { ContractLinePricing } from "../billing/contract-line-pricing";
import { BenefitReservationSchema } from "../benefits/contracts";
import { EnterpriseSchema } from "../enterprise-contracts";
import { AccountSchema, PartySchema } from "../directory-contracts";
import { TransportEvidence, TransportMode, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { ContractProjectSnapshot, ProjectCoordinationResponse, ProjectResultReference, ProjectShareReference } from "./project-contracts";
import { DemandAddress } from "./address-contracts";
export { DemandAddress } from "./address-contracts";
import { DemandAddressSelections, DemandAddressSnapshots } from "./address-selection";
import { OrderContractAdjustment, OrderReturnedDeliveryTermination, ProjectReleasedContractReference } from "./contract-adjustment-contracts";
import { ReleasedTrunkConditionReference, TrunkFailureRelease } from "./trunk-failure-contracts";
import { TrunkFormationCondition, TrunkFormationRecord } from "./trunk-formation-contracts";
import { ContractMeasurementTolerance } from "./measurement-tolerance-contracts";
export { ContractMeasurementTolerance, ContractMeasurementToleranceSource } from "./measurement-tolerance-contracts";

const Id = z.string().uuid(), PlatformId = z.string().min(1).max(191), At = z.string().datetime();
const title = z.string().trim().min(1).max(160);
const stamp = { id: Id, tenantId: PlatformId, revision: TransportRevision, createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At };
export const CargoQuantityUnit = z.enum(["tonne", "kg", "m3", "piece", "container", "vehicle"]);
export const DemandCargo = z.object({ lineId: Id, title, category: title, unit: CargoQuantityUnit, quantity: TransportQuantity,
  weightTonnes: TransportQuantity.nullable(), volumeM3: TransportQuantity.nullable(), cargoSaleValue: BillingMoney.nullable(), declaredValue: BillingMoney.nullable(),
  dangerousGoods: z.enum(["no", "yes", "unknown"]), coldChain: z.enum(["no", "yes", "unknown"]), oversize: z.enum(["no", "yes", "unknown"]),
  specialRequirements: z.string().trim().max(2000), evidence: TransportEvidence }).strict();
export type DemandCargo = z.infer<typeof DemandCargo>;
export const RequestedService = z.object({ lineId: Id, category: z.enum(["insurance_service", "customs", "storage", "handling", "other"]),
  title, unit: z.string().trim().min(1).max(40), quantity: TransportQuantity, description: TransportEvidence, completionCondition: TransportEvidence }).strict();
export const TransportDemandPayload = z.object({ kind: z.literal("transport"), cargo: z.array(DemandCargo).min(1).max(100), origin: DemandAddress, destination: DemandAddress,
  readyFrom: At, readyUntil: At, requestedArrivalAt: At, serviceRoute: TransportReference.nullable(), preferredModes: z.array(TransportMode).max(4),
  servicePreferences: z.array(z.string().trim().min(1).max(160)).max(30) }).strict();
export const ServiceDemandPayload = z.object({ kind: z.literal("service"), services: z.array(RequestedService).min(1).max(100),
  contact: DemandAddress, serviceFrom: At, serviceUntil: At, documents: z.array(TransportEvidence).max(100) }).strict();
export const DemandPayload = z.discriminatedUnion("kind", [TransportDemandPayload, ServiceDemandPayload]);
export type DemandPayload = z.infer<typeof DemandPayload>;
export const DemandDraftInput = z.discriminatedUnion("kind", [TransportDemandPayload.extend({ origin: DemandAddress.optional(), destination: DemandAddress.optional() }).strict(),
  ServiceDemandPayload.extend({ contact: DemandAddress.optional() }).strict()]);
const DemandOrderSource = z.object({ id: Id, revision: TransportRevision }).strict();
export const DemandServiceContentReference = z.object({ id: Id, revision: TransportRevision }).strict();
export const DemandServiceContentSource = DemandServiceContentReference.extend({
  enterpriseId: Id, title, kind: z.enum(["transport", "service"])
}).strict();
export type DemandServiceContentReference = z.infer<typeof DemandServiceContentReference>;
export type DemandServiceContentSource = z.infer<typeof DemandServiceContentSource>;
export const DemandSchema = z.object({ ...stamp, requesterUserId: PlatformId, state: z.enum(["draft", "submitted", "assigned", "partially_accepted", "accepted", "withdrawn"]),
  payload: DemandPayload, addressSnapshots: DemandAddressSnapshots.optional(), sourceDemandId: Id.nullable(), recurringTemplateId: Id.nullable(), recurringBatch: z.number().int().min(1).nullable(),
  sourceOrder: DemandOrderSource.optional(), recurringTargetEnterpriseId: Id.optional(),
  targetEnterpriseId: Id.optional(), serviceContent: DemandServiceContentSource.optional(),
  evidence: TransportEvidence, submittedAt: At.nullable() }).strict();
export type Demand = z.infer<typeof DemandSchema>;
export const DemandAllocation = z.object({ lineId: Id, unit: z.string().trim().min(1).max(40), quantity: TransportQuantity }).strict();
export type DemandAllocation = z.infer<typeof DemandAllocation>;
export const DemandShareSchema = z.object({ ...stamp, demandId: Id, parentShareId: Id.nullable(), allocations: z.array(DemandAllocation).min(1).max(100),
  projectScope: ProjectShareReference.optional(), releasedContract: ProjectReleasedContractReference.optional(), releasedTrunkCondition: ReleasedTrunkConditionReference.optional(),
  state: z.enum(["open", "split", "accepted", "withdrawn"]), acceptedQuoteId: Id.nullable(), orderId: Id.nullable(),
  confirmedBy: PlatformId, confirmationEvidence: TransportEvidence }).strict();
export type DemandShare = z.infer<typeof DemandShareSchema>;
// 分派视图只带本段服务名称和约定时间，不把其他合同、授权及价格混入原份额。
export const PoolShareSchema = DemandShareSchema.extend({
  invitedEnterpriseIds: z.array(Id).optional(),
  serviceWindow: ContractProjectSnapshot.shape.service.pick({ title: true, fromAt: true, untilAt: true })
    .extend({ mode: ContractProjectSnapshot.shape.mode }).strict().optional()
});
export const InquiryTargetSchema = z.object({ ...stamp, demandId: Id, shareId: Id, enterpriseId: Id, state: z.enum(["invited", "withdrawn"]),
  customerPartyId: Id.nullable(), inquiryEvidence: TransportEvidence }).strict();
export type InquiryTarget = z.infer<typeof InquiryTargetSchema>;
export const SaveDemand = z.object({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0), sourceDemandId: Id.optional(), payload: DemandDraftInput,
  targetEnterpriseId: Id.nullable().optional(), serviceContent: DemandServiceContentReference.nullable().optional(),
  addressSelections: DemandAddressSelections.optional(), evidence: TransportEvidence }).strict();
const RepeatOrderPayload = z.object({ kind: z.literal("repeat_order"), orderId: Id, expectedOrderRevision: TransportRevision,
  window: z.discriminatedUnion("kind", [TransportDemandPayload.pick({ kind: true, readyFrom: true, readyUntil: true, requestedArrivalAt: true }).strict(),
    ServiceDemandPayload.pick({ kind: true, serviceFrom: true, serviceUntil: true }).strict()]) }).strict();
export const SaveRepeatedOrderDemand = SaveDemand.pick({ operationId: true, evidence: true }).extend({ expectedRevision: z.literal(0), payload: RepeatOrderPayload }).strict();
// 只有普通客户保存入口接受复制命令；普通草稿和 Agent 的 SaveDemand 输入保持原样。
export const SaveCustomerDemand = SaveDemand.extend({ payload: z.discriminatedUnion("kind", [...DemandDraftInput.options, RepeatOrderPayload]) }).strict();
export const SubmitDemand = z.object({ operationId: Id, expectedRevision: TransportRevision, targetEnterpriseId: Id.nullable(), evidence: TransportEvidence }).strict();
export const SplitDemandShare = z.object({ operationId: Id, expectedRevision: TransportRevision,
  shares: z.array(z.object({ allocations: z.array(DemandAllocation).min(1).max(100) }).strict()).min(2).max(100), evidence: TransportEvidence }).strict();
export const AssignInquiry = z.object({ operationId: Id, expectedRevision: TransportRevision, enterpriseIds: z.array(Id).min(1).max(20), evidence: TransportEvidence }).strict();
export const ReceiveInquiry = z.object({ operationId: Id, expectedRevision: TransportRevision, customerId: Id, evidence: TransportEvidence }).strict();

export const PaymentMilestone = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/), title,
  gate: z.enum(["contract", "dispatch", "due"]), amount: BillingMoney, dueAt: At.nullable(), terms: TransportEvidence,
  preDeliveryRequired: z.boolean().optional() }).strict();
export const DeliveryPaymentCheck = z.enum(["cleared", "pending_payment", "needs_reconciliation"]);
export type DeliveryPaymentCheck = z.infer<typeof DeliveryPaymentCheck>;
export const ContractDeliveryMethod = z.enum(["station_delivery", "customer_pickup", "door_delivery"]);
export const CONTRACT_DELIVERY_LABELS = { station_delivery: "站点交付", customer_pickup: "客户自提", door_delivery: "门到门送达" } as const;
/** 成交时明确货主可查哪项原用箱约定，不生成费用或替代实际归还。 */
export const ContractContainerReturnTerm = z.object({ reference: title, version: title,
  responsibility: z.enum(["return", "expense", "return_and_expense"]), evidence: TransportEvidence }).strict();
export type ContractContainerReturnTerm = z.infer<typeof ContractContainerReturnTerm>;
export const ContractTerms = z.object({ paymentMode: z.enum(["prepaid", "deposit_balance", "monthly"]), paymentMilestones: z.array(PaymentMilestone).min(1).max(20),
  deliveryMethod: ContractDeliveryMethod.optional(),
  invoiceAgreement: TransportEvidence, lossAndCompensation: TransportEvidence, insuranceArrangement: TransportEvidence,
  customerSignatureRequired: z.boolean(), enterpriseSignatureRequired: z.boolean(), completionCondition: TransportEvidence,
  trunkFormation: TrunkFormationCondition.optional(), measurementTolerances: z.array(ContractMeasurementTolerance).max(100).optional(),
  containerReturnTerms: z.array(ContractContainerReturnTerm).min(1).max(20).optional() }).strict();
export type ContractTerms = z.infer<typeof ContractTerms>;
export const QuotedLine = z.object({ lineId: z.string().trim().min(1).max(80), title,
  demandLineIds: z.array(Id).min(1).max(100), routeReferences: z.array(TransportReference).max(30), billingInput: BillingCalculationLine,
  contractPricing: ContractLinePricing.optional() }).strict();
export const QuoteSchema = z.object({ ...stamp, enterpriseId: Id, demandId: Id, shareId: Id, inquiryId: Id, baseQuoteId: Id.nullable(), version: TransportRevision,
  addressSnapshots: DemandAddressSnapshots.optional(),
  projectScope: ContractProjectSnapshot.optional(),
  customerId: Id, customerUserId: PlatformId, state: z.enum(["draft", "under_review", "approved", "accepted", "rejected", "expired", "superseded"]),
  validUntil: At, planSummary: TransportEvidence, promisedArrivalAt: At.nullable(), terms: ContractTerms,
  lines: z.array(QuotedLine).min(1).max(100), calculation: BillingCalculationSchema.nullable(), benefitReservation: BenefitReservationSchema.nullable(),
  seller: EnterpriseSchema, customer: PartySchema.pick({ id: true, tenantId: true, enterpriseId: true, revision: true, kind: true, entityKind: true,
    legalName: true, registrationCode: true, contactName: true, contactPhone: true, address: true, state: true }),
  collectionAccount: AccountSchema, reviewedBy: PlatformId.nullable(), reviewedAt: At.nullable(), reviewEvidence: TransportEvidence.nullable(), releasedAt: At.nullable(),
  acceptedBy: PlatformId.nullable(), acceptedAt: At.nullable(), acceptanceEvidence: TransportEvidence.nullable() }).strict();
export type Quote = z.infer<typeof QuoteSchema>;
export const SaveQuote = z.object({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0), inquiryId: Id, customerId: Id, customerUserId: PlatformId,
  baseQuoteId: Id.nullable(), validUntil: At, planSummary: TransportEvidence, promisedArrivalAt: At.nullable(), terms: ContractTerms,
  lines: z.array(QuotedLine).min(1).max(100), collectionAccountId: Id }).strict();
export const SubmitQuote = z.object({ operationId: Id, expectedRevision: TransportRevision, couponIds: z.array(Id).max(20), evidence: TransportEvidence }).strict();
export const ReviewQuote = z.object({ operationId: Id, expectedRevision: TransportRevision, decision: z.enum(["approve", "reject"]), evidence: TransportEvidence }).strict();
export const AcceptQuote = z.object({ operationId: Id, expectedRevision: TransportRevision, expectedShareRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const ContractSignature = z.object({ party: z.enum(["customer", "enterprise"]), signedBy: z.string().trim().min(1).max(160),
  signedAt: At, method: z.enum(["paper", "external_electronic"]), evidence: TransportEvidence, registeredBy: PlatformId, registeredAt: At }).strict();
export const ContractGateProjection = z.object({ contract: z.enum(["pending_acceptance", "pending_signature", "pending_payment", "pending_trunk_formation", "needs_reconciliation", "effective", "cancelled"]),
  dispatch: z.enum(["contract_unavailable", "pending_payment", "needs_reconciliation", "ready_for_transport_checks", "not_applicable"]),
  reasons: z.array(z.string()), evaluatedAt: At }).strict();
export type ContractGateProjection = z.infer<typeof ContractGateProjection>;
export const OrderSchema = z.object({ ...stamp, enterpriseId: Id, customerId: Id, customerUserId: PlatformId, kind: z.enum(["transport", "service"]),
  addressSnapshots: DemandAddressSnapshots.optional(),
  projectScope: ContractProjectSnapshot.optional(),
  internalNumber: z.string().trim().min(1).max(80), demandId: Id, shareId: Id, quoteId: Id.nullable(), quoteVersion: TransportRevision.nullable(),
  state: z.enum(["received", "customer_confirmed", "cancelled"]), currency: z.literal("CNY"),
  payload: DemandPayload, allocations: z.array(DemandAllocation).min(1).max(100), acceptedQuote: QuoteSchema.nullable(),
  benefitReservation: BenefitReservationSchema.nullable(), signatures: z.array(ContractSignature).max(2),
  acceptedAt: At.nullable(), acceptedBy: PlatformId.nullable(), acceptanceEvidence: TransportEvidence.nullable(),
  externalSignatureConnection: z.literal("not_connected"), gateProjection: ContractGateProjection.nullable(),
  contractAdjustments: z.array(OrderContractAdjustment).max(200).optional(), returnedDeliveryTerminations: z.array(OrderReturnedDeliveryTermination).max(200).optional(),
  trunkFormation: TrunkFormationRecord.optional(), trunkFailureRelease: TrunkFailureRelease.optional() }).strict();
export type Order = z.infer<typeof OrderSchema>;
export const RegisterSignature = z.object({ operationId: Id, expectedRevision: TransportRevision,
  party: z.enum(["customer", "enterprise"]), signedBy: title, signedAt: At, method: z.enum(["paper", "external_electronic"]), evidence: TransportEvidence }).strict();
export const ServiceDelivery = z.object({ ...stamp, orderId: Id, enterpriseId: Id, customerId: Id, state: z.enum(["submitted", "accepted", "disputed"]),
  lines: z.array(DemandAllocation).min(1).max(100), performedAt: At, providedBy: title, externalReference: z.string().trim().min(1).max(160).nullable(),
  evidence: TransportEvidence, customerEvidence: TransportEvidence.nullable(), confirmedBy: PlatformId.nullable(), confirmedAt: At.nullable() }).strict();
export type ServiceDelivery = z.infer<typeof ServiceDelivery>;
export const RecurringDemandSchema = z.object({ ...stamp, requesterUserId: PlatformId, state: z.enum(["draft", "active", "paused", "ended"]),
  title, payload: DemandPayload, targetEnterpriseId: Id.nullable(), batchCount: z.number().int().min(1).max(1000),
  cycle: z.enum(["daily", "weekly", "monthly"]), timezone: z.literal("Asia/Shanghai"), evidence: TransportEvidence }).strict();
export type RecurringDemand = z.infer<typeof RecurringDemandSchema>;
export const SaveRecurringDemand = RecurringDemandSchema.pick({ title: true, payload: true, targetEnterpriseId: true, batchCount: true, cycle: true, evidence: true })
  .extend({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1) }).strict();
export const DecideRecurringDemand = z.object({ operationId: Id, expectedRevision: TransportRevision,
  state: z.enum(["active", "paused", "ended"]), evidence: TransportEvidence }).strict();
export const GenerateRecurringDemands = z.object({ operationId: Id, expectedRevision: TransportRevision,
  batches: z.array(z.object({ number: z.number().int().min(1).max(1000), payload: DemandPayload }).strict()).min(1).max(100), evidence: TransportEvidence }).strict();
export const SubmitServiceDelivery = z.object({ operationId: Id, expectedRevision: TransportRevision, lines: z.array(DemandAllocation).min(1).max(100),
  performedAt: At, providedBy: title, externalReference: z.string().trim().min(1).max(160).nullable(), evidence: TransportEvidence }).strict();
export const ConfirmServiceDelivery = z.object({ operationId: Id, expectedRevision: TransportRevision, decision: z.enum(["accept", "dispute"]), evidence: TransportEvidence }).strict();
export const WithdrawDemand = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const OrderRecordKind = z.enum(["demand", "share", "inquiry", "quote", "order", "delivery", "template"]);
export const OrderDocumentSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("demand"), value: DemandSchema }).strict(), z.object({ kind: z.literal("share"), value: DemandShareSchema }).strict(),
  z.object({ kind: z.literal("inquiry"), value: InquiryTargetSchema }).strict(), z.object({ kind: z.literal("quote"), value: QuoteSchema }).strict(),
  z.object({ kind: z.literal("order"), value: OrderSchema }).strict(), z.object({ kind: z.literal("delivery"), value: ServiceDelivery }).strict(),
  z.object({ kind: z.literal("template"), value: RecurringDemandSchema }).strict()
]);
export type OrderDocument = z.infer<typeof OrderDocumentSchema>;
export type OrderRecordKind = OrderDocument["kind"];
export interface OrderRecordMap { demand: Demand; share: DemandShare; inquiry: InquiryTarget; quote: Quote; order: Order; delivery: ServiceDelivery; template: RecurringDemand }
export type OrderRecordOf<Kind extends OrderRecordKind> = OrderRecordMap[Kind];
export const OrdersQuery = z.object({ kind: OrderRecordKind, enterpriseId: Id.optional(), demandId: Id.optional(), shareId: Id.optional(), orderId: Id.optional(),
  recurringTemplateId: Id.optional(),
  state: z.string().regex(/^[a-z_]+$/).max(32).optional(), offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type OrdersQuery = z.infer<typeof OrdersQuery>;
// 仅供受邀企业当前页使用。按三项原号绑定，不能作为报价依据或持久化订单正文。
export const InquirySummary = InquiryTargetSchema.pick({ enterpriseId: true, demandId: true, shareId: true }).extend({
  inquiryId: Id, kind: z.enum(["transport", "service"]), shareState: DemandShareSchema.shape.state,
  lines: z.array(DemandAllocation.extend({ title }).strict()).min(1).max(100),
  serviceWindow: PoolShareSchema.shape.serviceWindow.unwrap().extend({ modes: z.array(TransportMode).max(100) }).strict().optional(),
  serviceTime: ServiceDemandPayload.pick({ serviceFrom: true, serviceUntil: true }).strict().optional()
}).strict();
export const OrdersPage = z.object({ rows: z.array(OrderDocumentSchema), total: z.number().int().min(0),
  inquirySummaries: z.array(InquirySummary).max(100).optional() }).strict();
export const OrderResultReference = z.object({ kind: OrderRecordKind, id: Id, revision: TransportRevision, state: z.string().min(1).max(32) }).strict();
export const OrdersReceiptSchema = z.object({ operationId: Id, tenantId: PlatformId, enterpriseId: Id.nullable(), requesterUserId: PlatformId,
  action: z.enum(["save_demand", "submit_demand", "withdraw_demand", "split_share", "assign_inquiry", "receive_inquiry", "save_quote", "submit_quote", "review_quote", "accept_quote",
    "register_signature", "submit_delivery", "confirm_delivery", "save_template", "decide_template", "generate_demands", "configure_project", "authorize_project_coordinator", "respond_project_coordinator", "confirm_trunk_formation", "release_trunk_failure"]), records: z.array(OrderResultReference).min(1).max(201),
  projects: z.array(ProjectResultReference).max(200).optional(), coordinationResponse: ProjectCoordinationResponse.optional() }).strict();
export type OrdersReceipt = z.infer<typeof OrdersReceiptSchema>;
export const OrdersReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: OrdersReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()]);
/** 仅供办理原询价时选择，禁止把财务目录或完整账号投影到候选。 */
export const QuoteCollectionChoices = z.object({
  enterpriseId: Id, inquiryId: Id, accounts: z.array(z.object({
    id: Id, bankName: AccountSchema.shape.bankName, lastFour: z.string().length(4)
  }).strict())
}).strict();
// 询价只给当前受邀企业的范围，不附带其他参与方、报价或完整项目。
export const InquiryRange = ProjectShareReference.extend({
  mode: ContractProjectSnapshot.shape.mode, projectNumber: title, from: title, to: title,
  fromAt: At, untilAt: At, modes: z.array(TransportMode).max(100)
}).strict();
export const InquiryView = z.object({ inquiry: InquiryTargetSchema, share: DemandShareSchema, requesterUserId: PlatformId, payload: DemandPayload,
  range: InquiryRange.optional(), receivedOrder: OrderSchema.pick({ id: true, internalNumber: true, state: true, revision: true }).strict().optional()
}).strict();
export const RepeatDemandDraft = z.object({ sourceDemandId: Id, evidence: TransportEvidence, payloadDraft: z.discriminatedUnion("kind", [
  TransportDemandPayload.extend({ readyFrom: At.nullable(), readyUntil: At.nullable(), requestedArrivalAt: At.nullable() }),
  ServiceDemandPayload.extend({ serviceFrom: At.nullable(), serviceUntil: At.nullable() })
]) }).strict();
export const OrderPriceSnapshot = z.object({ calculation: BillingCalculationSchema, benefits: BenefitReservationSchema.nullable(), acceptedTotals: BillingTotals }).strict();
export const ORDER_PERMISSIONS = ["orders:read", "orders:manage", "orders:review", "orders:self", "inquiries:assign"] as const;
export type OrderPermission = typeof ORDER_PERMISSIONS[number];

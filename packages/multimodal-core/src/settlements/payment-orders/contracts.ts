/** 付款编排不产生债权或收入。总单、商户子单、到账、受益分配与回退保留各自事实及原操作。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";

const Id = z.string().uuid(), Ref = z.string().trim().min(1).max(191), Time = z.string().datetime();
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const stamp = { id: Id, tenantId: Ref, enterpriseId: Id, revision: Revision, createdBy: Ref, updatedBy: Ref, createdAt: Time, updatedAt: Time };
export const PaymentBusiness = z.object({ kind: z.enum(["transport", "service"]), id: Id }).strict();
export const PaymentMode = z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]);
export const PaymentAccount = z.object({ id: Id, revision: Revision, accountName: Ref, bankName: Ref, accountNumber: Ref }).strict();
export const PaymentMerchant = z.object({ enterpriseId: Id, legalName: Ref, account: PaymentAccount, merchantId: Ref.nullable(),
  channelId: Ref.nullable(), sourceVersion: Ref, authorization: BillingEvidence }).strict();
export const PaymentContract = z.object({ tenantId: Ref, enterpriseId: Id, customerId: Id, payerKey: Ref, projectId: Id.nullable(),
  transactionMode: PaymentMode, business: PaymentBusiness, serviceScopeId: Id.nullable(), sourceVersion: Ref,
  sellerName: Ref, buyerName: Ref, maximumAdvanceAmount: BillingMoney.nullable(), advanceTermsVersion: Ref.nullable(),
  authorization: BillingEvidence }).strict();
export const PaymentDebtSelection = z.object({ chargeId: Id.nullable(), statementId: Id.nullable(), amount: BillingMoney }).strict();
export const PaymentDebt = PaymentDebtSelection.extend({ sourceVersion: Ref, sourceUpdatedAt: Time.nullable() }).strict();
export const PaymentState = z.enum(["prepared", "pending", "processing", "succeeded", "failed", "closed", "unknown"]);
/** 仅持久公开配置版本与原号；私有配置CAS和密钥始终留在底座集成参加者。 */
export const PaymentIntegrationBindingSchema = z.object({ tenantId: Ref, enterpriseId: Id, orderId: Id, itemId: Id, dispatchOperationId: Id,
  provider: z.enum(["alipay", "wechat_pay", "stripe"]), configurationId: Ref, configurationVersion: Ref, channelId: Ref,
  merchantId: Ref, merchantOrderNo: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), amount: BillingMoney, currency: z.literal("CNY") }).strict();
export type PaymentIntegrationBinding = z.infer<typeof PaymentIntegrationBindingSchema>;
const AdjustedReceiptCapacity = z.object({ allocatedNet: BillingMoney, otherPaymentHeld: BillingMoney,
  statement: z.object({ id: Id, revision: Revision }).strict().nullable(),
  statementAvailable: BillingMoney.nullable(), uncontestedAvailable: BillingMoney.nullable(),
  disputeFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
export type AdjustedReceiptCapacity = z.infer<typeof AdjustedReceiptCapacity>;
const AdjustedReceipt = z.object({ lines: z.array(z.object({ chargeId: Id, chargeRevision: Revision, confirmedGross: BillingMoney,
  allocationId: Id.nullable(), appliedAmount: BillingMoney, creditAdjustmentIds: z.array(Id), capacity: AdjustedReceiptCapacity.optional() }).strict()).min(1).max(100),
  allocatedAmount: BillingMoney, unallocatedAtLink: BillingMoney, evidence: BillingEvidence, basis: z.literal("uncontested").optional() }).strict();
export const PaymentItemSchema = z.object({ id: Id, enterpriseId: Id, customerId: Id, contract: PaymentContract, merchant: PaymentMerchant,
  debts: z.array(PaymentDebt).min(1).max(100), amount: BillingMoney, state: PaymentState, externalReference: Ref.nullable(),
  paymentConfirmedAt: Time.nullable(), receiptMovementId: Id.nullable(), settlementRecordedAt: Time.nullable(), debtApplied: z.boolean(),
  adjustedReceipt: AdjustedReceipt.optional(),
  integrationBinding: PaymentIntegrationBindingSchema.nullable().optional(),
  manualOutcome: z.object({ state: z.enum(["unknown", "closed"]), reference: Ref, occurredAt: Time, verifiedBy: Ref, evidence: BillingEvidence }).strict().nullable().optional() }).strict();
export const PaymentChannel = z.object({ id: Ref, version: Ref, combined: z.boolean(), atomicPayment: z.boolean(),
  supportsAllocation: z.boolean(), supportsReversal: z.boolean(), supportsRefund: z.boolean(), maximumItems: z.number().int().min(1).max(100),
  maximumAmount: BillingMoney, authorization: BillingEvidence }).strict();
export const PaymentOrderSchema = z.object({ ...stamp, operationId: Id, projectId: Id.nullable(), transactionMode: PaymentMode,
  payerKey: Ref, actualPayer: Ref, currency: z.literal("CNY"), amount: BillingMoney, items: z.array(PaymentItemSchema).min(1).max(100),
  channel: PaymentChannel.nullable(), channelStatus: z.enum(["manual", "ready", "not_connected"]), unavailableReason: z.string().max(500).nullable(),
  expiresAt: Time, state: PaymentState, confirmation: z.object({ reference: Ref, confirmedBy: Ref, confirmedAt: Time, fingerprint: z.string().regex(/^[0-9a-f]{64}$/) }).strict().nullable(),
  dispatchOperationId: Id.nullable(), evidence: BillingEvidence }).strict();
/** revision/updatedAt取总单当次聚合版本；只含本销售企业子单，不携带其他卖方明细。 */
export const SellerPaymentItemSchema = z.object({ ...stamp, orderId: Id, ownerEnterpriseId: Id, item: PaymentItemSchema }).strict();
export const SellerPaymentItemPage = z.object({ rows: z.array(SellerPaymentItemSchema), total: z.number().int().min(0) }).strict();
export const PreparePaymentOrder = z.object({ operationId: Id, actualPayer: Ref, channelId: Ref.nullable(), expiresAt: Time,
  items: z.array(z.object({ enterpriseId: Id, customerId: Id, business: PaymentBusiness, accountId: Id,
    debts: z.array(PaymentDebtSelection).min(1).max(100) }).strict()).min(1).max(100), evidence: BillingEvidence }).strict();
export const ConfirmPaymentOrder = z.object({ operationId: Id, expectedRevision: Revision, confirmationReference: Ref,
  externalConfirmation: z.object({ payerName: Ref, at: Time, evidence: BillingEvidence }).strict().nullable().default(null), evidence: BillingEvidence }).strict();
export const PaymentOrderDecision = z.object({ operationId: Id, expectedRevision: Revision, decision: z.enum(["start", "unknown", "cancel_prepared"]), evidence: BillingEvidence }).strict();
export const LinkPaymentReceipt = z.object({ operationId: Id, expectedRevision: Revision, itemId: Id, movementId: Id, evidence: BillingEvidence,
  applyAfterReduction: z.literal(true).optional(), applyUncontested: z.literal(true).optional() }).strict();
export const RecordManualPaymentOutcome = z.object({ operationId: Id, expectedRevision: Revision, outcome: z.enum(["unknown", "closed"]),
  reference: Ref, occurredAt: Time, evidence: BillingEvidence }).strict();
export const ObservePaymentResult = z.object({ operationId: Id, expectedRevision: Revision, resultReference: Ref, evidence: BillingEvidence }).strict();
export const PaymentResultFact = z.object({ tenantId: Ref, orderId: Id, dispatchOperationId: Id, channelId: Ref, eventId: Ref,
  itemId: Id, merchantId: Ref, externalReference: Ref, amount: BillingMoney, currency: z.literal("CNY"),
  state: z.enum(["processing", "succeeded", "failed", "closed", "unknown"]), rawState: Ref, occurredAt: Time.nullable(), evidence: BillingEvidence,
  integrationBinding: PaymentIntegrationBindingSchema.nullable().optional() }).strict();
export const PaymentObservationSchema = z.object({ ...stamp, orderId: Id, itemId: Id, sourceKey: z.string().regex(/^[0-9a-f]{64}$/),
  fact: PaymentResultFact, outcome: z.enum(["applied", "discrepancy"]), reason: z.string().max(1000).nullable() }).strict();

/** cancelled仅表示同原事务核定从未外发；真实失败及unknown仍分别沿原结果办理。 */
export const AllocationState = z.enum(["waiting_conditions", "ready", "processing", "succeeded", "failed", "unknown", "cancelled"]);
export const PaymentAllocationItemSchema = z.object({ id: Id, counterpartyId: Id, beneficiary: PaymentAccount,
  beneficiaryEnterpriseId: Id.nullable(), debts: z.array(z.object({ chargeId: Id, amount: BillingMoney, sourceVersion: Ref }).strict()).min(1).max(100),
  amount: BillingMoney, condition: BillingEvidence, notBefore: Time.nullable(), state: AllocationState,
  operationId: Id, paymentMovementId: Id.nullable(), externalReference: Ref.nullable(), resultAt: Time.nullable(), resultEvidence: BillingEvidence.nullable() }).strict();
export const PaymentAllocationPlanSchema = z.object({ ...stamp, sourceMovementId: Id, paymentOrderId: Id.nullable(), paymentItemId: Id.nullable(),
  sourceRevision: Revision, currency: z.literal("CNY"), amount: BillingMoney, authorization: BillingEvidence,
  refundFunding: BillingEvidence, channelId: Ref.nullable(), channelVersion: Ref.nullable(),
  items: z.array(PaymentAllocationItemSchema).min(1).max(100), evidence: BillingEvidence }).strict();
export const PreparePaymentAllocation = z.object({ operationId: Id, sourceMovementId: Id, paymentOrderId: Id.nullable(), paymentItemId: Id.nullable(),
  authorization: BillingEvidence, refundFunding: BillingEvidence, channelId: Ref.nullable(),
  items: z.array(z.object({ counterpartyId: Id, accountId: Id, debts: z.array(z.object({ chargeId: Id, amount: BillingMoney }).strict()).min(1).max(100),
    condition: BillingEvidence, notBefore: Time.nullable() }).strict()).min(1).max(100), evidence: BillingEvidence }).strict();
export const DecidePaymentAllocation = z.object({ operationId: Id, expectedRevision: Revision, itemId: Id,
  decision: z.enum(["ready", "start", "unknown", "failed", "succeeded", "cancel_before_start"]), paymentMovementId: Id.nullable(),
  beneficiaryAccountNumber: Ref.nullable().default(null),
  externalReference: Ref.nullable(), occurredAt: Time.nullable(), evidence: BillingEvidence }).strict();
export const AllocationReversalSchema = z.object({ ...stamp, planId: Id, allocationItemId: Id, sourceMovementId: Id, originalPaymentMovementId: Id,
  amount: BillingMoney, operationId: Id, state: z.enum(["reserved", "processing", "succeeded", "failed", "unknown", "cancelled"]),
  refundId: Id.nullable(), externalReference: Ref.nullable(), resultAt: Time.nullable(), evidence: BillingEvidence }).strict();
export const PrepareAllocationReversal = z.object({ operationId: Id, planId: Id, expectedPlanRevision: Revision, allocationItemId: Id, amount: BillingMoney, evidence: BillingEvidence }).strict();
export const DecideAllocationReversal = z.object({ operationId: Id, expectedRevision: Revision, decision: z.enum(["start", "unknown", "failed", "succeeded", "cancel_before_start"]),
  refundId: Id.nullable(), externalReference: Ref.nullable(), occurredAt: Time.nullable(), evidence: BillingEvidence }).strict();
export const PaymentFundingSchema = z.object({ movementId: Id, distributionHeldAmount: BillingMoney, availableForRefund: BillingMoney,
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/), sourceUpdatedAt: Time.nullable() }).strict();
export const PaymentQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export const PaymentOrderPage = z.object({ rows: z.array(PaymentOrderSchema), total: z.number().int().min(0) }).strict();
export const PaymentAllocationPage = z.object({ rows: z.array(PaymentAllocationPlanSchema), total: z.number().int().min(0) }).strict();
export const PaymentOrderDetail = z.object({ order: PaymentOrderSchema, observations: z.array(PaymentObservationSchema),
  knownItems: z.number().int().min(0), unresolvedItems: z.number().int().min(0) }).strict();
export const PaymentAllocationDetail = z.object({ plan: PaymentAllocationPlanSchema, reversals: z.array(AllocationReversalSchema), funding: PaymentFundingSchema }).strict();
export type PaymentOrder = z.infer<typeof PaymentOrderSchema>;
export type PaymentItem = z.infer<typeof PaymentItemSchema>;
export type PaymentContract = z.infer<typeof PaymentContract>;
export type PaymentMerchant = z.infer<typeof PaymentMerchant>;
export type PaymentChannel = z.infer<typeof PaymentChannel>;
export type PaymentResultFact = z.infer<typeof PaymentResultFact>;
export type PaymentObservation = z.infer<typeof PaymentObservationSchema>;
export type PaymentAllocationPlan = z.infer<typeof PaymentAllocationPlanSchema>;
export type PaymentAllocationItem = z.infer<typeof PaymentAllocationItemSchema>;
export type AllocationReversal = z.infer<typeof AllocationReversalSchema>;
export type PaymentQuery = z.infer<typeof PaymentQuery>;

/** 客户财务投影及草稿合同；只显示本人或当前获权客户业务，不暴露采购、成本、利润或内部核实依据。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney, BillingTotals } from "../billing/contracts";
import { BusinessReference, ChargeCollection, FinancialProjectSnapshot, MoneyMovementSchema, RefundSelection, SettlementId, SignedSettlementMoney, StatementSchema } from "./contracts";
import { PaymentFundingSchema, PaymentMode, PaymentState, PreparePaymentOrder } from "./payment-orders/contracts";
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const source = { revision: Revision, sourceUpdatedAt: z.string().datetime().nullable() };
export const CustomerFinanceSourceSchema = z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/), sourceUpdatedAt: z.string().datetime().nullable() }).strict();
export const CustomerFinanceTarget = z.object({ enterpriseId: SettlementId, customerId: SettlementId }).strict();
export const CustomerChargeSchema = z.object({ id: SettlementId, ...source, business: BusinessReference, name: z.string(), unit: z.string().nullable(), quantity: z.string().nullable(),
  project: FinancialProjectSnapshot.nullable().default(null),
  amounts: BillingTotals, settledGross: BillingMoney, outstandingGross: SignedSettlementMoney, balanceSource: CustomerFinanceSourceSchema, dueAt: z.string().datetime().nullable(),
  collection: ChargeCollection.nullable().optional() }).strict();
export const CustomerBankAccountSchema = z.object({ id: SettlementId, ...source, accountName: z.string(), bankName: z.string(), accountNumber: z.string(), currency: z.literal("CNY") }).strict();
const CustomerRefundFundingSchema = PaymentFundingSchema.omit({ distributionHeldAmount: true });
export const CustomerRefundChoiceSchema = z.object({ sourceId: SettlementId, allocationId: SettlementId.nullable(),
  business: BusinessReference, confirmedAt: z.string().datetime(), maximumAmount: BillingMoney }).strict();
export const CustomerMovementSchema = z.object({ id: SettlementId, revision: Revision, business: BusinessReference.nullable(), amount: BillingMoney,
  sourceUpdatedAt: source.sourceUpdatedAt, balanceSource: CustomerFinanceSourceSchema,
  funding: CustomerRefundFundingSchema, refundableUnallocatedAmount: BillingMoney.nullable(),
  refundChoices: z.array(CustomerRefundChoiceSchema).optional(),
  state: MoneyMovementSchema.shape.state, account: CustomerBankAccountSchema, actualPayer: z.string(), actualPayee: z.string(), occurredAt: z.string().datetime(),
  availableAmount: BillingMoney.nullable(), refundedAmount: BillingMoney, reservedRefundAmount: BillingMoney,
  allocations: z.array(z.object({ id: SettlementId, ...source, chargeId: SettlementId, originalId: SettlementId.nullable(), kind: z.enum(["allocate", "correction", "refund"]),
    amount: BillingMoney, availableRefundAmount: BillingMoney.nullable() }).strict()) }).strict();
export const CustomerRefundSchema = z.object({ id: SettlementId, revision: Revision, movementId: SettlementId, amount: BillingMoney, reason: z.string(),
  sourceUpdatedAt: source.sourceUpdatedAt,
  state: z.enum(["draft", "reserved", "unknown", "succeeded", "failed", "cancelled"]), resultAt: z.string().datetime().nullable() }).strict();
const Confirmation = z.object({ name: z.string(), at: z.string().datetime() }).strict();
export const CustomerStatementSchema = z.object({ id: SettlementId, revision: Revision, enterpriseId: SettlementId, customerId: SettlementId,
  sourceUpdatedAt: source.sourceUpdatedAt,
  sellerName: z.string(), buyerName: z.string(), currency: z.literal("CNY"), amount: BillingMoney, state: StatementSchema.shape.state,
  replacesId: SettlementId.nullable(), ownerConfirmation: Confirmation.nullable(), customerConfirmation: Confirmation.nullable(),
  dispute: BillingEvidence.nullable().default(null),
  lines: z.array(z.object({ chargeId: SettlementId, chargeRevision: Revision.nullable(), chargeSourceUpdatedAt: source.sourceUpdatedAt,
    business: BusinessReference.nullable(), chargeName: z.string().nullable(), amount: BillingMoney }).strict()) }).strict();
export const CustomerPaymentItemSchema = CustomerFinanceTarget.extend({ id: SettlementId, orderId: SettlementId, ownerEnterpriseId: SettlementId,
  ownerCustomerId: SettlementId.nullable(), ...source, business: BusinessReference, sellerName: z.string(), buyerName: z.string(),
  amount: BillingMoney, currency: z.literal("CNY"), state: PaymentState, paymentConfirmedAt: z.string().datetime().nullable(),
  settlementRecordedAt: z.string().datetime().nullable(), receiptMovementId: SettlementId.nullable(), debtApplied: z.boolean(),
  adjustedReceipt: z.object({ allocatedAmount: BillingMoney, unallocatedAtLink: BillingMoney }).strict().optional(),
  account: CustomerBankAccountSchema, debts: z.array(z.object({ chargeId: SettlementId.nullable(), statementId: SettlementId.nullable(), amount: BillingMoney,
    sourceVersion: z.string(), sourceUpdatedAt: source.sourceUpdatedAt }).strict()) }).strict();
export const CustomerPaymentOrderSchema = CustomerFinanceTarget.extend({ id: SettlementId, ...source, projectId: SettlementId.nullable(), transactionMode: PaymentMode,
  actualPayer: z.string(), amount: BillingMoney, currency: z.literal("CNY"), state: PaymentState, expiresAt: z.string().datetime(),
  channelStatus: z.enum(["manual", "ready", "not_connected"]), unavailableReason: z.string().nullable(),
  confirmationFingerprint: z.string().regex(/^[0-9a-f]{64}$/), items: z.array(CustomerPaymentItemSchema).min(1) }).strict();
export const PrepareCustomerPayment = PreparePaymentOrder;
export const ConfirmCustomerPayment = z.object({ operationId: SettlementId, expectedRevision: Revision,
  confirmationFingerprint: z.string().regex(/^[0-9a-f]{64}$/), evidence: BillingEvidence }).strict();
export const CustomerBusinessFinanceSchema = CustomerFinanceTarget.extend({ business: BusinessReference, charges: z.array(CustomerChargeSchema),
  accounts: z.array(CustomerBankAccountSchema), movements: z.array(CustomerMovementSchema), refunds: z.array(CustomerRefundSchema), statements: z.array(CustomerStatementSchema),
  paymentItems: z.array(CustomerPaymentItemSchema) }).strict();
export const SubmitCustomerTransfer = z.object({ operationId: SettlementId, business: BusinessReference, accountId: SettlementId, amount: BillingMoney,
  actualPayer: z.string().trim().min(1).max(160), occurredAt: z.string().datetime(), voucherEvidence: BillingEvidence }).strict();
export const CreateCustomerRefundDraft = z.object({ operationId: SettlementId, movementId: SettlementId, allocations: z.array(RefundSelection).max(100),
  unallocatedAmount: BillingMoney, changeSourceId: SettlementId, reason: z.string().trim().min(1).max(300), evidence: BillingEvidence }).strict();
export const CustomerStatementDecision = z.object({ operationId: SettlementId, expectedRevision: Revision, evidence: BillingEvidence }).strict();
export const CustomerSettlementReceiptSchema = CustomerFinanceTarget.extend({ operationId: SettlementId, kind: z.enum(["movement", "refund", "statement", "payment_order"]),
  recordId: SettlementId, business: BusinessReference.nullable(), movementId: SettlementId.nullable(), revision: Revision, sourceUpdatedAt: source.sourceUpdatedAt,
  state: z.string().min(1).max(40), customerConfirmed: z.boolean().default(false) }).strict();
export const CustomerSettlementReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: CustomerSettlementReceiptSchema }).strict()
]);
export type CustomerBusinessFinance = z.infer<typeof CustomerBusinessFinanceSchema>;
export type CustomerStatement = z.infer<typeof CustomerStatementSchema>;
export type CustomerMovement = z.infer<typeof CustomerMovementSchema>;
export type CustomerSettlementReceipt = z.infer<typeof CustomerSettlementReceiptSchema>;

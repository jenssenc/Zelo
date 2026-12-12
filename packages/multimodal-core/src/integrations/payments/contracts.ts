/** 企业商户绑定和已验结果投影；不保存凭据、账户全号、另一资金账或作业状态。 */
import { z } from "zod";
import { PaymentIntegrationBindingSchema, PaymentResultFact } from "../../settlements/payment-orders/contracts";
import { BillingMoney } from "../../billing/contracts";
export const Id = z.string().uuid(), Ref = z.string().trim().min(1).max(191), Time = z.string().datetime();
const Revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER), Evidence = z.string().trim().min(1).max(2000);
export const PaymentProvider = z.enum(["alipay", "wechat_pay", "stripe"]);
export type PaymentProvider = z.infer<typeof PaymentProvider>;
export const PAYMENT_INTEGRATION_PERMISSIONS = ["payment-integrations:read", "payment-integrations:manage", "payment-integrations:verify", "payment-integrations:recover"] as const;
export type PaymentIntegrationPermission = typeof PAYMENT_INTEGRATION_PERMISSIONS[number];
export const MerchantBindingFields = z.object({ name: z.string().trim().min(1).max(120), accountId: Id, provider: PaymentProvider,
  configurationId: Ref, configurationVersion: Time, appId: Ref, merchantId: Ref, verificationReference: Ref, evidence: Evidence }).strict();
export const MerchantVerification = z.object({ reference: Ref, sourceVersion: Ref, verifiedBy: Ref, verifiedAt: Time,
  legalName: Ref, creditCode: Ref, accountRevision: Revision, accountName: Ref, accountNumberHash: z.string().regex(/^[a-f0-9]{64}$/), maximumAmount: BillingMoney }).strict();
export const MerchantBinding = MerchantBindingFields.extend({ id: Id, tenantId: Ref, enterpriseId: Id, revision: Revision,
  state: z.enum(["draft", "active", "disabled"]), verification: MerchantVerification.nullable(), createdAt: Time, updatedAt: Time,
  createdBy: Ref, updatedBy: Ref }).strict();
export type MerchantBinding = z.infer<typeof MerchantBinding>;
export const SaveMerchantBinding = MerchantBindingFields.extend({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1) }).strict();
export const DecideMerchantBinding = z.object({ operationId: Id, expectedRevision: Revision, evidence: Evidence }).strict();
export const PaymentIntegrationQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type PaymentIntegrationQuery = z.infer<typeof PaymentIntegrationQuery>;
export const MerchantBindingPage = z.object({ rows: z.array(MerchantBinding), total: z.number().int().nonnegative() }).strict();
export const PaymentReadiness = z.object({ state: z.enum(["ready", "not_connected"]), reasons: z.array(z.string().max(300)).max(20),
  combined: z.literal(false), allocation: z.literal(false), reversal: z.literal(false) }).strict();
export type PaymentReadiness = z.infer<typeof PaymentReadiness>;
export const PaymentConfigurationChoice = z.object({ id: Ref, provider: PaymentProvider, version: Time, enabled: z.boolean(),
  liveTested: z.boolean(), appId: Ref.nullable(), merchantId: Ref.nullable(), supportedCurrency: z.boolean() }).strict();
export const PaymentIntegrationCatalog = z.object({ configurations: z.array(PaymentConfigurationChoice).max(3),
  accounts: z.array(z.object({ id: Id, revision: Revision, accountName: Ref, bankName: Ref, lastFour: z.string().max(4) }).strict()) }).strict();
export const PaymentEvidence = z.object({ id: Id, tenantId: Ref, enterpriseId: Id, ownerEnterpriseId: Id, bindingId: Id, bindingRevision: Revision,
  binding: PaymentIntegrationBindingSchema, origin: z.enum(["callback", "query"]), eventId: Ref, sourceKey: z.string().regex(/^[a-f0-9]{64}$/),
  payloadHash: z.string().regex(/^[a-f0-9]{64}$/), receivedAt: Time, fact: PaymentResultFact.nullable(), reason: z.string().max(500).nullable() }).strict();
export type PaymentEvidence = z.infer<typeof PaymentEvidence>;
export const PaymentDispatchReference = z.object({ tenantId: Ref, enterpriseId: Id, ownerEnterpriseId: Id, orderId: Id, itemId: Id,
  dispatchOperationId: Id, bindingId: Id, bindingRevision: Revision, binding: PaymentIntegrationBindingSchema }).strict();
export type PaymentDispatchReference = z.infer<typeof PaymentDispatchReference>;
export const PaymentRecoveryQuery = z.object({ itemId: Id }).strict();
export const RequestPaymentRecovery = z.object({ operationId: Id, itemId: Id, evidence: Evidence }).strict();
export const OriginalPaymentSummary = z.object({ reference: PaymentDispatchReference, state: z.enum(["prepared", "pending", "processing", "succeeded", "failed", "closed", "unknown"]),
  orderRevision: Revision, externalReference: Ref.nullable(), paymentConfirmedAt: Time.nullable(), settlementRecordedAt: Time.nullable(),
  evidence: z.array(PaymentEvidence).max(100) }).strict();
export const MerchantBindingDetail = z.object({ binding: MerchantBinding, readiness: PaymentReadiness }).strict();
export type MerchantBindingDetail = z.infer<typeof MerchantBindingDetail>;
export const PaymentIntegrationReceipt = z.object({ operationId: Id, tenantId: Ref, enterpriseId: Id, bindingId: Id,
  action: z.enum(["save", "activate", "disable", "recover"]), revision: Revision, receivedAt: Time,
  job: z.object({ executionId: Ref, jobId: Ref, actionKey: Ref }).strict().nullable(), itemId: Id.nullable() }).strict();
export type PaymentIntegrationReceipt = z.infer<typeof PaymentIntegrationReceipt>;
export const PaymentIntegrationReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: PaymentIntegrationReceipt }).strict()]);

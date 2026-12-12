/** 企业人工核验原件及不可覆盖版本；不保存凭据、账户全号、支付结果或资金账。 */
import { z } from "zod";
import type { FileAssetSummary } from "@rental-os/platform-contracts/files";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { Id, PaymentProvider, Ref, Time, PaymentConfigurationChoice } from "../payments/contracts";
export { Id, Ref, Time, PaymentProvider };
const Revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1), Hash = z.string().regex(/^[a-f0-9]{64}$/);
export const MerchantEvidencePurpose = z.enum(["legal_entity", "merchant_agreement", "settlement_account", "collection_limit"]);
export const MerchantEvidenceReference = z.object({ fileId: z.string().trim().min(1).max(191) satisfies z.ZodType<FileAssetSummary["id"]>, purposes: z.array(MerchantEvidencePurpose).min(1).max(4)
  .refine(values => new Set(values).size === values.length, "证据用途不得重复") }).strict();
export const MerchantEvidenceReferences = z.array(MerchantEvidenceReference).max(10).refine(values => new Set(values.map(value => value.fileId)).size === values.length, "文件不得重复");
export const MerchantEvidenceProof = MerchantEvidenceReference.extend({ contentHash: Hash, version: Time, fileName: z.string().min(1).max(180),
  mimeType: Ref, sizeBytes: z.number().int().positive().max(20 * 1024 * 1024) }).strict();
export type MerchantEvidenceProof = z.infer<typeof MerchantEvidenceProof>;
export const MerchantVerificationFields = z.object({ name: z.string().trim().min(1).max(120), accountId: Id, provider: PaymentProvider,
  configurationId: Ref, configurationVersion: Time, appId: Ref, merchantId: Ref, maximumAmount: BillingMoney,
  evidence: BillingEvidence, files: MerchantEvidenceReferences, supersedes: z.object({ id: Id, revision: Revision }).strict().nullable() }).strict();
export type MerchantVerificationFields = z.infer<typeof MerchantVerificationFields>;
export const MerchantIdentitySnapshot = z.object({ legalName: Ref, creditCode: Ref, enterpriseRevision: Revision,
  accountId: Id, accountRevision: Revision, accountName: Ref, bankName: Ref, accountNumberHash: Hash, accountLastFour: z.string().min(1).max(4),
  accountVerifiedBy: Ref, accountVerifiedAt: Time, accountEvidenceHash: Hash,
  provider: PaymentProvider, configurationId: Ref, configurationVersion: Time, appId: Ref, merchantId: Ref, maximumAmount: BillingMoney }).strict();
export type MerchantIdentitySnapshot = z.infer<typeof MerchantIdentitySnapshot>;
export const MerchantManualDecision = z.object({ reference: Ref, sourceVersion: Hash, verifiedRevision: Revision, verifiedBy: Ref,
  verifiedAt: Time, reviewEvidence: BillingEvidence, identity: MerchantIdentitySnapshot, files: z.array(MerchantEvidenceProof).min(1).max(10) }).strict();
export type MerchantManualDecision = z.infer<typeof MerchantManualDecision>;
export const MerchantVerificationRecord = MerchantVerificationFields.extend({ id: Id, tenantId: Ref, enterpriseId: Id, revision: Revision,
  state: z.enum(["draft", "verified", "disabled"]), verification: MerchantManualDecision.nullable(),
  disabledReason: BillingEvidence.nullable(), createdBy: Ref, createdAt: Time, updatedBy: Ref, updatedAt: Time }).strict();
export type MerchantVerificationRecord = z.infer<typeof MerchantVerificationRecord>;
export const SaveMerchantVerification = MerchantVerificationFields.extend({ operationId: Id, id: Id.optional(), expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 2) }).strict();
export const PrepareMerchantVerification = z.object({ expectedRevision: Revision }).strict();
export const VerifyMerchantIdentity = z.object({ operationId: Id, expectedRevision: Revision, materialHash: Hash, evidence: BillingEvidence }).strict();
export const DisableMerchantVerification = z.object({ operationId: Id, expectedRevision: Revision, evidence: BillingEvidence }).strict();
export const MerchantVerificationPreview = z.object({ id: Id, enterpriseId: Id, revision: Revision, materialHash: Hash,
  identity: MerchantIdentitySnapshot, files: z.array(MerchantEvidenceProof).min(1).max(10) }).strict();
export type MerchantVerificationPreview = z.infer<typeof MerchantVerificationPreview>;
export const MerchantVerificationQuery = z.object({ offset: z.number().int().nonnegative().max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type MerchantVerificationQuery = z.infer<typeof MerchantVerificationQuery>;
export const MerchantVerificationPage = z.object({ rows: z.array(MerchantVerificationRecord), total: z.number().int().nonnegative() }).strict();
export const MerchantVerificationDetail = z.object({ value: MerchantVerificationRecord, canEdit: z.boolean(), canVerify: z.boolean(), canDisable: z.boolean(),
  filesStatus: z.enum(["available", "not_connected"]), downloadsStatus: z.enum(["available", "not_connected"]) }).strict();
export const MerchantEvidenceDownload = z.object({ fileAssetId: MerchantEvidenceReference.shape.fileId, provider: Ref, mode: z.literal("provider"),
  downloadUrl: z.string().url().max(10000).refine(value => { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password && !url.hash; }, "仅允许原受保护 HTTPS 下载引用"),
  expiresAt: Time }).strict();
export const MerchantVerificationCatalog = z.object({ accounts: z.array(z.object({ id: Id, revision: Revision, accountName: Ref, bankName: Ref, lastFour: z.string().max(4) }).strict()),
  configurations: z.array(PaymentConfigurationChoice).max(3), filesStatus: z.enum(["available", "not_connected"]) }).strict();
export const MerchantVerificationReceipt = z.object({ operationId: Id, tenantId: Ref, enterpriseId: Id, recordId: Id, revision: Revision,
  action: z.enum(["save", "verify", "disable"]), state: MerchantVerificationRecord.shape.state, verificationReference: Ref.nullable(), receivedAt: Time }).strict();
export type MerchantVerificationReceipt = z.infer<typeof MerchantVerificationReceipt>;
export const MerchantVerificationReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: MerchantVerificationReceipt }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()]);

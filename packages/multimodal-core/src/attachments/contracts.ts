/** 文件ID沿原公共文件合同，绑定只定位原对象，不授上传、发布或下载权限。 */
import { z } from "zod";
import type { FileAssetSummary } from "@rental-os/platform-contracts/files";
import { MERCHANT_VERIFICATION_FILE_BINDING } from "../integrations/merchant-verification/binding";
export const ATTACHMENT_BINDINGS = {
  merchant: MERCHANT_VERIFICATION_FILE_BINDING,
  customer_verification: { businessModule: "multimodal", businessType: "customer_verification", uploadScene: "customer_identity" },
  invoice_business: { businessModule: "multimodal", businessType: "invoice_business", uploadScene: "invoice_evidence" },
  invoice_request: { businessModule: "multimodal", businessType: "invoice_request", uploadScene: "invoice_evidence" },
  invoice_book: { businessModule: "multimodal", businessType: "invoice_book", uploadScene: "invoice_evidence" },
  closeout_business: { businessModule: "multimodal", businessType: "closeout_business", uploadScene: "closeout_evidence" },
  delivery_receipt: { businessModule: "multimodal", businessType: "delivery_receipt", uploadScene: "delivery_receipt" },
  handover_weighing: { businessModule: "multimodal", businessType: "handover_weighing", uploadScene: "handover_weighing" },
  portal_content: { businessModule: "multimodal", businessType: "portal_content", uploadScene: "portal_media" },
  portal_cooperation: { businessModule: "multimodal", businessType: "portal_cooperation", uploadScene: "portal_material" },
  portal_application: { businessModule: "multimodal", businessType: "portal_application", uploadScene: "portal_material" },
  support_case: { businessModule: "multimodal", businessType: "support_case", uploadScene: "support_evidence" }
} as const;
export type AttachmentScene = keyof typeof ATTACHMENT_BINDINGS;
export const AttachmentId = z.string().trim().min(1).max(191) satisfies z.ZodType<FileAssetSummary["id"]>;
const ObjectId = z.string().uuid();
export const AttachmentTarget = z.discriminatedUnion("scene", [
  z.object({ scene: z.literal("merchant"), id: ObjectId }).strict(),
  z.object({ scene: z.literal("customer_verification"), id: ObjectId, enterpriseId: ObjectId }).strict(),
  z.object({ scene: z.literal("invoice_business"), id: ObjectId, enterpriseId: ObjectId }).strict(),
  z.object({ scene: z.literal("invoice_request"), id: ObjectId, enterpriseId: ObjectId }).strict(),
  z.object({ scene: z.literal("invoice_book"), id: ObjectId, enterpriseId: ObjectId }).strict(),
  z.object({ scene: z.literal("closeout_business"), id: ObjectId, enterpriseId: ObjectId }).strict(),
  z.object({ scene: z.literal("delivery_receipt"), id: ObjectId, recordedEnterpriseId: ObjectId }).strict(),
  z.object({ scene: z.literal("handover_weighing"), id: ObjectId, positionId: ObjectId, recordedEnterpriseId: ObjectId,
    stage: z.enum(["origin", "arrival"]) }).strict(),
  z.object({ scene: z.literal("portal_content"), id: ObjectId }).strict(),
  z.object({ scene: z.literal("portal_cooperation"), id: ObjectId }).strict(),
  z.object({ scene: z.literal("portal_application"), id: ObjectId }).strict(),
  z.object({ scene: z.literal("support_case"), id: ObjectId }).strict()
]);
export type AttachmentTarget = z.infer<typeof AttachmentTarget>;
export const AttachmentUpload = z.object({ target: AttachmentTarget, fileName: z.string().trim().min(1).max(180), mimeType: z.string().trim().min(1).max(127),
  sizeBytes: z.number().int().positive().max(20 * 1024 * 1024), idempotencyKey: z.string().trim().min(1).max(191) }).strict();
export const AttachmentProof = z.object({ fileId: AttachmentId, fileName: z.string().min(1).max(255), mimeType: z.string().min(1), sizeBytes: z.number().int().positive(),
  version: z.string().datetime(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type AttachmentProof = z.infer<typeof AttachmentProof>;
/** 复合引用只用于原仓储定位；企业与对象关系须再查原对象，不能由此字符串授予权限。 */
export const attachmentBusinessId = (target: AttachmentTarget) => target.scene === "handover_weighing" ? `${target.recordedEnterpriseId}/${target.id}/${target.positionId}/${target.stage}`
  : target.scene === "delivery_receipt" ? `${target.recordedEnterpriseId}/${target.id}`
  : "enterpriseId" in target ? `${target.enterpriseId}/${target.id}` : target.id;
export const AttachmentSelection = z.object({ merchantRecordId: ObjectId.optional(), invoiceBookId: ObjectId.optional(), cooperationId: ObjectId.optional() }).strict();
export const AttachmentOriginalUpload = z.object({ target: AttachmentTarget, sessionId: z.string().trim().min(1).max(191) }).strict();
export const AttachmentOriginalUploadKey = z.object({ target: AttachmentTarget, idempotencyKey: z.string().trim().min(1).max(191) }).strict();
export const AttachmentCompletion = AttachmentOriginalUpload.extend({ checksum: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
export const AttachmentDownload = z.object({ target: AttachmentTarget, fileId: AttachmentId, selection: AttachmentSelection.optional() }).strict();
export const AttachmentList = AttachmentDownload.omit({ fileId: true }).extend({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(10) }).strict();
export const AttachmentFilePage = z.object({ target: AttachmentTarget, offset: z.number().int().nonnegative(), limit: z.number().int().positive(), total: z.number().int().nonnegative(),
  rows: z.array(z.object({ id: AttachmentId, businessModule: z.literal("multimodal"), businessType: z.string(), businessId: z.string(), fileName: z.string(), fileExt: z.string().optional(),
    mimeType: z.string(), sizeBytes: z.number().int().positive(), storageProvider: z.string(), uploadScene: z.string(), status: z.literal("active"), uploadedBy: z.string().optional(), createdAt: z.string().datetime() }).strict()) }).strict();

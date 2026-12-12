/** 待核检验字段的原材料定位；引用不授文件权限，置信值不表示专业合格或人工复核。 */
import { z } from "zod";
import { TransportReference } from "../transport-resources/contracts";
import type { FileAssetSummary } from "@rental-os/platform-contracts/files";

const Id = z.string().uuid(), Hash = z.string().regex(/^[0-9a-f]{64}$/), At = z.string().datetime();
export const InspectionMaterialFileId = z.string().min(1).max(191) satisfies z.ZodType<FileAssetSummary["id"]>;
export const InspectionMaterialFile = z.object({ fileId: InspectionMaterialFileId, version: At, sha256: Hash }).strict();
export const InspectionMaterialLocation = z.object({ fileId: InspectionMaterialFileId, page: z.number().int().min(1).max(100000),
  sampleIndex: z.number().int().min(0).max(9999), box: z.object({ left: z.number().min(0).max(1), top: z.number().min(0).max(1),
    width: z.number().positive().max(1), height: z.number().positive().max(1) }).strict().optional() }).strict();
export const InspectionMaterialField = z.object({ code: z.string().min(1).max(64), confidence: z.number().min(0).max(1).nullable(),
  locations: z.array(InspectionMaterialLocation).min(1).max(20) }).strict();
export const InspectionMaterialDraft = z.object({ format: z.literal("multimodal-inspection-material-v1"), preparationId: Id, originalResultRef: Id,
  taskInputHash: Hash, basisHash: Hash, preparedHash: Hash, template: TransportReference, observedAt: At,
  files: z.array(InspectionMaterialFile).min(1).max(20), fields: z.array(InspectionMaterialField).min(1).max(100),
  requiresHumanReview: z.literal(true) }).strict();
export type InspectionMaterialDraft = z.infer<typeof InspectionMaterialDraft>;

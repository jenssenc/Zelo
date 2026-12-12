/** 检验材料只定位原对象及录入企业；业务依据不授文件权限，也不批准模型外发。 */
import { z } from "zod";
import { TransportRevision } from "../transport-resources/contracts";

export const INSPECTION_MATERIAL_DOCUMENT_BINDING = {
  businessModule: "multimodal", businessType: "inspection_material", uploadScene: "inspection_material"
} as const;
export const InspectionMaterialDocumentTarget = z.object({ kind: z.enum(["resource", "cargo"]), id: z.string().uuid(),
  recordedEnterpriseId: z.string().uuid() }).strict();
export type InspectionMaterialDocumentTarget = z.infer<typeof InspectionMaterialDocumentTarget>;
export function inspectionMaterialDocumentBusinessId(input: InspectionMaterialDocumentTarget) {
  const target = InspectionMaterialDocumentTarget.parse(input);
  return `${target.recordedEnterpriseId}/${target.kind}/${target.id}`;
}
export const InspectionMaterialDocumentBasis = z.object({ target: InspectionMaterialDocumentTarget,
  record: z.object({ id: z.string().uuid(), revision: TransportRevision, state: z.string().min(1).max(64) }).strict(),
  binding: z.object({ businessModule: z.literal("multimodal"), businessType: z.literal("inspection_material"),
    uploadScene: z.literal("inspection_material"), businessId: z.string().min(1).max(191) }).strict(),
  requiresCurrentFileAuthority: z.literal(true), requiresCurrentModelUseAuthority: z.literal(true) }).strict();
export type InspectionMaterialDocumentBasis = z.infer<typeof InspectionMaterialDocumentBasis>;

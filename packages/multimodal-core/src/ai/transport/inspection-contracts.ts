/** T14只引用原准备结果及已有检验草稿；材料与置信是待核字段，不是合格、签收或放行依据。 */
import { z } from "zod";
import { Id, PlatformId } from "../../enterprise-contracts";
import { InspectionObservation } from "../../resource-safety/contracts";
import { InspectionMaterialField } from "../../resource-safety/material-contracts";
import { TransportReference, TransportRevision } from "../../transport-resources/contracts";
import { AttachmentProof } from "../../attachments/contracts";

export const INSPECTION_EXTRACT_TOOL_CODE = "multimodal.inspection.draft.extract" as const;
export const InspectionDraftExtractInput = z.object({ kind: z.enum(["resource", "cargo"]), enterpriseId: Id,
  command: z.object({ operationId: Id, id: Id, expectedRevision: TransportRevision, preparationId: Id }).strict() }).strict();
export type InspectionDraftExtractInput = z.infer<typeof InspectionDraftExtractInput>;
/** 只由原完成模型步骤和当前文件用途权威生产；客户端仅传preparationId，不能提交这一结构代替原来源。 */
export const PreparedInspectionExtraction = z.object({ origin: z.literal("original_gateway_model_result"), scopeId: Id, taskId: Id,
  tenantId: PlatformId, actorId: PlatformId, enterpriseId: Id, kind: InspectionDraftExtractInput.shape.kind,
  targetId: Id, targetRevision: TransportRevision, preparationId: Id, originalResultRef: Id,
  basisHash: z.string().regex(/^[0-9a-f]{64}$/), template: TransportReference, observedAt: z.string().datetime(),
  files: z.array(AttachmentProof).min(1).max(20), fields: z.array(InspectionObservation.extend({ confidence: InspectionMaterialField.shape.confidence,
    locations: InspectionMaterialField.shape.locations }).strict()).min(1).max(100) }).strict();
export type PreparedInspectionExtraction = z.infer<typeof PreparedInspectionExtraction>;

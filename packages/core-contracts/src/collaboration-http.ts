/** 跨Core管理输入与公开路径；运行时校验和OpenAPI复用同一schema。 */
import { z } from "zod";
import { automationOpenApiSchema } from "./automation-http";
import { CollaborationCandidateQuerySchema, CollaborationIdSchema, CollaborationReferenceSchema, CollaborationRevisionSchema,
  SaveCollaborationMappingSchema } from "./collaboration";
import { CoreEventNameSchema } from "./events";
export const COLLABORATION_HTTP_PATH = "/platform/collaboration";
export const COLLABORATION_PERMISSION = "system:integration:manage";
/** 仅原保存请求在同租户锁内确认无原收据、尚未写入且事务已拒绝时返回。
 * 单纯HTTP状态、网络失败或查不到收据均不构成此证明；此响应不是业务收据。 */
export const CollaborationMappingRejectionSchema = z.object({
  code: z.literal("collaboration_mapping_not_submitted"), state: z.literal("not_submitted"),
  operationId: CollaborationIdSchema, statusCode: z.union([z.literal(403), z.literal(404), z.literal(409)]),
  message: z.string().min(1).max(300)
}).strict();
export type CollaborationMappingRejection = z.infer<typeof CollaborationMappingRejectionSchema>;
export const COLLABORATION_REQUESTS = {
  Candidate: CollaborationCandidateQuerySchema,
  Save: SaveCollaborationMappingSchema,
  MappingQuery: z.object({ definitionId: CoreEventNameSchema, definitionVersion: CollaborationRevisionSchema,
    source: CollaborationReferenceSchema, cursor: CollaborationIdSchema.optional() }).strict(),
  SelectMapping: z.object({ revision: CollaborationRevisionSchema, mappingId: CollaborationIdSchema, mappingRevision: CollaborationRevisionSchema }).strict(),
  Step: z.object({ stepId: CoreEventNameSchema, action: z.enum(["resume", "reconcile"]) }).strict(),
  History: z.object({ beforeRevision: z.number().int().min(1).max(2_000_000_001).optional() }).strict(),
  Cursor: z.object({ cursor: CollaborationIdSchema.optional() }).strict(),
  Read: z.object({ purpose: z.enum(["business", "original_receipt"]).optional() }).strict()
} as const;
export function collaborationOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  if (schema === SaveCollaborationMappingSchema) return { ...automationOpenApiSchema(SaveCollaborationMappingSchema.innerType()),
    "x-runtime-validation": "新关联expectedRevision=0且不含id；修正必须id和expectedRevision>0；候选须为新建且启用，双方投影与未关联状态当场复核" };
  return automationOpenApiSchema(schema);
}

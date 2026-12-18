/** 同源分群接口不开放后台执行或外发；原操作只回最小收据。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CreateCrmSegmentSchema, UpdateCrmSegmentSchema, PublishCrmSegmentSchema, DisableCrmSegmentSchema, CrmSegmentQuerySchema,
  CrmSegmentPageSchema, CrmSegmentReadSchema, CrmSegmentInputSchema, CrmSegmentPreviewSchema, CrmSegmentReceiptSchema,
  CrmSegmentReceiptLookupSchema, CrmSegmentMemberQuerySchema, CrmSegmentMemberPageSchema } from "./segment-contracts";
const base = { method: "POST", resource: "segment", purpose: "business", startsNewBusiness: false } as const;
const params = z.object({ segmentId: CrmIdSchema }).strict(), empty = z.object({}).strict();
export const CRM_SEGMENT_HTTP = {
  segmentQuery: { ...base, path: "segments/query", permission: "read", body: CrmSegmentQuerySchema, response: CrmSegmentPageSchema, summary: "读取本人维护分群及实际消费状态" },
  segmentRead: { ...base, path: "segments/:segmentId/read", permission: "read", purpose: "original_receipt", params, body: empty,
    response: CrmSegmentReadSchema, summary: "读取本人原分群及不可变发布依据" },
  segmentPreview: { ...base, path: "segments/preview", permission: "manage", body: CrmSegmentInputSchema, response: CrmSegmentPreviewSchema,
    summary: "按当前本人事实预览分群，不建立触达许可" },
  segmentCreate: { ...base, path: "segments", permission: "manage", body: CreateCrmSegmentSchema, response: CrmSegmentReceiptSchema, summary: "保存本人受控维护分群草稿" },
  segmentUpdate: { ...base, path: "segments/:segmentId/update", permission: "manage", params, body: UpdateCrmSegmentSchema, response: CrmSegmentReceiptSchema, summary: "按修订修改未活动的分群草稿" },
  segmentPublish: { ...base, path: "segments/:segmentId/publish", permission: "publish", params, body: PublishCrmSegmentSchema, response: CrmSegmentReceiptSchema, summary: "委托原公共Worker每日核定本人分群入退组" },
  segmentDisable: { ...base, path: "segments/:segmentId/disable", permission: "publish", purpose: "original_receipt", params,
    body: DisableCrmSegmentSchema, response: CrmSegmentReceiptSchema, summary: "停用原分群委托，保留入退组事实与原结果" },
  segmentMembers: { ...base, path: "segments/:segmentId/members/query", permission: "read", params, body: CrmSegmentMemberQuerySchema,
    response: CrmSegmentMemberPageSchema, summary: "同时核当前本人客户与原条件的成员列表和总数" },
  segmentReceipt: { ...base, path: "segment-operations/:operationId/read", permission: "read", purpose: "original_receipt",
    params: z.object({ operationId: CrmIdSchema }).strict(), body: empty, response: CrmSegmentReceiptLookupSchema, summary: "核本人原分群操作最小收据" }
} as const;

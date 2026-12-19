/** 接收方只读明确交接的快照与原字节，不借目标客户取得源线索或其全部历史。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmFileIdSchema, CrmAttachmentContentSchema } from "./attachment-contracts";
import { CrmLeadRecordHistoryPageSchema, CrmLeadRecordQuerySchema } from "./lead-record-contracts";
const params = z.object({ customerId: CrmIdSchema }).strict();
const base = "customers/:customerId/lead-records";
const common = { method: "POST", purpose: "business", startsNewBusiness: false, params } as const;
export const CRM_LEAD_RECORD_HTTP = {
  leadRecordActivities: { ...common, path: `${base}/activities/query`, resource: "activity", permission: "read",
    body: CrmLeadRecordQuerySchema, response: CrmLeadRecordHistoryPageSchema, summary: "读取明确交接到当前客户的原活动快照" },
  leadRecordAttachments: { ...common, path: `${base}/attachments/query`, resource: "attachment", permission: "read",
    body: CrmLeadRecordQuerySchema, response: CrmLeadRecordHistoryPageSchema, summary: "读取明确交接到当前客户的原附件清单" },
  leadRecordContent: { ...common, path: `${base}/attachments/:fileId/content`, resource: "attachment", permission: "download",
    params: params.extend({ fileId: CrmFileIdSchema }), response: CrmAttachmentContentSchema, summary: "按当前客户及交接引用读取原附件内容" },
  leadRecordDownload: { ...common, path: `${base}/attachments/:fileId/download`, resource: "attachment", permission: "download",
    params: params.extend({ fileId: CrmFileIdSchema }), binaryResponse: true, summary: "按当前客户及交接引用下载原附件字节" }
} as const;

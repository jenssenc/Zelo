/** 原线索派发与最小收据同源；发送另核显式权限，结果读取不恢复派发资格。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmOutreachDispatchOptionsSchema, CrmOutreachDeliveryLookupSchema } from "./outreach-delivery-contracts";
import { DispatchCrmLeadOutreachSchema, CrmLeadOutreachDeliveryReceiptSchema, CrmLeadOutreachDeliveryReceiptLookupSchema } from "./lead-outreach-delivery-contracts";
const lead = z.object({ leadId: CrmIdSchema }).strict(), intent = lead.extend({ intentId: CrmIdSchema }).strict();
const base = { resource: "outreach", purpose: "business", startsNewBusiness: false } as const;
export const CRM_LEAD_OUTREACH_DELIVERY_HTTP = {
  leadOutreachDispatchOptions: { ...base, method: "GET", path: "leads/:leadId/outreach-dispatch/options", permission: "read", params: lead,
    summary: "读取本人线索派发的实际通道、共享频控和当前CRM时区", response: CrmOutreachDispatchOptionsSchema },
  leadOutreachDeliveryRead: { ...base, method: "GET", path: "leads/:leadId/outreach/:intentId/delivery", permission: "read", purpose: "original_receipt", params: intent,
    summary: "读取原线索派发围栏及运输证据，不重新发送", response: CrmOutreachDeliveryLookupSchema },
  leadOutreachDispatch: { ...base, method: "POST", path: "leads/:leadId/outreach/:intentId/dispatch", permission: "send", params: intent, body: DispatchCrmLeadOutreachSchema,
    summary: "在原批准、当前线索资格及共享频控内派发固定内容", response: CrmLeadOutreachDeliveryReceiptSchema },
  leadOutreachDeliveryReceipt: { ...base, method: "GET", path: "leads/:leadId/outreach-dispatch-operations/:operationId", permission: "read", purpose: "original_receipt",
    params: lead.extend({ operationId: CrmIdSchema }).strict(), summary: "核对本人原线索派发键的最小收据", response: CrmLeadOutreachDeliveryReceiptLookupSchema }
} as const;

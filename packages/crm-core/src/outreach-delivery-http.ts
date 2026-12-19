/** 触达控制/发送/原结果政策与唯一schema同源；发送只办理已批准意图。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmOutreachRelationSchema } from "./outreach-contracts";
import { CrmOutreachControlsViewSchema, SaveCrmOutreachControlsSchema, CrmOutreachControlsReceiptSchema,
  CrmOutreachControlsReceiptLookupSchema, CrmOutreachDispatchOptionsSchema, DispatchCrmOutreachSchema,
  CrmOutreachDeliveryReceiptSchema, CrmOutreachDeliveryReceiptLookupSchema, CrmOutreachDeliveryLookupSchema } from "./outreach-delivery-contracts";
const base = { resource: "outreach", purpose: "business", startsNewBusiness: false } as const;
const customer = z.object({ customerId: CrmIdSchema }).strict(), intent = customer.extend({ intentId: CrmIdSchema }).strict();
export const CRM_OUTREACH_DELIVERY_HTTP = {
  outreachControls: { ...base, method: "GET", path: "outreach-controls", permission: "read", summary: "读取CRM总停发、当前时区与跨规则频控", response: CrmOutreachControlsViewSchema },
  outreachControlsSave: { ...base, method: "POST", path: "outreach-controls", permission: "configure", summary: "由当前租户治理人保存总停发、频控和安静时段",
    body: SaveCrmOutreachControlsSchema, response: CrmOutreachControlsReceiptSchema },
  outreachControlsReceipt: { ...base, method: "GET", path: "outreach-control-operations/:operationId", permission: "read", purpose: "original_receipt",
    summary: "读取本人触达控制原操作", params: z.object({ operationId: CrmIdSchema }).strict(), response: CrmOutreachControlsReceiptLookupSchema },
  outreachDispatchOptions: { ...base, method: "POST", path: "customers/:customerId/outreach-dispatch/options", permission: "read", params: customer,
    body: CrmOutreachRelationSchema, summary: "读取本人触达通道与当前限制，配置可用不授发送权", response: CrmOutreachDispatchOptionsSchema },
  outreachDeliveryRead: { ...base, method: "POST", path: "customers/:customerId/outreach/:intentId/delivery/read", permission: "read", purpose: "original_receipt",
    params: intent, body: CrmOutreachRelationSchema, summary: "读取原外发围栏及可信运输结果，SMTP受理不表示送达", response: CrmOutreachDeliveryLookupSchema },
  outreachDispatch: { ...base, method: "POST", path: "customers/:customerId/outreach/:intentId/dispatch", permission: "send", params: intent,
    summary: "核原批准及当前频控后派发一次固定内容", body: DispatchCrmOutreachSchema, response: CrmOutreachDeliveryReceiptSchema },
  outreachDeliveryReceipt: { ...base, method: "POST", path: "customers/:customerId/outreach-delivery-operations/:operationId/read", permission: "read", purpose: "original_receipt",
    params: customer.extend({ operationId: CrmIdSchema }).strict(), body: CrmOutreachRelationSchema,
    summary: "核对本人原派发请求，不换键、账户或通道重发", response: CrmOutreachDeliveryReceiptLookupSchema }
} as const;

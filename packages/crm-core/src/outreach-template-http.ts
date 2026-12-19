/** 模板授权使用原CRM身份、对象范围和动作政策；准备自动批准意图不表示消息已派发。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmOutreachRelationSchema } from "./outreach-contracts";
import { CreateCrmOutreachTemplateSchema, PreviewCrmOutreachTemplateSchema, CrmOutreachTemplatePreviewSchema,
  DecideCrmOutreachTemplateSchema, UseCrmOutreachTemplateSchema, CrmOutreachTemplateQuerySchema,
  CrmOutreachTemplatePageSchema, CrmOutreachTemplateDetailSchema, CrmOutreachTemplateReceiptSchema,
  CrmOutreachTemplateReceiptLookupSchema } from "./outreach-template-contracts";
const base = { resource: "outreach-template", purpose: "business", startsNewBusiness: false } as const;
const customer = z.object({ customerId: CrmIdSchema }).strict();
const template = customer.extend({ authorizationId: CrmIdSchema }).strict();
export const CRM_OUTREACH_TEMPLATE_HTTP = {
  outreachTemplatePreview: { ...base, method: "POST", path: "customers/:customerId/outreach-templates/preview", permission: "create", params: customer,
    summary: "预览固定本人关系的受限模板变量与触达授权边界", body: PreviewCrmOutreachTemplateSchema, response: CrmOutreachTemplatePreviewSchema },
  outreachTemplateQuery: { ...base, method: "POST", path: "customers/:customerId/outreach-templates/query", permission: "read", params: customer,
    summary: "分页读取本人关系的原触达模板与授权", body: CrmOutreachTemplateQuerySchema, response: CrmOutreachTemplatePageSchema },
  outreachTemplateCreate: { ...base, method: "POST", path: "customers/:customerId/outreach-templates", permission: "create", params: customer,
    summary: "保存固定范围、正文、有效期与额度的模板草稿", body: CreateCrmOutreachTemplateSchema, response: CrmOutreachTemplateReceiptSchema },
  outreachTemplateRead: { ...base, method: "POST", path: "customers/:customerId/outreach-templates/:authorizationId/read", permission: "read", params: template,
    purpose: "original_receipt", summary: "读取原模板版本、授权和不可释放的总额度占用", body: CrmOutreachRelationSchema, response: CrmOutreachTemplateDetailSchema },
  outreachTemplatePublish: { ...base, method: "POST", path: "customers/:customerId/outreach-templates/:authorizationId/publish", permission: "publish", params: template,
    summary: "明确发布不可变模板，自动模式另核原批准与发送资格", body: DecideCrmOutreachTemplateSchema, response: CrmOutreachTemplateReceiptSchema },
  outreachTemplateRevoke: { ...base, method: "POST", path: "customers/:customerId/outreach-templates/:authorizationId/revoke", permission: "revoke", params: template,
    purpose: "original_receipt", summary: "撤回原有界授权，保留已准备或跨派发围栏的事实", body: DecideCrmOutreachTemplateSchema, response: CrmOutreachTemplateReceiptSchema },
  outreachTemplateUse: { ...base, method: "POST", path: "customers/:customerId/outreach-templates/:authorizationId/prepare", permission: "use", params: template,
    summary: "沿原授权准备同一意图账中的固定内容；自动模式不再逐条审批", body: UseCrmOutreachTemplateSchema, response: CrmOutreachTemplateReceiptSchema },
  outreachTemplateReceipt: { ...base, method: "POST", path: "customers/:customerId/outreach-template-operations/:operationId/read", permission: "read", purpose: "original_receipt",
    params: customer.extend({ operationId: CrmIdSchema }).strict(), body: CrmOutreachRelationSchema,
    summary: "核对本人原模板或准备操作的最小收据", response: CrmOutreachTemplateReceiptLookupSchema }
} as const;

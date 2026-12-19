/** 线索模板HTTP与Nest/OpenAPI同源；固定授权只准备原意图，发送另核原通道和频控。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CreateCrmLeadOutreachTemplateSchema, PreviewCrmLeadOutreachTemplateSchema, CrmLeadOutreachTemplatePreviewSchema,
  DecideCrmLeadOutreachTemplateSchema, UseCrmLeadOutreachTemplateSchema, CrmLeadOutreachTemplateQuerySchema,
  CrmLeadOutreachTemplatePageSchema, CrmLeadOutreachTemplateDetailSchema, CrmLeadOutreachTemplateReceiptSchema,
  CrmLeadOutreachTemplateReceiptLookupSchema } from "./lead-outreach-template-contracts";
const base = { resource: "outreach-template", purpose: "business", startsNewBusiness: false } as const;
const lead = z.object({ leadId: CrmIdSchema }).strict(), template = lead.extend({ authorizationId: CrmIdSchema }).strict();
const scope = z.object({}).strict();
export const CRM_LEAD_OUTREACH_TEMPLATE_HTTP = {
  leadOutreachTemplatePreview: { ...base, method: "POST", path: "leads/:leadId/outreach-templates/preview", permission: "create", params: lead,
    summary: "预览固定本人线索的获权变量及触达授权边界", body: PreviewCrmLeadOutreachTemplateSchema, response: CrmLeadOutreachTemplatePreviewSchema },
  leadOutreachTemplateQuery: { ...base, method: "POST", path: "leads/:leadId/outreach-templates/query", permission: "read", params: lead,
    summary: "分页读取本人线索原触达模板和授权", body: CrmLeadOutreachTemplateQuerySchema, response: CrmLeadOutreachTemplatePageSchema },
  leadOutreachTemplateCreate: { ...base, method: "POST", path: "leads/:leadId/outreach-templates", permission: "create", params: lead,
    summary: "保存固定线索、邮箱、正文、期限及额度的模板草稿", body: CreateCrmLeadOutreachTemplateSchema, response: CrmLeadOutreachTemplateReceiptSchema },
  leadOutreachTemplateRead: { ...base, method: "POST", path: "leads/:leadId/outreach-templates/:authorizationId/read", permission: "read", params: template,
    purpose: "original_receipt", summary: "读取原线索模板版本与已占用额度", body: scope, response: CrmLeadOutreachTemplateDetailSchema },
  leadOutreachTemplatePublish: { ...base, method: "POST", path: "leads/:leadId/outreach-templates/:authorizationId/publish", permission: "publish", params: template,
    summary: "明确发布原线索模板，自动模式另核批准与发送资格", body: DecideCrmLeadOutreachTemplateSchema, response: CrmLeadOutreachTemplateReceiptSchema },
  leadOutreachTemplateRevoke: { ...base, method: "POST", path: "leads/:leadId/outreach-templates/:authorizationId/revoke", permission: "revoke", params: template,
    purpose: "original_receipt", summary: "撤回原线索模板授权，保留已准备和派发事实", body: DecideCrmLeadOutreachTemplateSchema, response: CrmLeadOutreachTemplateReceiptSchema },
  leadOutreachTemplateUse: { ...base, method: "POST", path: "leads/:leadId/outreach-templates/:authorizationId/prepare", permission: "use", params: template,
    summary: "沿原线索模板授权准备同一意图账内的固定内容", body: UseCrmLeadOutreachTemplateSchema, response: CrmLeadOutreachTemplateReceiptSchema },
  leadOutreachTemplateReceipt: { ...base, method: "POST", path: "leads/:leadId/outreach-template-operations/:operationId/read", permission: "read", purpose: "original_receipt",
    params: lead.extend({ operationId: CrmIdSchema }).strict(), body: scope,
    summary: "核对本人原线索模板操作的最小收据", response: CrmLeadOutreachTemplateReceiptLookupSchema }
} as const;

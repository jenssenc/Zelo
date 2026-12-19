/** 公共触达规则HTTP沿原CRM获权关系及最小收据；不暴露全租户队列推进或另一个调度器。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmOutreachRelationSchema } from "./outreach-contracts";
import { PublishCrmOutreachRuleSchema, StopCrmOutreachRuleSchema, CrmOutreachPublicRuleIdSchema,
  CrmOutreachRuleQuerySchema, CrmOutreachRulePageSchema, CrmOutreachRuleViewSchema,
  CrmOutreachRuleReceiptSchema, CrmOutreachRuleReceiptLookupSchema } from "./outreach-automation-contracts";
const customer = z.object({ customerId: CrmIdSchema }).strict(), rule = customer.extend({ ruleId: CrmOutreachPublicRuleIdSchema }).strict();
const base = { resource: "automation", purpose: "original_receipt", startsNewBusiness: false } as const;
export const CRM_OUTREACH_AUTOMATION_HTTP = {
  outreachRulePublish: { ...base, method: "POST", path: "customers/:customerId/outreach-rules", permission: "publish", purpose: "business",
    params: customer, body: PublishCrmOutreachRuleSchema, response: CrmOutreachRuleReceiptSchema,
    summary: "以原键发布当前本人模板的公共定时规则，预留唯一期间归属" },
  outreachRuleQuery: { ...base, method: "POST", path: "customers/:customerId/outreach-rules/query", permission: "read",
    params: customer, body: CrmOutreachRuleQuerySchema, response: CrmOutreachRulePageSchema,
    summary: "分页读取当前本人关系的原公共触达规则和有限委托" },
  outreachRuleRead: { ...base, method: "POST", path: "customers/:customerId/outreach-rules/:ruleId/read", permission: "read",
    params: rule, body: CrmOutreachRelationSchema, response: CrmOutreachRuleViewSchema,
    summary: "读取本人原规则来源状态与有限委托，成功登记不表示邮件送达" },
  outreachRuleStop: { ...base, method: "POST", path: "customers/:customerId/outreach-rules/:ruleId/stop", permission: "publish",
    params: rule, body: StopCrmOutreachRuleSchema, response: CrmOutreachRuleReceiptSchema,
    summary: "持久停用本人原规则及后继派发，保留已跨围栏的原结果" },
  outreachRuleReceipt: { ...base, method: "POST", path: "customers/:customerId/outreach-rule-operations/:operationId/read", permission: "read",
    params: customer.extend({ operationId: CrmIdSchema }).strict(), body: CrmOutreachRelationSchema, response: CrmOutreachRuleReceiptLookupSchema,
    summary: "仅核本人公共触达规则原操作，不重新发布或派发" }
} as const;

/** 线索有限序列只公开本人排期/控制和原收据；后台消费沿原Worker，不接受自造执行身份。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { ScheduleCrmLeadOutreachSchema, ControlCrmLeadOutreachRunSchema, CrmLeadOutreachRunQuerySchema,
  CrmLeadOutreachRunPageSchema, CrmLeadOutreachRunViewSchema } from "./lead-outreach-run-contracts";
import { CrmOutreachRunReceiptSchema, CrmOutreachRunReceiptLookupSchema } from "./outreach-run-contracts";
const lead = z.object({ leadId: CrmIdSchema }).strict(), run = lead.extend({ runId: CrmIdSchema }).strict(), empty = z.object({}).strict();
const base = { resource: "outreach-run", purpose: "business", startsNewBusiness: false, method: "POST" } as const;
export const CRM_LEAD_OUTREACH_RUN_HTTP = {
  leadOutreachRunSchedule: { ...base, path: "leads/:leadId/outreach-templates/:authorizationId/schedule", permission: "schedule",
    params: lead.extend({ authorizationId: CrmIdSchema }).strict(), body: ScheduleCrmLeadOutreachSchema, response: CrmOutreachRunReceiptSchema,
    summary: "明确委托本人原线索模板的有限序列；缺实际通道不启动" },
  leadOutreachRunQuery: { ...base, path: "leads/:leadId/outreach-runs/query", permission: "read", params: lead,
    body: CrmLeadOutreachRunQuerySchema, response: CrmLeadOutreachRunPageSchema, summary: "分页读取本人线索序列及实际Worker状态" },
  leadOutreachRunRead: { ...base, path: "leads/:leadId/outreach-runs/:runId/read", permission: "read", purpose: "original_receipt",
    params: run, body: empty, response: CrmLeadOutreachRunViewSchema, summary: "读取本人原线索序列与派发事实" },
  leadOutreachRunPause: { ...base, path: "leads/:leadId/outreach-runs/:runId/pause", permission: "control", purpose: "original_receipt",
    params: run, body: ControlCrmLeadOutreachRunSchema, response: CrmOutreachRunReceiptSchema, summary: "持久暂停原序列，不抹除已派发结果" },
  leadOutreachRunResume: { ...base, path: "leads/:leadId/outreach-runs/:runId/resume", permission: "control", params: run,
    body: ControlCrmLeadOutreachRunSchema, response: CrmOutreachRunReceiptSchema, summary: "重核本人原授权及新排期继续，不补发积压" },
  leadOutreachRunStop: { ...base, path: "leads/:leadId/outreach-runs/:runId/stop", permission: "control", purpose: "original_receipt",
    params: run, body: ControlCrmLeadOutreachRunSchema, response: CrmOutreachRunReceiptSchema, summary: "持久终止本人原线索序列，保留原结果核对" },
  leadOutreachRunReconcile: { ...base, path: "leads/:leadId/outreach-runs/:runId/reconcile", permission: "control", purpose: "original_receipt",
    params: run, body: ControlCrmLeadOutreachRunSchema, response: CrmOutreachRunReceiptSchema, summary: "只核原派发围栏，unknown不能重派" },
  leadOutreachRunReceipt: { ...base, path: "leads/:leadId/outreach-run-operations/:operationId/read", permission: "read", purpose: "original_receipt",
    params: lead.extend({ operationId: CrmIdSchema }).strict(), body: empty, response: CrmOutreachRunReceiptLookupSchema,
    summary: "读取本人有限线索序列原操作的最小收据" }
} as const;

/** 维护HTTP只开放当前获权管理、预览及原收据；后台执行须原公共围栏，页面不能直接派发。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CreateCrmMaintenanceSchema, UpdateCrmMaintenanceSchema, PublishCrmMaintenanceSchema, DisableCrmMaintenanceSchema, CrmMaintenanceQuerySchema,
  CrmMaintenancePageSchema, CrmMaintenanceReadSchema, CrmMaintenanceInputSchema, CrmMaintenancePreviewSchema, CrmMaintenanceReceiptSchema,
  CrmMaintenanceReceiptLookupSchema, CrmMaintenanceTriggerQuerySchema, CrmMaintenanceTriggerPageSchema, SaveCrmMaintenanceDueDateSchema,
  RevokeCrmMaintenanceDueDateSchema, CrmMaintenanceDueDateListSchema, CrmMaintenanceDueDateReceiptSchema, CrmMaintenanceDueDateReceiptLookupSchema,
  CrmMaintenanceDueDateHistorySchema } from "./maintenance-contracts";
import { CrmMaintenanceOptionsSchema, CrmMaintenanceOutreachOptionsSchema } from "./maintenance-contracts";
import { TakeoverCrmMaintenanceSchema, PreviewCrmMaintenanceResumeSchema, ResumeCrmMaintenanceSchema,
  CrmMaintenanceResumePreviewSchema, CrmMaintenanceTakeoverHistorySchema } from "./maintenance-contracts";
const base = { method: "POST", resource: "maintenance", purpose: "business", startsNewBusiness: false } as const;
const params = z.object({ recipeId: CrmIdSchema }).strict(), empty = z.object({}).strict();
const date = { ...base, resource: "maintenance-date" }, customer = z.object({ customerId: CrmIdSchema }).strict();
const dateParams = customer.extend({ dueDateId: CrmIdSchema });
export const CRM_MAINTENANCE_HTTP = {
  maintenanceOptions: { ...base, path: "maintenance/options", permission: "manage", body: empty, response: CrmMaintenanceOptionsSchema, summary: "读取维护配置可选来源与当前销售阶段" },
  maintenanceOutreachOptions: { ...base, path: "maintenance/outreach-options", permission: "manage", body: empty, response: CrmMaintenanceOutreachOptionsSchema, summary: "读取当前本人逐关系可用的已发布触达授权" },
  maintenanceQuery: { ...base, path: "maintenance/query", permission: "read", body: CrmMaintenanceQuerySchema, response: CrmMaintenancePageSchema, summary: "读取本人客户维护配方与实际执行状态" },
  maintenanceRead: { ...base, path: "maintenance/:recipeId/read", permission: "read", params, body: empty, response: CrmMaintenanceReadSchema, summary: "读取本人维护配方与不可变发布" },
  maintenancePreview: { ...base, path: "maintenance/preview", permission: "manage", body: CrmMaintenanceInputSchema, response: CrmMaintenancePreviewSchema, summary: "按当前原事实预览维护触发，欢迎仅处理未来事件" },
  maintenanceCreate: { ...base, path: "maintenance", permission: "manage", body: CreateCrmMaintenanceSchema, response: CrmMaintenanceReceiptSchema, summary: "保存受控维护配方草稿" },
  maintenanceUpdate: { ...base, path: "maintenance/:recipeId/update", permission: "manage", params, body: UpdateCrmMaintenanceSchema, response: CrmMaintenanceReceiptSchema, summary: "按修订修改已停用的维护草稿" },
  maintenancePublish: { ...base, path: "maintenance/:recipeId/publish", permission: "publish", params, body: PublishCrmMaintenanceSchema, response: CrmMaintenanceReceiptSchema, summary: "发布原事件或每日维护触发委托" },
  maintenanceDisable: { ...base, path: "maintenance/:recipeId/disable", permission: "publish", purpose: "original_receipt", params, body: DisableCrmMaintenanceSchema,
    response: CrmMaintenanceReceiptSchema, summary: "停用原维护配方，保留原触发与执行结果" },
  maintenanceTakeover: { ...base, resource: "automation", path: "maintenance/:recipeId/takeover", permission: "takeover", purpose: "original_receipt", params,
    body: TakeoverCrmMaintenanceSchema, response: CrmMaintenanceReceiptSchema, summary: "本人接管原维护发布范围并持久暂停其后继" },
  maintenanceResumePreview: { ...base, resource: "automation", path: "maintenance/:recipeId/resume-preview", permission: "takeover", params,
    body: PreviewCrmMaintenanceResumeSchema, response: CrmMaintenanceResumePreviewSchema, summary: "恢复前核当前授权、候选及规则并保存短期预览摘要" },
  maintenanceResume: { ...base, resource: "automation", path: "maintenance/:recipeId/resume", permission: "takeover", params,
    body: ResumeCrmMaintenanceSchema, response: CrmMaintenanceReceiptSchema, summary: "按原恢复预览和当前发布资格建立新的未来维护委托" },
  maintenanceTakeovers: { ...base, resource: "automation", path: "maintenance/:recipeId/takeovers/query", permission: "read", purpose: "original_receipt", params,
    body: CrmMaintenanceQuerySchema, response: CrmMaintenanceTakeoverHistorySchema, summary: "按原范围及当前字段权读取本人接管与明确恢复历史" },
  maintenanceTriggers: { ...base, path: "maintenance/:recipeId/triggers/query", permission: "read", params, body: CrmMaintenanceTriggerQuerySchema,
    response: CrmMaintenanceTriggerPageSchema, summary: "核当前客户与来源权限后读取维护触发" },
  maintenanceReceipt: { ...base, path: "maintenance-operations/:operationId/read", permission: "read", purpose: "original_receipt", params: z.object({ operationId: CrmIdSchema }).strict(),
    body: empty, response: CrmMaintenanceReceiptLookupSchema, summary: "读取本人原维护操作最小收据" },
  maintenanceDates: { ...date, path: "customers/:customerId/maintenance-dates/query", permission: "read", params: customer, body: empty,
    response: CrmMaintenanceDueDateListSchema, summary: "读取本人客户有来源的到期依据" },
  maintenanceDateCreate: { ...date, path: "customers/:customerId/maintenance-dates", permission: "manage", params: customer, body: SaveCrmMaintenanceDueDateSchema,
    response: CrmMaintenanceDueDateReceiptSchema, summary: "保存本人客户有审计的人工到期依据" },
  maintenanceDateUpdate: { ...date, path: "customers/:customerId/maintenance-dates/:dueDateId/update", permission: "manage", params: dateParams, body: SaveCrmMaintenanceDueDateSchema,
    response: CrmMaintenanceDueDateReceiptSchema, summary: "纠正原到期依据并保留原日期修订" },
  maintenanceDateRevoke: { ...date, path: "customers/:customerId/maintenance-dates/:dueDateId/revoke", permission: "manage", purpose: "original_receipt", params: dateParams,
    body: RevokeCrmMaintenanceDueDateSchema, response: CrmMaintenanceDueDateReceiptSchema, summary: "撤销原到期依据，不重写已形成触发" },
  maintenanceDateReceipt: { ...date, path: "maintenance-date-operations/:operationId/read", permission: "read", purpose: "original_receipt", params: z.object({ operationId: CrmIdSchema }).strict(),
    body: empty, response: CrmMaintenanceDueDateReceiptLookupSchema, summary: "核当前本人客户后读取原到期操作收据" },
  maintenanceDateHistory: { ...date, path: "customers/:customerId/maintenance-dates/:dueDateId/history/query", permission: "read", params: dateParams,
    body: CrmMaintenanceQuerySchema, response: CrmMaintenanceDueDateHistorySchema, summary: "读取有来源到期依据的原修订与纠正理由" }
} as const;

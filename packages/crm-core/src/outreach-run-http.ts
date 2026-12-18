/** 有限委托只登记CRM本人的实际动作，后台推进不暴露全租户HTTP；所有原操作沿同源最小收据核对。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmOutreachRelationSchema } from "./outreach-contracts";
import { ScheduleCrmOutreachSchema,ControlCrmOutreachRunSchema,CrmOutreachRunQuerySchema,CrmOutreachRunPageSchema,
  CrmOutreachRunViewSchema,CrmOutreachRunReceiptSchema,CrmOutreachRunReceiptLookupSchema } from "./outreach-run-contracts";
const customer=z.object({customerId:CrmIdSchema}).strict();
const run=customer.extend({runId:CrmIdSchema}).strict();
const base={resource:"outreach-run",purpose:"business",startsNewBusiness:false} as const;
export const CRM_OUTREACH_RUN_HTTP={
  outreachRunSchedule:{...base,method:"POST",path:"customers/:customerId/outreach-templates/:authorizationId/schedule",permission:"schedule",
    params:customer.extend({authorizationId:CrmIdSchema}).strict(),body:ScheduleCrmOutreachSchema,response:CrmOutreachRunReceiptSchema,
    summary:"明确委托原模板的有限触达；缺实际通道不启动"},
  outreachRunQuery:{...base,method:"POST",path:"customers/:customerId/outreach-runs/query",permission:"read",params:customer,
    body:CrmOutreachRunQuerySchema,response:CrmOutreachRunPageSchema,summary:"分页读取本人关系的有限触达及实际Worker状态"},
  outreachRunRead:{...base,method:"POST",path:"customers/:customerId/outreach-runs/:runId/read",permission:"read",purpose:"original_receipt",
    params:run,body:CrmOutreachRelationSchema,response:CrmOutreachRunViewSchema,summary:"读取原有限触达步骤与真实派发状态"},
  outreachRunPause:{...base,method:"POST",path:"customers/:customerId/outreach-runs/:runId/pause",permission:"control",purpose:"original_receipt",
    params:run,body:ControlCrmOutreachRunSchema,response:CrmOutreachRunReceiptSchema,summary:"持久暂停原委托，已跨围栏的运输继续核原结果"},
  outreachRunResume:{...base,method:"POST",path:"customers/:customerId/outreach-runs/:runId/resume",permission:"control",
    params:run,body:ControlCrmOutreachRunSchema,response:CrmOutreachRunReceiptSchema,summary:"重验原授权并明确新时间继续，不补发过期积压"},
  outreachRunStop:{...base,method:"POST",path:"customers/:customerId/outreach-runs/:runId/stop",permission:"control",purpose:"original_receipt",
    params:run,body:ControlCrmOutreachRunSchema,response:CrmOutreachRunReceiptSchema,summary:"终止本人原委托，保留原键、意图及已派发事实"},
  outreachRunReconcile:{...base,method:"POST",path:"customers/:customerId/outreach-runs/:runId/reconcile",permission:"control",purpose:"original_receipt",
    params:run,body:ControlCrmOutreachRunSchema,response:CrmOutreachRunReceiptSchema,summary:"只核原派发事实；unknown不重发，已受理后仍须显式继续"},
  outreachRunReceipt:{...base,method:"POST",path:"customers/:customerId/outreach-run-operations/:operationId/read",permission:"read",purpose:"original_receipt",
    params:customer.extend({operationId:CrmIdSchema}).strict(),body:CrmOutreachRelationSchema,response:CrmOutreachRunReceiptLookupSchema,
    summary:"读取本人有限委托原操作的最小结果"}
} as const;

/** 人类管理发现排期；原查询核对只读原提供者结果，不提供新搜索或任意网络入口。 */
import { z } from "zod";
import { CrmIdSchema } from "./contracts";
import { CrmAcquisitionReceiptSchema } from "./acquisition-contracts";
import { ScheduleCrmDiscoverySchema, ControlCrmDiscoverySchema, CrmDiscoveryViewSchema, CrmDiscoveryOptionsSchema } from "./acquisition-discovery-contracts";
const plan = z.object({ planId: CrmIdSchema }).strict();
const run = plan.extend({ discoveryId: CrmIdSchema }).strict();
const read = { resource: "acquisition", permission: "read", purpose: "original_receipt", startsNewBusiness: false } as const;
const write = { resource: "acquisition", purpose: "business", startsNewBusiness: false, response: CrmAcquisitionReceiptSchema } as const;
export const CRM_ACQUISITION_DISCOVERY_HTTP = {
  acquisitionDiscoveryRead: { ...read, method: "GET", path: "acquisition/plans/:planId/discovery", params: plan, response: CrmDiscoveryViewSchema,
    summary: "读取本人计划的最新发现排期及原查询状态，不释放游标或来源凭据" },
  acquisitionDiscoveryRunRead: { ...read, method: "GET", path: "acquisition/plans/:planId/discoveries/:discoveryId", params: run, response: CrmDiscoveryViewSchema,
    summary: "读取原发现委托、累计额度及未决结果" },
  acquisitionDiscoveryOptions: { ...read, purpose: "business", method: "GET", path: "acquisition/plans/:planId/discovery-options", params: plan,
    response: CrmDiscoveryOptionsSchema, summary: "按当前原服务连接读取实际可用发现来源" },
  acquisitionDiscoverySchedule: { ...write, permission: "discover", method: "POST", path: "acquisition/plans/:planId/discovery", params: plan,
    body: ScheduleCrmDiscoverySchema, summary: "明确委托当前来源按冻结客群执行有限查询" },
  acquisitionDiscoveryControl: { ...write, permission: "control", method: "POST", path: "acquisition/plans/:planId/discoveries/:discoveryId/control", params: run,
    body: ControlCrmDiscoverySchema, summary: "暂停、停止或明确继续原发现委托；未知查询不能放弃或重发" },
  acquisitionDiscoveryReconcile: { ...read, method: "POST", path: "acquisition/plans/:planId/discoveries/:discoveryId/reconcile", params: run,
    body: z.object({ queryId: CrmIdSchema }).strict(), response: CrmDiscoveryViewSchema, summary: "只核原未决查询的提供者结果，不重新搜索" }
} as const;

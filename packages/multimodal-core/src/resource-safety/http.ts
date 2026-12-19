/** 安全维护HTTP合同由中心纳入原注册、Guard及OpenAPI；安全核对是只读，不能直接提交调度。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { TransportHistoryQuery } from "../transport-resources/contracts";
import { DecideSafetyRecord, SaveSafetyRecord, SafetyGate, SafetyImpactLookup, SafetyPage, SafetyQuery, SafetyReadinessQuery, SafetyReceiptSchema, SafetyRecordSchema } from "./contracts";
import type { MultimodalResourceSafetyService } from "./service";
const record = z.object({ recordId: z.string().uuid() }).strict(), resource = z.object({ resourceId: z.string().uuid() }).strict();
const business = { purpose: "business", startsNewBusiness: false } as const;
const semantic = "同一原事务核当前企业成员、岗位与数据范围。公共资源另核完整范围和公共管理权限。安全限制只由真实复核解除，期限结束不证明已恢复。";
export const MULTIMODAL_RESOURCE_SAFETY_HTTP = {
  safetyPage: { ...business, method: "GET", path: "resource-safety-pages", permission: "resource-safety:read", summary: "查询当前受权安全维护资料", query: SafetyQuery, response: SafetyPage },
  safetyGet: { ...business, method: "GET", path: "resource-safety/:recordId", permission: "resource-safety:read", summary: "读取安全资料原事实", params: record, response: SafetyRecordSchema },
  safetyHistory: { ...business, method: "GET", path: "resource-safety/:recordId/versions", permission: "resource-safety:read", summary: "读取安全资料不可覆盖的版本历史", params: record, query: TransportHistoryQuery, response: SafetyPage },
  safetySave: { ...business, method: "POST", path: "resource-safety", permission: "resource-safety:manage", summary: "保存检查、维修、工作或场站安全草稿", body: SaveSafetyRecord.describe(semantic), response: SafetyReceiptSchema },
  safetyDecide: { ...business, method: "POST", path: "resource-safety/:recordId/actions", permission: "resource-safety:manage", summary: "启用计划、记录检查及维修执行事实", params: record,
    body: DecideSafetyRecord.extend({ action: z.enum(["activate", "record", "retire", "delete_draft", "start", "complete"]) }).describe(semantic), response: SafetyReceiptSchema },
  safetyReview: { ...business, method: "POST", path: "resource-safety/:recordId/review", permission: "resource-safety:review", summary: "凭真实复核检查恢复资源或解除明确限制", params: record,
    body: DecideSafetyRecord.extend({ action: z.enum(["review", "release"]) }).describe(semantic), response: SafetyReceiptSchema },
  safetyReadiness: { ...business, method: "POST", path: "transport-resources/:resourceId/safety-check", permission: "resource-safety:read", summary: "按原版本事实核安全限制，不提交调度", params: resource, body: SafetyReadinessQuery, response: SafetyGate },
  safetyImpacts: { ...business, method: "GET", path: "transport-resources/:resourceId/safety-impacts", permission: "resource-safety:read", summary: "读取安全限制所影响的原运输任务或真实未接入状态", params: resource, response: SafetyImpactLookup }
} as const;
function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key] as string)) query[key] = Number(query[key]);
  return query;
}
export function createResourceSafetyHttpHandlers(service: MultimodalResourceSafetyService) {
  return {
    safetyPage: (principal: CorePrincipal, query: unknown) => service.page(principal, paging(query)),
    safetyGet: (principal: CorePrincipal, params: unknown) => service.get(principal, record.parse(params).recordId),
    safetyHistory: (principal: CorePrincipal, params: unknown, query: unknown) => service.history(principal, record.parse(params).recordId, paging(query)),
    safetySave: (principal: CorePrincipal, body: unknown) => service.save(principal, body),
    safetyDecide: (principal: CorePrincipal, params: unknown, body: unknown) => service.decide(principal, record.parse(params).recordId, MULTIMODAL_RESOURCE_SAFETY_HTTP.safetyDecide.body.parse(body)),
    safetyReview: (principal: CorePrincipal, params: unknown, body: unknown) => service.decide(principal, record.parse(params).recordId, MULTIMODAL_RESOURCE_SAFETY_HTTP.safetyReview.body.parse(body)),
    safetyReadiness: (principal: CorePrincipal, params: unknown, body: unknown) => service.readiness(principal, resource.parse(params).resourceId, body),
    safetyImpacts: (principal: CorePrincipal, params: unknown) => service.impacts(principal, resource.parse(params).resourceId)
  };
}

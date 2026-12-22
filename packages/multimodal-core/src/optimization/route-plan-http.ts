/** 只准备原计划输入和关联原结果；实际计划保存与逐合同确认继续原HTTP。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AdoptRoutePlan, LinkRoutePlan, PrepareRoutePlan, RoutePlanLink, RoutePlanLinks, RoutePlanPreparation, RoutePlanReceipt } from "./route-plan-contracts";
import type { MultimodalRoutePlanService } from "./route-plan-service";
const params = z.object({ enterpriseId: z.string().uuid(), id: z.string().uuid() }).strict(), base = { purpose: "business", startsNewBusiness: false, params } as const;
export const MULTIMODAL_ROUTE_PLAN_HTTP = {
  routePlanPrepare: { ...base, method: "POST", path: "enterprises/:enterpriseId/route-search/:id/plan-prepare", body: PrepareRoutePlan, response: RoutePlanPreparation, permission: "optimization:adopt", summary: "从当前候选准备原计划草稿输入" },
  routePlanLink: { ...base, method: "POST", path: "enterprises/:enterpriseId/route-search/:id/plan-links", body: LinkRoutePlan, response: RoutePlanReceipt, permission: "optimization:adopt", summary: "关联原计划草稿保存收据，不计采用" },
  routePlanLinks: { ...base, method: "GET", path: "enterprises/:enterpriseId/route-search/:id/plan-links", response: RoutePlanLinks, permission: "optimization:read", summary: "读取原观察的计划与采用关联" },
  routePlanGet: { ...base, method: "GET", path: "enterprises/:enterpriseId/route-plans/:id", response: RoutePlanLink, permission: "optimization:read", summary: "读取原候选计划关联" },
  routePlanAdopt: { ...base, method: "POST", path: "enterprises/:enterpriseId/route-plans/:id/adopt", body: AdoptRoutePlan, response: RoutePlanReceipt, permission: "optimization:adopt", summary: "核对原正式计划确认并记录唯一实际采用" }
} as const;
export function createRoutePlanHandlers(service: MultimodalRoutePlanService) {
  return { routePlanPrepare: (principal: CorePrincipal, input: unknown, body: unknown) => { const p = params.parse(input); return service.prepare(principal, p.enterpriseId, p.id, body); },
    routePlanLink: (principal: CorePrincipal, input: unknown, body: unknown) => { const p = params.parse(input); return service.link(principal, p.enterpriseId, p.id, body); },
    routePlanLinks: (principal: CorePrincipal, input: unknown) => { const p = params.parse(input); return service.list(principal, p.enterpriseId, p.id); },
    routePlanGet: (principal: CorePrincipal, input: unknown) => { const p = params.parse(input); return service.get(principal, p.enterpriseId, p.id); },
    routePlanAdopt: (principal: CorePrincipal, input: unknown, body: unknown) => { const p = params.parse(input); return service.adopt(principal, p.enterpriseId, p.id, body); } };
}

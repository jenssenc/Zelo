/** ETA接口只读源或保存观察，不开放模型执行或直接改计划。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { PlanEtaObservation, PlanEtaPage, PlanEtaPreview, PlanEtaQuery, PlanEtaReceipt, PlanEtaPreparation, PreparePlanEta, PreviewPlanEta, SavePlanEta } from "./eta-contracts";
import type { MultimodalPlanEtaService } from "./eta-service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), owned = enterprise.extend({ id: z.string().uuid() }).strict();
const base = { purpose: "business", startsNewBusiness: false } as const, root = "enterprises/:enterpriseId/plan-etas";
export const MULTIMODAL_PLAN_ETA_HTTP = {
  planEtaPrepare: { ...base, method: "POST", path: `${root}/prepare`, params: enterprise, body: PreparePlanEta, response: PlanEtaPreparation, permission: "optimization:read", summary: "选择原已确认计划、批次来源和作业时长依据" },
  planEtaPage: { ...base, method: "GET", path: root, params: enterprise, query: PlanEtaQuery, response: PlanEtaPage, permission: "optimization:read", summary: "本企业原计划ETA观察" },
  planEtaGet: { ...base, method: "GET", path: `${root}/:id`, params: owned, response: PlanEtaObservation, permission: "optimization:read", summary: "原全程ETA与逐批次衔接依据" },
  planEtaPreview: { ...base, method: "POST", path: `${root}/preview`, params: enterprise, body: PreviewPlanEta, response: PlanEtaPreview, permission: "optimization:read", summary: "只读原计划、班期与物流计算衔接ETA" },
  planEtaSave: { ...base, method: "POST", path: root, params: enterprise, body: SavePlanEta, response: PlanEtaReceipt, permission: "optimization:manage", summary: "复验原来源后保存ETA，不改客户承诺" }
} as const;
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export function createPlanEtaHandlers(service: MultimodalPlanEtaService): { [K in keyof typeof MULTIMODAL_PLAN_ETA_HTTP]: Handler } {
  return {
    planEtaPrepare: (principal, params, input) => service.prepare(principal, enterprise.parse(params).enterpriseId, input),
    planEtaPage: (principal, params, input) => {
      const p = enterprise.parse(params); if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input))) return service.page(principal, p.enterpriseId, input);
      const query = { ...input as Record<string, unknown> | undefined }; for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key] as string)) query[key] = Number(query[key]);
      return service.page(principal, p.enterpriseId, query);
    },
    planEtaGet: (principal, params) => { const p = owned.parse(params); return service.get(principal, p.enterpriseId, p.id); },
    planEtaPreview: (principal, params, input) => service.preview(principal, enterprise.parse(params).enterpriseId, input),
    planEtaSave: (principal, params, input) => service.save(principal, enterprise.parse(params).enterpriseId, input)
  };
}

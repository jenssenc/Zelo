/** 普通预测入口只接查询范围和原观察摘要，不接受客户端需求/容量总数或自动业务动作。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { OptimizationPermission } from "./contracts";
import { CapacityForecastPage, CapacityForecastQuery, CapacityForecastPreview, CapacityForecastReceipt, CapacityForecastSchema, CloseCapacityForecast, ForecastOutcome, HandleCapacityForecast, PreviewForecastClosure, PreviewCapacityForecast, ResolveCapacityForecast, SaveCapacityForecast } from "./forecast-contracts";
import type { MultimodalCapacityForecastService } from "./forecast-service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), owned = enterprise.extend({ id: z.string().uuid() }).strict();
type Base = { path: string; purpose: "business"; startsNewBusiness: false; permission: OptimizationPermission; summary: string };
type Get<Response extends z.ZodTypeAny, Params extends z.ZodTypeAny = typeof owned> = Base & { method: "GET"; params: Params; response: Response };
type Post<Body extends z.ZodTypeAny, Response extends z.ZodTypeAny = typeof CapacityForecastReceipt, Params extends z.ZodTypeAny = typeof owned> = Base & { method: "POST"; params: Params; body: Body; response: Response };
export interface CapacityForecastHttp {
  capacityForecastPage: Get<typeof CapacityForecastPage, typeof enterprise> & { query: typeof CapacityForecastQuery };
  capacityForecastGet: Get<typeof CapacityForecastSchema>;
  capacityForecastPreview: Post<typeof PreviewCapacityForecast, typeof CapacityForecastPreview, typeof enterprise>;
  capacityForecastSave: Post<typeof SaveCapacityForecast, typeof CapacityForecastReceipt, typeof enterprise>;
  capacityForecastHandle: Post<typeof HandleCapacityForecast>;
  capacityForecastResolve: Post<typeof ResolveCapacityForecast>;
  capacityForecastClosurePreview: Post<typeof PreviewForecastClosure, typeof ForecastOutcome>;
  capacityForecastClose: Post<typeof CloseCapacityForecast>;
}
const base = { purpose: "business", startsNewBusiness: false } as const, root = "enterprises/:enterpriseId/capacity-forecasts";
export const MULTIMODAL_CAPACITY_FORECAST_HTTP: CapacityForecastHttp = {
  capacityForecastPage: { ...base, method: "GET", path: root, params: enterprise, query: CapacityForecastQuery, response: CapacityForecastPage, permission: "optimization:read", summary: "本企业原预测及预警" },
  capacityForecastGet: { ...base, method: "GET", path: `${root}/:id`, params: owned, response: CapacityForecastSchema, permission: "optimization:read", summary: "原供需依据、样本及预警办理" },
  capacityForecastPreview: { ...base, method: "POST", path: `${root}/preview`, params: enterprise, body: PreviewCapacityForecast, response: CapacityForecastPreview, permission: "optimization:read", summary: "只读原需求、确认能力及同口径四期预测" },
  capacityForecastSave: { ...base, method: "POST", path: root, params: enterprise, body: SaveCapacityForecast, response: CapacityForecastReceipt, permission: "optimization:manage", summary: "复验原输入后保存预测与预警" },
  capacityForecastHandle: { ...base, method: "POST", path: `${root}/handle/:id`, params: owned, body: HandleCapacityForecast, response: CapacityForecastReceipt, permission: "optimization:manage", summary: "登记预警处置，不自动改运输责任" },
  capacityForecastResolve: { ...base, method: "POST", path: `${root}/resolve/:id`, params: owned, body: ResolveCapacityForecast, response: CapacityForecastReceipt, permission: "optimization:manage", summary: "凭同窗口新观察核对原预警解除" },
  capacityForecastClosurePreview: { ...base, method: "POST", path: `${root}/closure-preview/:id`, params: owned, body: PreviewForecastClosure, response: ForecastOutcome, permission: "optimization:read", summary: "只读过窗后的原履约、取消和占用解除依据" },
  capacityForecastClose: { ...base, method: "POST", path: `${root}/close/:id`, params: owned, body: CloseCapacityForecast, response: CapacityForecastReceipt, permission: "optimization:manage", summary: "复验真实已完或取消结果后结案" }
};
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export function createCapacityForecastHandlers(service: MultimodalCapacityForecastService): { [K in keyof CapacityForecastHttp]: Handler } {
  return {
    capacityForecastPage: (principal, params, input) => {
      const p = enterprise.parse(params);
      if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input))) return service.page(principal, p.enterpriseId, input);
      const query = { ...input as Record<string, unknown> | undefined };
      for (const field of ["offset", "limit"]) if (typeof query[field] === "string" && /^\d+$/.test(query[field] as string)) query[field] = Number(query[field]);
      return service.page(principal, p.enterpriseId, query);
    },
    capacityForecastGet: (principal, params) => { const p = owned.parse(params); return service.get(principal, p.enterpriseId, p.id); },
    capacityForecastPreview: (principal, params, input) => service.preview(principal, enterprise.parse(params).enterpriseId, input),
    capacityForecastSave: (principal, params, input) => service.save(principal, enterprise.parse(params).enterpriseId, input),
    capacityForecastHandle: (principal, params, input) => { const p = owned.parse(params); return service.handle(principal, p.enterpriseId, p.id, input); },
    capacityForecastResolve: (principal, params, input) => { const p = owned.parse(params); return service.resolve(principal, p.enterpriseId, p.id, input); },
    capacityForecastClosurePreview: (principal, params, input) => { const p = owned.parse(params); return service.previewClosure(principal, p.enterpriseId, p.id, input); },
    capacityForecastClose: (principal, params, input) => { const p = owned.parse(params); return service.close(principal, p.enterpriseId, p.id, input); }
  };
}

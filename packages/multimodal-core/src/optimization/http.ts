/** 普通后台与运输Agent消费同源schema和服务；本模块不注册另一Controller或HTTP客户端。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AssignmentPreparation, DiscardDispatchRun, DispatchPreview, DispatchRunSchema, OptimizationPage, OptimizationQuery, OptimizationReceiptSchema,
  PreviewDispatch, SaveDispatchRun, SelectDispatchCandidate, RecordDispatchResult, type OptimizationPermission } from "./contracts";
import type { MultimodalOptimizationService } from "./service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), owned = enterprise.extend({ id: z.string().uuid() }).strict();
type Base = { path: string; purpose: "business"; startsNewBusiness: false; permission: OptimizationPermission; summary: string };
type Get<Response extends z.ZodTypeAny, Params extends z.ZodTypeAny = typeof owned> = Base & { method: "GET"; params: Params; response: Response };
type Post<Body extends z.ZodTypeAny, Response extends z.ZodTypeAny = typeof OptimizationReceiptSchema, Params extends z.ZodTypeAny = typeof owned> = Base & { method: "POST"; params: Params; body: Body; response: Response };
export interface OptimizationHttp {
  optimizationPage: Get<typeof OptimizationPage, typeof enterprise> & { query: typeof OptimizationQuery };
  optimizationGet: Get<typeof DispatchRunSchema>;
  optimizationPreview: Post<typeof PreviewDispatch, typeof DispatchPreview, typeof enterprise>;
  optimizationSave: Post<typeof SaveDispatchRun, typeof OptimizationReceiptSchema, typeof enterprise>;
  optimizationSelect: Post<typeof SelectDispatchCandidate>;
  optimizationDiscard: Post<typeof DiscardDispatchRun>;
  optimizationAssignment: Get<typeof AssignmentPreparation>;
  optimizationResult: Post<typeof RecordDispatchResult>;
}
const base = { purpose: "business", startsNewBusiness: false } as const;
export const MULTIMODAL_OPTIMIZATION_HTTP: OptimizationHttp = {
  optimizationPage: { ...base, method: "GET", path: "enterprises/:enterpriseId/transport-optimization", params: enterprise, query: OptimizationQuery,
    response: OptimizationPage, permission: "optimization:read", summary: "本企业原运输优化方案" },
  optimizationGet: { ...base, method: "GET", path: "enterprises/:enterpriseId/transport-optimization/:id", params: owned,
    response: DispatchRunSchema, permission: "optimization:read", summary: "读取原方案及准确依据" },
  optimizationPreview: { ...base, method: "POST", path: "enterprises/:enterpriseId/transport-optimization/preview", params: enterprise, body: PreviewDispatch,
    response: DispatchPreview, permission: "optimization:read", summary: "只读核对原运单候选，不占容量" },
  optimizationSave: { ...base, method: "POST", path: "enterprises/:enterpriseId/transport-optimization", params: enterprise, body: SaveDispatchRun,
    response: OptimizationReceiptSchema, permission: "optimization:manage", summary: "重核原输入并保存优化方案" },
  optimizationSelect: { ...base, method: "POST", path: "enterprises/:enterpriseId/transport-optimization/:id/select", params: owned, body: SelectDispatchCandidate,
    response: OptimizationReceiptSchema, permission: "optimization:adopt", summary: "当前原依据下选择候选，尚未分配运输" },
  optimizationDiscard: { ...base, method: "POST", path: "enterprises/:enterpriseId/transport-optimization/:id/discard", params: owned, body: DiscardDispatchRun,
    response: OptimizationReceiptSchema, permission: "optimization:manage", summary: "撤回原优化建议，不释放实际资源" },
  optimizationAssignment: { ...base, method: "GET", path: "enterprises/:enterpriseId/transport-optimization/:id/assignment", params: owned,
    response: AssignmentPreparation, permission: "optimization:adopt", summary: "重新核对并准备原MM07派单命令" },
  optimizationResult: { ...base, method: "POST", path: "enterprises/:enterpriseId/transport-optimization/:id/result", params: owned, body: RecordDispatchResult,
    response: OptimizationReceiptSchema, permission: "optimization:adopt", summary: "按原派单收据关联实际采用结果" }
};
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export type OptimizationHandlers = { [K in keyof OptimizationHttp]: Handler };
export function createOptimizationHandlers(service: MultimodalOptimizationService): OptimizationHandlers {
  return {
    optimizationPage: (principal, params, input) => {
      if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input))) return service.page(principal, enterprise.parse(params).enterpriseId, input);
      const query = { ...input as Record<string, unknown> | undefined };
      for (const field of ["offset", "limit"]) if (typeof query[field] === "string" && /^\d+$/.test(query[field] as string)) query[field] = Number(query[field]);
      return service.page(principal, enterprise.parse(params).enterpriseId, query); },
    optimizationGet: (principal, params) => { const p = owned.parse(params); return service.get(principal, p.enterpriseId, p.id); },
    optimizationPreview: (principal, params, input) => service.preview(principal, enterprise.parse(params).enterpriseId, input),
    optimizationSave: (principal, params, input) => service.save(principal, enterprise.parse(params).enterpriseId, input),
    optimizationSelect: (principal, params, input) => { const p = owned.parse(params); return service.select(principal, p.enterpriseId, p.id, input); },
    optimizationDiscard: (principal, params, input) => { const p = owned.parse(params); return service.discard(principal, p.enterpriseId, p.id, input); },
    optimizationAssignment: (principal, params) => { const p = owned.parse(params); return service.assignment(principal, p.enterpriseId, p.id); },
    optimizationResult: (principal, params, input) => { const p = owned.parse(params); return service.recordResult(principal, p.enterpriseId, p.id, input); }
  };
}

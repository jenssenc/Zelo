/** 普通政策治理API；无自动执行HTTP，模型工具不登记启用、恢复或扩权。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ActivatePolicy, PolicyCommand, PolicyEvaluation, PolicyLocator, PolicyPage, PolicyQuery, PolicyReceiptSchema, PolicyStatus, PolicyUsageCommand, SavePolicy, SimulatePolicy, type PolicyPermission } from "./policy-contracts";
import type { MultimodalCarrierPolicyService } from "./policy-service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), owned = enterprise.extend({ id: z.string().uuid() }).strict();
type Base = { path: string; purpose: "business"; startsNewBusiness: false; permission: PolicyPermission; summary: string };
type Get<Response extends z.ZodTypeAny, Params extends z.ZodTypeAny = typeof owned> = Base & { method: "GET"; params: Params; response: Response };
type Post<Body extends z.ZodTypeAny, Response extends z.ZodTypeAny = typeof PolicyReceiptSchema, Params extends z.ZodTypeAny = typeof owned> = Base & { method: "POST"; params: Params; body: Body; response: Response };
export interface CarrierPolicyHttp {
  carrierPolicyPage: Get<typeof PolicyPage, typeof enterprise> & { query: typeof PolicyQuery };
  carrierPolicyGet: Get<typeof PolicyStatus>;
  carrierPolicySave: Post<typeof SavePolicy, typeof PolicyReceiptSchema, typeof enterprise>;
  carrierPolicyPreview: Post<typeof PolicyLocator, typeof PolicyEvaluation>;
  carrierPolicySimulate: Post<typeof SimulatePolicy>;
  carrierPolicySubmit: Post<typeof PolicyCommand>;
  carrierPolicyEnable: Post<typeof ActivatePolicy>;
  carrierPolicyResume: Post<typeof ActivatePolicy>;
  carrierPolicyPause: Post<typeof PolicyCommand>;
  carrierPolicyRevoke: Post<typeof PolicyCommand>;
  carrierPolicyReconcileUsage: Post<typeof PolicyUsageCommand>;
  carrierPolicyAcknowledgeUsage: Post<typeof PolicyUsageCommand>;
}
const base = { purpose: "business", startsNewBusiness: false } as const, root = "enterprises/:enterpriseId/carrier-policies";
export const MULTIMODAL_CARRIER_POLICY_HTTP: CarrierPolicyHttp = {
  carrierPolicyPage: { ...base, method: "GET", path: root, params: enterprise, query: PolicyQuery, response: PolicyPage, permission: "optimization:policy-read", summary: "本企业有限政策" },
  carrierPolicyGet: { ...base, method: "GET", path: `${root}/:id`, params: owned, response: PolicyStatus, permission: "optimization:policy-read", summary: "原政策版本、真实模拟和累计占额" },
  carrierPolicySave: { ...base, method: "POST", path: root, params: enterprise, body: SavePolicy, response: PolicyReceiptSchema, permission: "optimization:policy-manage", summary: "保存有限政策草稿，不授自动经营权" },
  carrierPolicyPreview: { ...base, method: "POST", path: `${root}/:id/preview`, params: owned, body: PolicyLocator, response: PolicyEvaluation, permission: "optimization:policy-read", summary: "只读真实原样本与剩余额度" },
  carrierPolicySimulate: { ...base, method: "POST", path: `${root}/:id/simulate`, params: owned, body: SimulatePolicy, response: PolicyReceiptSchema, permission: "optimization:policy-manage", summary: "保存真实命中或拒绝样例" },
  carrierPolicySubmit: { ...base, method: "POST", path: `${root}/:id/submit`, params: owned, body: PolicyCommand, response: PolicyReceiptSchema, permission: "optimization:policy-manage", summary: "提交原政策审核" },
  carrierPolicyEnable: { ...base, method: "POST", path: `${root}/:id/enable`, params: owned, body: ActivatePolicy, response: PolicyReceiptSchema, permission: "optimization:policy-approve", summary: "有权人核原样本和正式企业委托后启用" },
  carrierPolicyResume: { ...base, method: "POST", path: `${root}/:id/resume`, params: owned, body: ActivatePolicy, response: PolicyReceiptSchema, permission: "optimization:policy-approve", summary: "有权人重新核定后恢复政策" },
  carrierPolicyPause: { ...base, method: "POST", path: `${root}/:id/pause`, params: owned, body: PolicyCommand, response: PolicyReceiptSchema, permission: "optimization:policy-pause", summary: "暂停新动作，保留原在途结果" },
  carrierPolicyRevoke: { ...base, method: "POST", path: `${root}/:id/revoke`, params: owned, body: PolicyCommand, response: PolicyReceiptSchema, permission: "optimization:policy-pause", summary: "撤销政策，原未决占额继续核对" },
  carrierPolicyReconcileUsage: { ...base, method: "POST", path: `${root}/:id/reconcile-usage`, params: owned, body: PolicyUsageCommand, response: PolicyReceiptSchema, permission: "optimization:policy-manage", summary: "核原动作结果并记录准确占额版本，禁止重发" },
  carrierPolicyAcknowledgeUsage: { ...base, method: "POST", path: `${root}/:id/acknowledge-usage`, params: owned, body: PolicyUsageCommand, response: PolicyReceiptSchema, permission: "optimization:policy-manage", summary: "原指定责任人接管未决占额，不批准或重做原动作" }
};
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export type CarrierPolicyHandlers = { [K in keyof CarrierPolicyHttp]: Handler };
export function createCarrierPolicyHandlers(service: MultimodalCarrierPolicyService): CarrierPolicyHandlers {
  const command = (method: "simulate" | "submit" | "activate" | "stop", extra = false): Handler => (principal, params, input) => {
    const p = owned.parse(params); return service[method](principal, p.enterpriseId, p.id, input, extra);
  };
  return {
    carrierPolicyPage: (principal, params, input) => {
      if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input))) return service.page(principal, enterprise.parse(params).enterpriseId, input);
      const query = { ...input as Record<string, unknown> | undefined };
      for (const field of ["offset", "limit"]) if (typeof query[field] === "string" && /^\d+$/.test(query[field] as string)) query[field] = Number(query[field]);
      return service.page(principal, enterprise.parse(params).enterpriseId, query);
    },
    carrierPolicyGet: (principal, params) => { const p = owned.parse(params); return service.get(principal, p.enterpriseId, p.id); },
    carrierPolicySave: (principal, params, input) => service.save(principal, enterprise.parse(params).enterpriseId, input),
    carrierPolicyPreview: (principal, params, input) => { const p = owned.parse(params); return service.preview(principal, p.enterpriseId, p.id, input); },
    carrierPolicySimulate: command("simulate"), carrierPolicySubmit: command("submit"), carrierPolicyEnable: command("activate"), carrierPolicyResume: command("activate", true),
    carrierPolicyPause: command("stop"), carrierPolicyRevoke: command("stop", true),
    carrierPolicyReconcileUsage: (principal, params, input) => { const p = owned.parse(params); return service.reconcile(principal, p.enterpriseId, p.id, input); },
    carrierPolicyAcknowledgeUsage: (principal, params, input) => { const p = owned.parse(params); return service.acknowledge(principal, p.enterpriseId, p.id, input); }
  };
}

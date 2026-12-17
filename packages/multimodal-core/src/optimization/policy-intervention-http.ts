/** 原政策接管普通入口；没有强制成交、重发、释放占额或批准政策的命令。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AcknowledgePolicyIntervention, PolicyIntervention, PolicyInterventionPage, PolicyInterventionQuery, PolicyInterventionReceipt } from "./policy-intervention-contracts";
import type { PolicyInterventions } from "./policy-interventions";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), owned = enterprise.extend({ id: z.string().uuid() }).strict();
type Base = { path: string; purpose: "business"; startsNewBusiness: false; summary: string };
export interface PolicyInterventionHttp {
  policyInterventionPage: Base & { method: "GET"; params: typeof enterprise; query: typeof PolicyInterventionQuery; response: typeof PolicyInterventionPage; permission: "optimization:policy-read" };
  policyInterventionGet: Base & { method: "GET"; params: typeof owned; response: typeof PolicyIntervention; permission: "optimization:policy-read" };
  policyInterventionAcknowledge: Base & { method: "POST"; params: typeof owned; body: typeof AcknowledgePolicyIntervention; response: typeof PolicyInterventionReceipt; permission: "optimization:policy-manage" };
}
const base = { purpose: "business", startsNewBusiness: false } as const, root = "enterprises/:enterpriseId/policy-interventions";
export const MULTIMODAL_POLICY_INTERVENTION_HTTP: PolicyInterventionHttp = {
  policyInterventionPage: { ...base, method: "GET", path: root, params: enterprise, query: PolicyInterventionQuery, response: PolicyInterventionPage, permission: "optimization:policy-read", summary: "当前对象复权后的原政策接管事项" },
  policyInterventionGet: { ...base, method: "GET", path: `${root}/:id`, params: owned, response: PolicyIntervention, permission: "optimization:policy-read", summary: "原拒因、字段差异与指定责任" },
  policyInterventionAcknowledge: { ...base, method: "POST", path: `${root}/:id/acknowledge`, params: owned, body: AcknowledgePolicyIntervention, response: PolicyInterventionReceipt, permission: "optimization:policy-manage", summary: "原指定人员确认接管，不提交原业务" }
};
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export function createPolicyInterventionHandlers(service: PolicyInterventions): { [K in keyof PolicyInterventionHttp]: Handler } {
  return {
    policyInterventionPage: (principal, params, input) => {
      const p = enterprise.parse(params);
      if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input))) return service.page(principal, p.enterpriseId, input);
      const query = { ...input as Record<string, unknown> | undefined };
      for (const field of ["offset", "limit"]) if (typeof query[field] === "string" && /^\d+$/.test(query[field] as string)) query[field] = Number(query[field]);
      return service.page(principal, p.enterpriseId, query);
    },
    policyInterventionGet: (principal, params) => { const p = owned.parse(params); return service.get(principal, p.enterpriseId, p.id); },
    policyInterventionAcknowledge: (principal, params, input) => { const p = owned.parse(params); return service.acknowledge(principal, p.enterpriseId, p.id, input); }
  };
}

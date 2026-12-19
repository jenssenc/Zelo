/** 原逆向及双边委托恢复的窄接点；静态贡献复用原计划、运单和交接实例，不在根新增办理实现。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ConfirmTransportPlan, ObserveCommission, ObserveReverseTransportPlan, PlansReceiptLookup, PlansReceiptSchema, ReversePlanPreparation, SaveReverseTransportPlan } from "../transport-plans/contracts";
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import { ReverseWaybillTaskQuery, ReverseWaybillTaskSchema } from "../waybills/contracts";
import type { MultimodalWaybillsService } from "../waybills/service";
import { ReverseSendingQuery, ReverseSendingOptions, ReverseReceivingOptions, ReverseReceivingQuery, ReverseStationTaskPreparation, ReverseStationTaskQuery } from "../handovers/contracts";
import type { MultimodalHandoversService } from "../handovers/service";
import { ReversePlanSuccessorPreparation } from "../transport-plans/reverse-change-contracts";

const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), owned = enterprise.extend({ id: z.string().uuid() }).strict();
const read = { method: "GET", purpose: "business", startsNewBusiness: false } as const;
const write = { method: "POST", purpose: "business", startsNewBusiness: true, response: PlansReceiptSchema } as const;
export const EXCEPTION_EXECUTION_HTTP = {
  reversePlansChangeSource: { ...read, permission: "plans:read", path: "enterprises/:enterpriseId/reverse-transport-plan-change-sources/:id", params: owned, response: ReversePlanSuccessorPreparation, summary: "沿原双方已确认变更准备后继计划草稿" },
  reversePlansPrepare: { ...read, write: false, permission: "plans:read", path: "enterprises/:enterpriseId/reverse-transport-plan-sources/:id", params: owned, response: ReversePlanPreparation, summary: "沿实际接回及原客户决定准备逆向计划" },
  reversePlansSave: { ...write, permission: "plans:manage", path: "enterprises/:enterpriseId/reverse-transport-plans", params: enterprise, body: SaveReverseTransportPlan, summary: "保存原同批逆向计划草稿，不预留或移动货物" },
  reversePlansConfirm: { ...write, permission: "plans:confirm", path: "enterprises/:enterpriseId/reverse-transport-plans/:id/confirm", params: owned, body: ConfirmTransportPlan, summary: "按原确认路径及当前可用量确认逆向计划" },
  reversePlansObserve: { ...read, write: false, method: "POST", permission: "plans:read", purpose: "original_receipt", path: "enterprises/:enterpriseId/reverse-transport-plans/observe", params: enterprise, body: ObserveReverseTransportPlan, response: PlansReceiptLookup, summary: "按完整原命令核对逆向计划唯一收据，不换号重做" },
  commissionsObserve: { ...read, method: "POST", permission: "plans:read", purpose: "original_receipt", path: "enterprises/:enterpriseId/commissions/observe", params: enterprise, body: ObserveCommission, response: PlansReceiptLookup, summary: "按完整原命令只读核对双边委托结果" },
  waybillsReverseTask: { ...read, permission: "waybills:read", path: "enterprises/:enterpriseId/reverse-transport-tasks/:id", params: owned, query: ReverseWaybillTaskQuery, response: ReverseWaybillTaskSchema, summary: "沿原接回与计划确认读取本企业逆向执行范围" },
  handoversReverseReceiving: { ...read, permission: "handovers:read", path: "enterprises/:enterpriseId/reverse-receiving-options/:id", params: owned, query: ReverseReceivingQuery, response: ReverseReceivingOptions, summary: "按原确认逆向下段读取同次接回的最小上段实到资料" },
  handoversReverseSending: { ...read, permission: "handovers:read", path: "enterprises/:enterpriseId/reverse-handover-preparation/:id", params: owned, query: ReverseSendingQuery, response: ReverseSendingOptions, summary: "原交出方读取本逆向运单的接收预留与可交位置" },
  handoversReverseStationTask: { ...read, permission: "handovers:read", path: "enterprises/:enterpriseId/reverse-station-task-preparation/:id", params: owned, query: ReverseStationTaskQuery, response: ReverseStationTaskPreparation, summary: "按原逆向存储读取真实卸货或已预留装车范围" }
} as const;
export interface ExceptionExecutionServices {
  transportPlans: Pick<MultimodalTransportPlansService, "reversePlans" | "commissions">;
  waybills: Pick<MultimodalWaybillsService, "reverseTask">;
  handovers: Pick<MultimodalHandoversService, "reverseReceiving" | "reverseSending" | "reverseStationTaskPreparation">;
}
export function createExceptionExecutionHandlers(service: ExceptionExecutionServices) {
  return {
    reversePlansChangeSource: (who: CorePrincipal, params: unknown) => { const p = owned.parse(params); return service.transportPlans.reversePlans.prepareChange(who, p.enterpriseId, p.id); },
    reversePlansPrepare: (who: CorePrincipal, params: unknown) => { const p = owned.parse(params); return service.transportPlans.reversePlans.prepare(who, p.enterpriseId, p.id); },
    reversePlansSave: (who: CorePrincipal, params: unknown, body: unknown) => service.transportPlans.reversePlans.save(who, enterprise.parse(params).enterpriseId, body),
    reversePlansConfirm: (who: CorePrincipal, params: unknown, body: unknown) => { const p = owned.parse(params); return service.transportPlans.reversePlans.confirm(who, p.enterpriseId, p.id, body); },
    reversePlansObserve: (who: CorePrincipal, params: unknown, body: unknown) => service.transportPlans.reversePlans.observe(who, enterprise.parse(params).enterpriseId, body),
    commissionsObserve: (who: CorePrincipal, params: unknown, body: unknown) => service.transportPlans.commissions.observe(who, enterprise.parse(params).enterpriseId, body),
    waybillsReverseTask: (who: CorePrincipal, params: unknown, query: unknown) => { const p = owned.parse(params); return service.waybills.reverseTask(who, p.enterpriseId, p.id, query); },
    handoversReverseReceiving: (who: CorePrincipal, params: unknown, query: unknown) => {
      const p = owned.parse(params), input = query && typeof query === "object" && !Array.isArray(query) ? { ...query } as Record<string, unknown> : query;
      if (input && typeof input === "object") for (const key of ["offset", "limit"]) {
        const values = input as Record<string, unknown>;
        if (typeof values[key] === "string" && /^\d+$/.test(values[key] as string)) values[key] = Number(values[key]);
      }
      return service.handovers.reverseReceiving(who, p.enterpriseId, p.id, input);
    },
    handoversReverseSending: (who: CorePrincipal, params: unknown, query: unknown) => {
      const p = owned.parse(params), input = z.record(z.unknown()).parse(query ?? {});
      for (const key of ["offset", "limit"]) if (typeof input[key] === "string" && /^\d+$/.test(input[key] as string)) input[key] = Number(input[key]);
      return service.handovers.reverseSending(who, p.enterpriseId, p.id, input);
    },
    handoversReverseStationTask: (who: CorePrincipal, params: unknown, query: unknown) => { const p = owned.parse(params); return service.handovers.reverseStationTaskPreparation(who, p.enterpriseId, p.id, query); }
  };
}

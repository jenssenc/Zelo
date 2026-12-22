/** 受控计划、货物与双边委托动作；由中心原Guard/Nest注册，不创建第二套HTTP或任意状态更新端口。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { CancelCommission, CargoLedger, ConfirmTransportPlan, EndCargoReservation, FreezeCargo, IssueCommission, PlanRecordKind, PlanRecordSchema, PlansPage,
  ObserveReverseTransportPlan, PlansQuery, PlansReceiptLookup, PlansReceiptSchema, ReceiveCargo, ReleaseCargoHold, ReserveCargo, RespondCommission, RestructureCargo,
  ReversePlanPreparation, SaveCommission, SaveReverseTransportPlan, SaveTransportDocumentDraft, SaveTransportPlan } from "./contracts";
import { SupplierCommission, SupplierCommissionPage } from "./projections";
import type { MultimodalTransportPlansService } from "./service";

const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), owned = enterprise.extend({ id: z.string().uuid() }).strict(), business = { purpose: "business", startsNewBusiness: false } as const;
const read = { ...business, method: "GET", permission: "plans:read" } as const, write = { ...business, method: "POST", response: PlansReceiptSchema } as const;
const semantic = "原事务和当前授权逐对象核验；节点版本、合同余量、货物守恒、双方接受和原事件须同时成立。计划草稿不预留资源，单证草稿不等于签发。";
export const MULTIMODAL_PLANS_HTTP = {
  plansPage: { ...read, path: "enterprises/:enterpriseId/transport-plans", params: enterprise, query: PlansQuery, response: PlansPage, summary: "查询本企业运输计划和货物记录" },
  plansGet: { ...read, path: "enterprises/:enterpriseId/transport-plans/:kind/:id", params: owned.extend({ kind: PlanRecordKind }), response: PlanRecordSchema, summary: "读取原计划、货物或委托对象" },
  plansLedger: { ...read, path: "enterprises/:enterpriseId/transport-orders/:id/cargo", params: owned, response: CargoLedger, summary: "核对原合同数量和互斥货物位置" },
  plansSave: { ...write, permission: "plans:manage", startsNewBusiness: true, path: "enterprises/:enterpriseId/transport-plans", params: enterprise, body: SaveTransportPlan.describe(semantic), summary: "保存计划版本及批次流草稿" },
  plansConfirm: { ...write, permission: "plans:confirm", startsNewBusiness: true, path: "enterprises/:enterpriseId/transport-plans/:id/confirm", params: owned, body: ConfirmTransportPlan, summary: "确认原计划版本，不代替委托或订舱" },
  reversePlansPrepare: { ...read, write: false, path: "enterprises/:enterpriseId/reverse-transport-plan-sources/:id", params: owned, response: ReversePlanPreparation, summary: "沿实际接回及原客户决定准备逆向计划" },
  reversePlansSave: { ...write, permission: "plans:manage", startsNewBusiness: true, path: "enterprises/:enterpriseId/reverse-transport-plans", params: enterprise, body: SaveReverseTransportPlan, summary: "保存原同批逆向计划草稿，不预留或移动货物" },
  reversePlansConfirm: { ...write, permission: "plans:confirm", startsNewBusiness: true, path: "enterprises/:enterpriseId/reverse-transport-plans/:id/confirm", params: owned, body: ConfirmTransportPlan, summary: "按原确认路径及当前可用量确认逆向计划" },
  reversePlansObserve: { ...read, method: "POST", purpose: "original_receipt", write: false, path: "enterprises/:enterpriseId/reverse-transport-plans/observe", params: enterprise,
    body: ObserveReverseTransportPlan, response: PlansReceiptLookup, summary: "按完整原命令核对逆向计划唯一收据，不换号重做" },
  plansReceive: { ...write, permission: "plans:manage", path: "enterprises/:enterpriseId/cargo/receive", params: enterprise, body: ReceiveCargo, summary: "登记合同余量内的真实首接" },
  plansRestructure: { ...write, permission: "plans:manage", path: "enterprises/:enterpriseId/cargo/restructure", params: enterprise, body: RestructureCargo, summary: "同节点拆合批次并保留逐来源数量" },
  plansReserve: { ...write, permission: "plans:manage", startsNewBusiness: true, path: "enterprises/:enterpriseId/cargo/reserve", params: enterprise, body: ReserveCargo, summary: "预留实际在库且未冻结货物" },
  plansRelease: { ...write, permission: "plans:manage", path: "enterprises/:enterpriseId/cargo/reservations/:id/release", params: owned, body: EndCargoReservation, summary: "解除未转交运单的原货物预留" },
  plansFreeze: { ...write, permission: "plans:manage", path: "enterprises/:enterpriseId/cargo/freeze", params: enterprise, body: FreezeCargo, summary: "先解除指定重叠预留，再隔离在库量" },
  plansThaw: { ...write, permission: "plans:confirm", path: "enterprises/:enterpriseId/cargo/holds/:id/release", params: owned, body: ReleaseCargoHold, summary: "复核解除原人工隔离" },
  commissionsSave: { ...write, permission: "plans:manage", startsNewBusiness: true, path: "enterprises/:enterpriseId/commissions", params: enterprise, body: SaveCommission, summary: "准备自营安排或有价分段委托" },
  commissionsIssue: { ...write, permission: "plans:confirm", startsNewBusiness: true, path: "enterprises/:enterpriseId/commissions/:id/issue", params: owned, body: IssueCommission, summary: "发出明确版本委托等待对方接受" },
  commissionsCancel: { ...write, permission: "plans:confirm", path: "enterprises/:enterpriseId/commissions/:id/cancel", params: owned, body: CancelCommission, summary: "撤回未接受委托或申请双方取消" },
  commissionsExternal: { ...write, permission: "plans:confirm", path: "enterprises/:enterpriseId/commissions/:id/external-response", params: owned, body: RespondCommission, summary: "据实登记非平台方的委托应答凭证" },
  commissionsReceived: { ...read, path: "enterprises/:enterpriseId/received-commissions", params: enterprise, query: PlansQuery.extend({ kind: z.literal("commission") }), response: SupplierCommissionPage, summary: "查询本企业实际受托任务" },
  commissionsReceivedGet: { ...read, path: "enterprises/:enterpriseId/received-commissions/:id", params: owned, response: SupplierCommission, summary: "读取本企业双边委托必要字段" },
  commissionsRespond: { ...write, permission: "commissions:respond", path: "enterprises/:enterpriseId/received-commissions/:id/respond", params: owned, body: RespondCommission, summary: "受托企业接受、拒绝、建议变更或确认取消" },
  plansDocument: { ...write, permission: "plans:manage", path: "enterprises/:enterpriseId/transport-document-drafts", params: enterprise, body: SaveTransportDocumentDraft, summary: "按原实收证据保存联运单证草稿" }
} as const;
function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key] as string)) query[key] = Number(query[key]); return query;
}
export function createTransportPlansHttpHandlers(service: MultimodalTransportPlansService) {
  return {
    plansPage: (principal: CorePrincipal, params: unknown, query: unknown) => service.page(principal, enterprise.parse(params).enterpriseId, PlansQuery.parse(paging(query))),
    plansGet: (principal: CorePrincipal, params: unknown) => { const scope = MULTIMODAL_PLANS_HTTP.plansGet.params.parse(params); return service.get(principal, scope.enterpriseId, scope.kind, scope.id); },
    plansLedger: (principal: CorePrincipal, params: unknown) => { const scope = owned.parse(params); return service.ledger(principal, scope.enterpriseId, scope.id); },
    plansSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.plans.save(principal, enterprise.parse(params).enterpriseId, SaveTransportPlan.parse(body)),
    plansConfirm: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.plans.confirm(principal, scope.enterpriseId, scope.id, ConfirmTransportPlan.parse(body)); },
    reversePlansPrepare: (principal: CorePrincipal, params: unknown) => { const scope = owned.parse(params); return service.reversePlans.prepare(principal, scope.enterpriseId, scope.id); },
    reversePlansSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.reversePlans.save(principal, enterprise.parse(params).enterpriseId, SaveReverseTransportPlan.parse(body)),
    reversePlansConfirm: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.reversePlans.confirm(principal, scope.enterpriseId, scope.id, ConfirmTransportPlan.parse(body)); },
    reversePlansObserve: (principal: CorePrincipal, params: unknown, body: unknown) => service.reversePlans.observe(principal, enterprise.parse(params).enterpriseId, ObserveReverseTransportPlan.parse(body)),
    plansReceive: (principal: CorePrincipal, params: unknown, body: unknown) => service.cargo.receive(principal, enterprise.parse(params).enterpriseId, ReceiveCargo.parse(body)),
    plansRestructure: (principal: CorePrincipal, params: unknown, body: unknown) => service.cargo.restructure(principal, enterprise.parse(params).enterpriseId, RestructureCargo.parse(body)),
    plansReserve: (principal: CorePrincipal, params: unknown, body: unknown) => service.cargo.reserve(principal, enterprise.parse(params).enterpriseId, ReserveCargo.parse(body)),
    plansRelease: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.cargo.releaseReservation(principal, scope.enterpriseId, scope.id, EndCargoReservation.parse(body)); },
    plansFreeze: (principal: CorePrincipal, params: unknown, body: unknown) => service.cargo.freeze(principal, enterprise.parse(params).enterpriseId, FreezeCargo.parse(body)),
    plansThaw: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.cargo.releaseHold(principal, scope.enterpriseId, scope.id, ReleaseCargoHold.parse(body)); },
    commissionsSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.commissions.save(principal, enterprise.parse(params).enterpriseId, SaveCommission.parse(body)),
    commissionsIssue: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.commissions.issue(principal, scope.enterpriseId, scope.id, IssueCommission.parse(body)); },
    commissionsCancel: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.commissions.cancel(principal, scope.enterpriseId, scope.id, CancelCommission.parse(body)); },
    commissionsExternal: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.commissions.respond(principal, scope.enterpriseId, scope.id, RespondCommission.parse(body), true); },
    commissionsReceived: (principal: CorePrincipal, params: unknown, query: unknown) => service.receivedCommissions(principal, enterprise.parse(params).enterpriseId, MULTIMODAL_PLANS_HTTP.commissionsReceived.query.parse(paging(query))),
    commissionsReceivedGet: (principal: CorePrincipal, params: unknown) => { const scope = owned.parse(params); return service.receivedCommission(principal, scope.enterpriseId, scope.id); },
    commissionsRespond: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.commissions.respond(principal, scope.enterpriseId, scope.id, RespondCommission.parse(body)); },
    plansDocument: (principal: CorePrincipal, params: unknown, body: unknown) => service.plans.document(principal, enterprise.parse(params).enterpriseId, SaveTransportDocumentDraft.parse(body))
  };
}

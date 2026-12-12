/** 普通申请与双方方案确认共用原服务；预览只读，确认方案不代替原合同实施、费用或资源取消。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ExceptionAction, ExceptionsReceiptSchema, type ExceptionPermission } from "./contracts";
import { DecideTransportChangeAgreement, OfferTransportChangeAgreement, PreviewTransportChange, PreviewTransportChangeAgreement, RespondTransportChange,
  SaveTransportChange, SubmitTransportChange, SupplierChangeOptions, TransportChangeAgreementPreparation, TransportChangeAgreementPreview, TransportChangeImpact,
  ApplyTransportChangeContract, TransportChangeContractPreparation, TransportChangeCommissionsPreparation, TransportChangeCommissionsStatus } from "./change-contracts";
import { ApplyTransportChangeCommissions } from "./change-commission-contracts";
import type { MultimodalExceptionsService } from "./service";
import { ReversePlanChangePreparation } from "./reverse-plan-preparation-contracts";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), id = z.object({ id: z.string().uuid() }).strict(), owned = enterprise.extend(id.shape);
type Route<Body extends z.ZodTypeAny, Response extends z.ZodTypeAny = typeof ExceptionsReceiptSchema> = {
  method: "POST"; path: string; purpose: "business"; startsNewBusiness: false; permission: ExceptionPermission | "orders:self"; summary: string;
  body: Body; response: Response; audience?: "client";
};
export interface TransportChangesHttp {
  exceptionsReversePlanChangePreparation: { method: "GET"; path: string; purpose: "business"; startsNewBusiness: false; permission: "exceptions:manage";
    summary: string; params: typeof owned; response: typeof ReversePlanChangePreparation };
  exceptionsSupplierChangeOptions: { method: "GET"; path: string; purpose: "business"; startsNewBusiness: false; permission: "exceptions:read";
    summary: string; params: typeof owned; response: typeof SupplierChangeOptions };
  exceptionsChangePreview: Route<typeof PreviewTransportChange, typeof TransportChangeImpact> & { params: typeof enterprise };
  exceptionsChangeSave: Route<typeof SaveTransportChange> & { params: typeof enterprise };
  exceptionsChangeSubmit: Route<typeof SubmitTransportChange> & { params: typeof owned };
  exceptionsChangeRefresh: Route<typeof ExceptionAction> & { params: typeof owned };
  exceptionsChangeWithdraw: Route<typeof ExceptionAction> & { params: typeof owned };
  exceptionsChangeRespond: Route<typeof RespondTransportChange> & { params: typeof owned };
  exceptionsChangeAgreementPreparation: { method: "GET"; path: string; purpose: "business"; startsNewBusiness: false; permission: "exceptions:read";
    summary: string; params: typeof owned; response: typeof TransportChangeAgreementPreparation };
  exceptionsChangeAgreementPreview: Route<typeof PreviewTransportChangeAgreement, typeof TransportChangeAgreementPreview> & { params: typeof owned };
  exceptionsChangeAgreementOffer: Route<typeof OfferTransportChangeAgreement> & { params: typeof owned };
  exceptionsChangeContractPreparation: { method: "GET"; path: string; purpose: "business"; startsNewBusiness: false; permission: "exceptions:read";
    summary: string; params: typeof owned; response: typeof TransportChangeContractPreparation };
  exceptionsChangeContractApply: Route<typeof ApplyTransportChangeContract> & { params: typeof owned };
  exceptionsChangeCommissionsPreparation: { method: "GET"; path: string; purpose: "business"; startsNewBusiness: false; permission: "exceptions:read";
    summary: string; params: typeof owned; response: typeof TransportChangeCommissionsPreparation };
  exceptionsChangeCommissionsApply: Route<typeof ApplyTransportChangeCommissions> & { params: typeof owned };
  exceptionsChangeCommissionsStatus: { method: "GET"; path: string; purpose: "business"; startsNewBusiness: false; permission: "exceptions:read";
    summary: string; params: typeof owned; response: typeof TransportChangeCommissionsStatus };
  customerChangePreview: Route<typeof PreviewTransportChange, typeof TransportChangeImpact>;
  customerChangeSave: Route<typeof SaveTransportChange>;
  customerChangeSubmit: Route<typeof SubmitTransportChange> & { params: typeof id };
  customerChangeRefresh: Route<typeof ExceptionAction> & { params: typeof id };
  customerChangeWithdraw: Route<typeof ExceptionAction> & { params: typeof id };
  customerChangeAgreementDecide: Route<typeof DecideTransportChangeAgreement> & { params: typeof id };
  customerChangeCommissionsStatus: { method: "GET"; path: string; purpose: "business"; startsNewBusiness: false; permission: "orders:self"; audience: "client";
    summary: string; params: typeof id; response: typeof TransportChangeCommissionsStatus };
}
const base = { method: "POST", purpose: "business", startsNewBusiness: false, response: ExceptionsReceiptSchema } as const,
  manage = { ...base, permission: "exceptions:manage" } as const, client = { ...base, permission: "orders:self", audience: "client" } as const;
export const TRANSPORT_CHANGES_HTTP: TransportChangesHttp = {
  exceptionsReversePlanChangePreparation: { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:manage", params: owned,
    response: ReversePlanChangePreparation, path: "enterprises/:enterpriseId/reverse-transport-plans/:id/change-preparation", summary: "原责任企业只读核完整逆向后继实物及待办，不写计划或释放占用" },
  exceptionsSupplierChangeOptions: { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:read", params: owned, response: SupplierChangeOptions,
    path: "enterprises/:enterpriseId/transport-waybills/:id/change-options", summary: "原本方运单变更申请最小范围，不开放整单资料" },
  exceptionsChangePreview: { ...base, permission: "exceptions:read", params: enterprise, body: PreviewTransportChange, response: TransportChangeImpact,
    path: "enterprises/:enterpriseId/transport-change-requests/preview", summary: "只读观察本合同变更影响" },
  exceptionsChangeSave: { ...manage, params: enterprise, body: SaveTransportChange, path: "enterprises/:enterpriseId/transport-change-requests", summary: "保存本合同企业变更申请草稿" },
  exceptionsChangeSubmit: { ...manage, params: owned, body: SubmitTransportChange, path: "enterprises/:enterpriseId/transport-change-requests/:id/submit", summary: "沿准确影响版本提交本人的变更申请" },
  exceptionsChangeRefresh: { ...manage, params: owned, body: ExceptionAction, path: "enterprises/:enterpriseId/transport-change-requests/:id/refresh", summary: "重核本人草稿当前影响并保存新版本" },
  exceptionsChangeWithdraw: { ...manage, params: owned, body: ExceptionAction, path: "enterprises/:enterpriseId/transport-change-requests/:id/withdraw", summary: "撤回本人的原变更申请，不改合同或外部占用" },
  exceptionsChangeRespond: { ...base, permission: "exceptions:confirm", params: owned, body: RespondTransportChange, path: "enterprises/:enterpriseId/transport-change-requests/:id/respond", summary: "原责任企业受理或拒绝申请，不代客户批准改约" },
  exceptionsChangeAgreementPreparation: { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:read", params: owned,
    response: TransportChangeAgreementPreparation, path: "enterprises/:enterpriseId/transport-change-requests/:id/agreement-preparation", summary: "原合同责任企业核当前未履行量与待确认方案" },
  exceptionsChangeAgreementPreview: { ...base, permission: "exceptions:read", params: owned, body: PreviewTransportChangeAgreement, response: TransportChangeAgreementPreview,
    path: "enterprises/:enterpriseId/transport-change-requests/:id/agreement-preview", summary: "只读核对变更方案量、费用依据和后续安排" },
  exceptionsChangeAgreementOffer: { ...base, permission: "exceptions:confirm", params: owned, body: OfferTransportChangeAgreement,
    path: "enterprises/:enterpriseId/transport-change-requests/:id/agreement-offer", summary: "原合同企业提出准确方案待货主确认，不实施改约或取消" },
  exceptionsChangeContractPreparation: { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:read", params: owned,
    response: TransportChangeContractPreparation, path: "enterprises/:enterpriseId/transport-change-requests/:id/contract-preparation", summary: "核对已确认的未履行减量及原合同实施接点" },
  exceptionsChangeContractApply: { ...base, permission: "exceptions:confirm", params: owned, body: ApplyTransportChangeContract,
    path: "enterprises/:enterpriseId/transport-change-requests/:id/contract-apply", summary: "同原事务追加未履行数量的合同调整，不代替运输或资金处置" },
  exceptionsChangeCommissionsPreparation: { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:read", params: owned,
    response: TransportChangeCommissionsPreparation, path: "enterprises/:enterpriseId/transport-change-requests/:id/commissions-preparation", summary: "核已确认范围内原委托版本和真实执行情况" },
  exceptionsChangeCommissionsApply: { ...base, permission: "exceptions:confirm", params: owned, body: ApplyTransportChangeCommissions,
    path: "enterprises/:enterpriseId/transport-change-requests/:id/commissions-apply", summary: "沿原计划动作取消未执行委托或申请对方确认取消" },
  exceptionsChangeCommissionsStatus: { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:read", params: owned,
    response: TransportChangeCommissionsStatus, path: "enterprises/:enterpriseId/transport-change-requests/:id/commissions-status", summary: "只读原取消及实际后继状态，不推定外部释放" },
  customerChangePreview: { ...client, body: PreviewTransportChange, response: TransportChangeImpact, path: "my/transport/change-requests/preview", summary: "本人只读核对合同变更影响" },
  customerChangeSave: { ...client, body: SaveTransportChange, path: "my/transport/change-requests", summary: "本人保存原合同变更或取消申请草稿" },
  customerChangeSubmit: { ...client, params: id, body: SubmitTransportChange, path: "my/transport/change-requests/:id/submit", summary: "本人核对原影响后正式提交申请" },
  customerChangeRefresh: { ...client, params: id, body: ExceptionAction, path: "my/transport/change-requests/:id/refresh", summary: "本人重核草稿当前影响，仍须另行提交" },
  customerChangeWithdraw: { ...client, params: id, body: ExceptionAction, path: "my/transport/change-requests/:id/withdraw", summary: "本人撤回原申请，不推定已退款" },
  customerChangeAgreementDecide: { ...client, params: id, body: DecideTransportChangeAgreement,
    path: "my/transport/change-requests/:id/agreement-decision", summary: "货主决定原企业所示方案，合同、货物、费用与资源结果仍分别实施" },
  customerChangeCommissionsStatus: { method: "GET", purpose: "business", startsNewBusiness: false, permission: "orders:self", audience: "client", params: id,
    response: TransportChangeCommissionsStatus, path: "my/transport/change-requests/:id/commissions-status", summary: "本人只读本合同原取消及当前结果，不开放采购细节" }
};
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export type TransportChangesHandlers = { [K in keyof TransportChangesHttp]: Handler };
export function createTransportChangesHandlers(service: MultimodalExceptionsService): TransportChangesHandlers {
  return {
    exceptionsReversePlanChangePreparation: (principal, params) => { const p = owned.parse(params); return service.changes.prepareReversePlan(principal, p.enterpriseId, p.id); },
    exceptionsSupplierChangeOptions: (principal, params) => { const p = owned.parse(params); return service.changes.supplierOptions(principal, p.enterpriseId, p.id); },
    exceptionsChangePreview: (principal, params, input) => service.changes.preview(principal, enterprise.parse(params).enterpriseId, input),
    exceptionsChangeSave: (principal, params, input) => service.changes.save(principal, enterprise.parse(params).enterpriseId, input),
    exceptionsChangeSubmit: (principal, params, input) => { const p = owned.parse(params); return service.changes.submit(principal, p.enterpriseId, p.id, input); },
    exceptionsChangeRefresh: (principal, params, input) => { const p = owned.parse(params); return service.changes.refresh(principal, p.enterpriseId, p.id, input); },
    exceptionsChangeWithdraw: (principal, params, input) => { const p = owned.parse(params); return service.changes.withdraw(principal, p.enterpriseId, p.id, input); },
    exceptionsChangeRespond: (principal, params, input) => { const p = owned.parse(params); return service.changes.respond(principal, p.enterpriseId, p.id, input); },
    exceptionsChangeAgreementPreparation: (principal, params) => { const p = owned.parse(params); return service.changes.agreements.preparation(principal, p.enterpriseId, p.id); },
    exceptionsChangeAgreementPreview: (principal, params, input) => { const p = owned.parse(params); return service.changes.agreements.preview(principal, p.enterpriseId, p.id, input); },
    exceptionsChangeAgreementOffer: (principal, params, input) => { const p = owned.parse(params); return service.changes.agreements.offer(principal, p.enterpriseId, p.id, input); },
    exceptionsChangeContractPreparation: (principal, params) => { const p = owned.parse(params); return service.changes.agreements.contract.preparation(principal, p.enterpriseId, p.id); },
    exceptionsChangeContractApply: (principal, params, input) => { const p = owned.parse(params); return service.changes.agreements.contract.apply(principal, p.enterpriseId, p.id, input); },
    exceptionsChangeCommissionsPreparation: (principal, params) => { const p = owned.parse(params); return service.changes.agreements.commissions.preparation(principal, p.enterpriseId, p.id); },
    exceptionsChangeCommissionsApply: (principal, params, input) => { const p = owned.parse(params); return service.changes.agreements.commissions.apply(principal, p.enterpriseId, p.id, input); },
    exceptionsChangeCommissionsStatus: (principal, params) => { const p = owned.parse(params); return service.changes.agreements.commissions.status(principal, p.enterpriseId, p.id); },
    customerChangePreview: (principal, input) => service.changes.preview(principal, null, input),
    customerChangeSave: (principal, input) => service.changes.save(principal, null, input),
    customerChangeSubmit: (principal, params, input) => service.changes.submit(principal, null, id.parse(params).id, input),
    customerChangeRefresh: (principal, params, input) => service.changes.refresh(principal, null, id.parse(params).id, input),
    customerChangeWithdraw: (principal, params, input) => service.changes.withdraw(principal, null, id.parse(params).id, input),
    customerChangeAgreementDecide: (principal, params, input) => service.changes.agreements.decide(principal, id.parse(params).id, input),
    customerChangeCommissionsStatus: (principal, params) => service.changes.agreements.commissions.status(principal, null, id.parse(params).id)
  };
}

/** 索赔普通接口与受控工具共用原服务；客户看对客赔付，企业内部追偿另受当前合同权限。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ExceptionAction, ExceptionsReceiptSchema, type ExceptionPermission } from "./contracts";
import { ClaimFinanceStatusSchema, ClaimPreparationSchema, DecideTransportClaim, OfferTransportClaim, ReferencedClaimPolicyQuery, ReferencedClaimPolicyRecord,
  RegisterClaimDecision, SubmitSupplierRecovery, SubmitTransportClaim } from "./claim-contracts";
import type { MultimodalExceptionsService } from "./service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), id = z.object({ id: z.string().uuid() }).strict(), owned = enterprise.extend(id.shape);
type Endpoint<Response extends z.ZodTypeAny> = { method: "GET" | "POST"; path: string; purpose: "business"; startsNewBusiness: false;
  permission: ExceptionPermission | "orders:self"; summary: string; response: Response; audience?: "client" };
type Write<Body extends z.ZodTypeAny> = Endpoint<typeof ExceptionsReceiptSchema> & { body: Body };
export interface TransportClaimsHttp {
  exceptionsClaimPreparation: Endpoint<typeof ClaimPreparationSchema> & { params: typeof owned };
  exceptionsClaimFinance: Endpoint<typeof ClaimFinanceStatusSchema> & { params: typeof owned };
  exceptionsClaimSubmit: Write<typeof SubmitTransportClaim> & { params: typeof enterprise };
  exceptionsClaimRecover: Write<typeof SubmitSupplierRecovery> & { params: typeof enterprise };
  exceptionsClaimOffer: Write<typeof OfferTransportClaim> & { params: typeof owned };
  exceptionsClaimDecision: Write<typeof RegisterClaimDecision> & { params: typeof owned };
  exceptionsClaimReject: Write<typeof ExceptionAction> & { params: typeof owned };
  exceptionsClaimWithdraw: Write<typeof ExceptionAction> & { params: typeof owned };
  customerClaimPreparation: Endpoint<typeof ClaimPreparationSchema> & { params: typeof id };
  customerClaimFinance: Endpoint<typeof ClaimFinanceStatusSchema> & { params: typeof id };
  customerClaimReferencedPolicy: Endpoint<typeof ReferencedClaimPolicyRecord> & { params: typeof id; query: typeof ReferencedClaimPolicyQuery };
  customerClaimSubmit: Write<typeof SubmitTransportClaim>;
  customerClaimDecision: Write<typeof DecideTransportClaim> & { params: typeof id };
  customerClaimWithdraw: Write<typeof ExceptionAction> & { params: typeof id };
}
const read = { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:read" } as const,
  write = { ...read, method: "POST", permission: "exceptions:manage", response: ExceptionsReceiptSchema } as const,
  customer = { permission: "orders:self", audience: "client" } as const;
export const TRANSPORT_CLAIMS_HTTP: TransportClaimsHttp = {
  exceptionsClaimPreparation: { ...read, path: "enterprises/:enterpriseId/transport-incidents/:id/claim-preparation", params: owned, response: ClaimPreparationSchema, summary: "本异常原货物、保单和委托范围" },
  exceptionsClaimFinance: { ...read, path: "enterprises/:enterpriseId/transport-claims/:id/finance", params: owned, response: ClaimFinanceStatusSchema, summary: "读取原赔付或追偿费用连接状态" },
  exceptionsClaimSubmit: { ...write, path: "enterprises/:enterpriseId/transport-claims", params: enterprise, body: SubmitTransportClaim, summary: "登记客户原赔付申请，不裁定责任" },
  exceptionsClaimRecover: { ...write, path: "enterprises/:enterpriseId/transport-recoveries", params: enterprise, body: SubmitSupplierRecovery, summary: "沿客户已确认赔付与真实委托发起追偿" },
  exceptionsClaimOffer: { ...write, permission: "exceptions:confirm", path: "enterprises/:enterpriseId/transport-claims/:id/offer", params: owned, body: OfferTransportClaim, summary: "提出实际责任及金额方案，待对方确认" },
  exceptionsClaimDecision: { ...write, permission: "exceptions:confirm", path: "enterprises/:enterpriseId/transport-claims/:id/decision-external", params: owned, body: RegisterClaimDecision, summary: "登记原对方精确方案签署凭据" },
  exceptionsClaimReject: { ...write, permission: "exceptions:confirm", path: "enterprises/:enterpriseId/transport-claims/:id/reject", params: owned, body: ExceptionAction, summary: "责任企业说明依据拒绝原申请" },
  exceptionsClaimWithdraw: { ...write, path: "enterprises/:enterpriseId/transport-claims/:id/withdraw", params: owned, body: ExceptionAction, summary: "原登记人在原入口撤回未确认索赔" },
  customerClaimPreparation: { ...read, ...customer, path: "my/transport/incidents/:id/claim-preparation", params: id, response: ClaimPreparationSchema, summary: "本人异常原合同索赔范围" },
  customerClaimFinance: { ...read, ...customer, path: "my/transport/claims/:id/finance", params: id, response: ClaimFinanceStatusSchema, summary: "本人赔付原费用状态，不公开供应商追偿" },
  customerClaimReferencedPolicy: { ...read, ...customer, path: "my/transport/claims/:id/referenced-policy", params: id, query: ReferencedClaimPolicyQuery,
    response: ReferencedClaimPolicyRecord, summary: "沿本人当前索赔读取获权的原保单引用修订" },
  customerClaimSubmit: { ...write, ...customer, path: "my/transport/claims", body: SubmitTransportClaim, summary: "本人向相应合同责任企业提交索赔" },
  customerClaimDecision: { ...write, ...customer, path: "my/transport/claims/:id/decide", params: id, body: DecideTransportClaim, summary: "本人确认或拒绝本版本赔付方案" },
  customerClaimWithdraw: { ...write, ...customer, path: "my/transport/claims/:id/withdraw", params: id, body: ExceptionAction, summary: "本人撤回未确认索赔" }
};
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export type TransportClaimsHandlers = { [K in keyof TransportClaimsHttp]: Handler };
export function createTransportClaimsHandlers(service: MultimodalExceptionsService): TransportClaimsHandlers {
  return {
    exceptionsClaimPreparation: (principal, params) => { const p = owned.parse(params); return service.claims.preparation(principal, p.enterpriseId, p.id); },
    exceptionsClaimFinance: (principal, params) => { const p = owned.parse(params); return service.claims.finance(principal, p.enterpriseId, p.id); },
    exceptionsClaimSubmit: (principal, params, input) => service.claims.submit(principal, enterprise.parse(params).enterpriseId, input),
    exceptionsClaimRecover: (principal, params, input) => service.claims.recover(principal, enterprise.parse(params).enterpriseId, input),
    exceptionsClaimOffer: (principal, params, input) => { const p = owned.parse(params); return service.claims.offer(principal, p.enterpriseId, p.id, input); },
    exceptionsClaimDecision: (principal, params, input) => { const p = owned.parse(params); return service.claims.registerDecision(principal, p.enterpriseId, p.id, input); },
    exceptionsClaimReject: (principal, params, input) => { const p = owned.parse(params); return service.claims.reject(principal, p.enterpriseId, p.id, input); },
    exceptionsClaimWithdraw: (principal, params, input) => { const p = owned.parse(params); return service.claims.withdraw(principal, p.enterpriseId, p.id, input); },
    customerClaimPreparation: (principal, params) => service.claims.preparation(principal, null, id.parse(params).id),
    customerClaimFinance: (principal, params) => service.claims.finance(principal, null, id.parse(params).id),
    customerClaimReferencedPolicy: (principal, params, input) => service.claims.referencedPolicy(principal, id.parse(params).id, input),
    customerClaimSubmit: (principal, input) => service.claims.submit(principal, null, input),
    customerClaimDecision: (principal, params, input) => service.claims.decide(principal, id.parse(params).id, input),
    customerClaimWithdraw: (principal, params, input) => service.claims.withdraw(principal, null, id.parse(params).id, input)
  };
}

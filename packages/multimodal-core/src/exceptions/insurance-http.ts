/** 普通保险登记只调用原异常服务；核验/撤保须企业当前confirm权限，客户只能登记或撤回本人草稿。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ExceptionAction, ExceptionsReceiptSchema, type ExceptionPermission } from "./contracts";
import { CancelInsurancePolicy, InsuranceCoverageQuery, InsuranceCoverageSchema, InsuranceOptionsSchema, SaveInsurancePolicy, VerifyInsurancePolicy } from "./insurance-contracts";
import type { MultimodalExceptionsService } from "./service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), id = z.object({ id: z.string().uuid() }).strict(), owned = enterprise.extend(id.shape),
  options = z.object({ orderId: z.string().uuid(), scope: z.enum(["contract", "project"]).default("contract") }).strict();
type Endpoint<Response extends z.ZodTypeAny> = { method: "GET" | "POST"; path: string; purpose: "business"; startsNewBusiness: false;
  permission: ExceptionPermission | "orders:self"; summary: string; response: Response; audience?: "client" };
type Write<Body extends z.ZodTypeAny> = Endpoint<typeof ExceptionsReceiptSchema> & { body: Body };
export interface TransportInsuranceHttp {
  exceptionsInsuranceOptions: Endpoint<typeof InsuranceOptionsSchema> & { params: typeof enterprise; query: typeof options };
  exceptionsInsuranceCoverage: Endpoint<typeof InsuranceCoverageSchema> & { params: typeof enterprise; query: typeof InsuranceCoverageQuery };
  exceptionsInsuranceSave: Write<typeof SaveInsurancePolicy> & { params: typeof enterprise };
  exceptionsInsuranceVerify: Write<typeof VerifyInsurancePolicy> & { params: typeof owned };
  exceptionsInsuranceCancel: Write<typeof CancelInsurancePolicy> & { params: typeof owned };
  exceptionsInsuranceWithdraw: Write<typeof ExceptionAction> & { params: typeof owned };
  customerInsuranceOptions: Endpoint<typeof InsuranceOptionsSchema> & { query: typeof options };
  customerInsuranceCoverage: Endpoint<typeof InsuranceCoverageSchema> & { query: typeof InsuranceCoverageQuery };
  customerInsuranceSave: Write<typeof SaveInsurancePolicy>;
  customerInsuranceWithdraw: Write<typeof ExceptionAction> & { params: typeof id };
}
const read = { method: "GET", purpose: "business", startsNewBusiness: false, permission: "exceptions:read" } as const,
  write = { ...read, method: "POST", permission: "exceptions:manage", response: ExceptionsReceiptSchema } as const,
  customer = { permission: "orders:self", audience: "client" } as const;
export const TRANSPORT_INSURANCE_HTTP: TransportInsuranceHttp = {
  exceptionsInsuranceOptions: { ...read, path: "enterprises/:enterpriseId/transport-insurance/options", params: enterprise, query: options, response: InsuranceOptionsSchema, summary: "本合同真实保险登记范围" },
  exceptionsInsuranceCoverage: { ...read, path: "enterprises/:enterpriseId/transport-insurance/coverage", params: enterprise, query: InsuranceCoverageQuery, response: InsuranceCoverageSchema, summary: "本合同逐段逐货物保险覆盖证据" },
  exceptionsInsuranceSave: { ...write, path: "enterprises/:enterpriseId/transport-insurance", params: enterprise, body: SaveInsurancePolicy, summary: "登记本合同原保单草稿" },
  exceptionsInsuranceVerify: { ...write, permission: "exceptions:confirm", path: "enterprises/:enterpriseId/transport-insurance/:id/verify", params: owned, body: VerifyInsurancePolicy, summary: "核验原保险人保单凭据，不自动投保" },
  exceptionsInsuranceCancel: { ...write, permission: "exceptions:confirm", path: "enterprises/:enterpriseId/transport-insurance/:id/cancel", params: owned, body: CancelInsurancePolicy, summary: "登记原保险人已生效撤保凭据" },
  exceptionsInsuranceWithdraw: { ...write, path: "enterprises/:enterpriseId/transport-insurance/:id/withdraw", params: owned, body: ExceptionAction, summary: "原登记人撤回未核验草稿" },
  customerInsuranceOptions: { ...read, ...customer, path: "my/transport/insurance/options", query: options, response: InsuranceOptionsSchema, summary: "货主原合同或项目保险范围" },
  customerInsuranceCoverage: { ...read, ...customer, path: "my/transport/insurance/coverage", query: InsuranceCoverageQuery, response: InsuranceCoverageSchema, summary: "本人合同逐段保险证据与缺口" },
  customerInsuranceSave: { ...write, ...customer, path: "my/transport/insurance", body: SaveInsurancePolicy, summary: "货主登记已有保单或统一项目保单草稿" },
  customerInsuranceWithdraw: { ...write, ...customer, path: "my/transport/insurance/:id/withdraw", params: id, body: ExceptionAction, summary: "本人撤回未核验保单登记" }
};
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export type TransportInsuranceHandlers = { [K in keyof TransportInsuranceHttp]: Handler };
export function createTransportInsuranceHandlers(service: MultimodalExceptionsService): TransportInsuranceHandlers {
  return {
    exceptionsInsuranceOptions: (principal, params, input) => { const q = options.parse(input); return service.insurance.options(principal, enterprise.parse(params).enterpriseId, q.orderId, q.scope); },
    exceptionsInsuranceCoverage: (principal, params, input) => service.insurance.coverage(principal, enterprise.parse(params).enterpriseId, input),
    exceptionsInsuranceSave: (principal, params, input) => service.insurance.save(principal, enterprise.parse(params).enterpriseId, input),
    exceptionsInsuranceVerify: (principal, params, input) => { const p = owned.parse(params); return service.insurance.verify(principal, p.enterpriseId, p.id, input); },
    exceptionsInsuranceCancel: (principal, params, input) => { const p = owned.parse(params); return service.insurance.cancel(principal, p.enterpriseId, p.id, input); },
    exceptionsInsuranceWithdraw: (principal, params, input) => { const p = owned.parse(params); return service.insurance.withdraw(principal, p.enterpriseId, p.id, input); },
    customerInsuranceOptions: (principal, input) => { const q = options.parse(input); return service.insurance.options(principal, null, q.orderId, q.scope); },
    customerInsuranceCoverage: (principal, input) => service.insurance.coverage(principal, null, input),
    customerInsuranceSave: (principal, input) => service.insurance.save(principal, null, input),
    customerInsuranceWithdraw: (principal, params, input) => service.insurance.withdraw(principal, null, id.parse(params).id, input)
  };
}

/** 财务客户适配共用原请求端口与操作寿命。只保存安全定位；不保存身份、请求正文或建立第二操作账。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientLifetime, type ClientOperationReference, type ClientOperationResult,
  type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "../orders/client";
import { CustomerFinanceTarget } from "./customer-contracts";
import type { ChargeCollection } from "./contracts";
export type FinanceClientRequest = OrdersClientRequest;
export const ClientRecordId = z.string().uuid();
export const FinanceTarget = CustomerFinanceTarget.extend({ kind: z.enum(["business", "statement", "movement", "payment-order", "invoice-charge", "invoice-merge", "invoice-book", "coupon-rule", "exchange"]),
  id: ClientRecordId, relatedId: ClientRecordId.optional(), businessKind: z.enum(["transport", "service"]).optional(),
  selection: z.string().regex(/^[0-9a-f]{64}$/).optional() }).strict()
  .refine(value => value.kind === "invoice-merge" ? Boolean(value.selection && !value.relatedId && !value.businessKind) : value.selection === undefined);
export type FinanceTarget = z.infer<typeof FinanceTarget>;
export function currentFinance(scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied");
}
export function financeScope(request: ClientPageRequest) {
  return CustomerFinanceTarget.parse({ enterpriseId: request.params.enterpriseId, customerId: request.params.customerId });
}
export const customerPath = (target: z.infer<typeof CustomerFinanceTarget>) => `/enterprises/${target.enterpriseId}/customers/${target.customerId}`;
export function financeTarget(reference: ClientOperationReference): FinanceTarget {
  ClientRecordId.parse(reference.operationKey);
  if (reference.coreId !== "multimodal" || reference.targetId.length > 256) throw new ClientError("denied");
  return FinanceTarget.parse(JSON.parse(reference.targetId));
}
export function observedFinance<Schema extends z.ZodTypeAny>(request: ClientPageRequest, schema: Schema): z.infer<Schema> {
  if (!request.actionBasis) throw new ClientError("unavailable");
  return schema.parse(JSON.parse(request.actionBasis));
}
export function sameFinanceScope(actual: { enterpriseId: string; customerId: string }, expected: { enterpriseId: string; customerId: string }) {
  if (actual.enterpriseId !== expected.enterpriseId || actual.customerId !== expected.customerId) throw new ClientError("unavailable");
}
export async function readFinance(http: FinanceClientRequest, path: string, scope: ClientScope, lifetime: ClientLifetime, query?: Record<string, unknown>) {
  currentFinance(scope, lifetime); const value = await http.request(path, { method: "get", query }, lifetime); currentFinance(scope, lifetime); return value;
}
export function financeTimestamp(value: string) {
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error("请填写含时区的真实日期时间");
  return new Date(value).toISOString();
}
export function chargeCollectionText(value: ChargeCollection) {
  if (value.status === "due") return `已到期，本次可安排 ${value.reminderGross} 元`;
  if (value.status === "verify_original") return {
    payment_result: "原付款结果或到账核销待核，先核对原付款明细",
    bank_evidence: "本合同转账凭证待核，先核对原款项",
    unallocated_receipt: "本合同有已核实收款尚可核销，先核对原款项"
  }[value.issue];
  return { not_due: "未到期", due_unconfirmed: "到期日待核实", no_outstanding: "无待催金额", awaiting_payment: "先按原待付明细办理",
    disputed: "未清金额有异议，先核对原账单", unavailable: "当前可付金额待核" }[value.status];
}
export const chargePaymentNeedsReview = (value: ChargeCollection | null | undefined) => Boolean(value
  && ["verify_original", "awaiting_payment", "disputed", "unavailable", "no_outstanding"].includes(value.status));
export const financeSourceLabel = (value: { revision: number | null; sourceUpdatedAt: string | null }) =>
  `版本 ${value.revision ?? "未记录"}；来源更新 ${value.sourceUpdatedAt ?? "未记录"}`;
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
export function prepareFinance(http: FinanceClientRequest, routeId: string, actionId: string,
  build: (request: ClientPageRequest, values: Readonly<Record<string, string>>, operationId: string) => { target: FinanceTarget; path: string; body: unknown },
  project: (raw: unknown, reference: ClientOperationReference, scope: ClientScope) => ClientOperationResult | Promise<ClientOperationResult>,
  readReceipt: ClientAction["readReceipt"]): ClientAction["prepare"] {
  return async (request, values, scope, lifetime) => {
    currentFinance(scope, lifetime);
    const operationId = crypto.randomUUID(), command = build(request, values, operationId), target = FinanceTarget.parse(command.target);
    const reference: ClientOperationReference = Object.freeze({ coreId: "multimodal", routeId, actionId, operationKey: operationId, targetId: JSON.stringify(target) });
    if (reference.targetId.length > 256) throw new ClientError("unavailable");
    const body = JSON.parse(JSON.stringify(command.body)); let dispatched = false;
    return { reference, execute: async active => {
      currentFinance(scope, active);
      if (dispatched) return readReceipt(reference, scope, active);
      dispatched = true;
      try {
        const value = await http.request(command.path, { method: "post", body, retryAuthentication: false }, active);
        currentFinance(scope, active); const result = await project(value, reference, scope); currentFinance(scope, active); return result;
      } catch (error) {
        currentFinance(scope, active);
        return rejected(error) ? { status: "rejected", reference, message: "原服务拒绝本次办理，请重新读取当前权限、版本和业务条件。" } : { status: "unknown", reference };
      }
    } };
  };
}

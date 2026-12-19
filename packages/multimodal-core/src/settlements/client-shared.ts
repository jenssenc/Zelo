/** 财务客户适配共用原请求端口与操作寿命。只保存安全定位；不保存身份、请求正文或建立第二操作账。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientLifetime, type ClientOperationReference, type ClientOperationResult,
  type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "../orders/client";
import { CustomerFinanceTarget } from "./customer-contracts";
export type FinanceClientRequest = OrdersClientRequest;
export const ClientRecordId = z.string().uuid();
export const FinanceTarget = CustomerFinanceTarget.extend({ kind: z.enum(["business", "statement", "movement", "payment-order", "invoice-charge", "invoice-book", "coupon-rule", "exchange"]),
  id: ClientRecordId, relatedId: ClientRecordId.optional(), businessKind: z.enum(["transport", "service"]).optional() }).strict();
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
export const financeSourceLabel = (value: { revision: number | null; sourceUpdatedAt: string | null }) =>
  `版本 ${value.revision ?? "未记录"}；来源更新 ${value.sourceUpdatedAt ?? "未记录"}`;
function rejected(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
export function prepareFinance(http: FinanceClientRequest, routeId: string, actionId: string,
  build: (request: ClientPageRequest, values: Readonly<Record<string, string>>, operationId: string) => { target: FinanceTarget; path: string; body: unknown },
  project: (raw: unknown, reference: ClientOperationReference, scope: ClientScope) => ClientOperationResult,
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
        currentFinance(scope, active); return project(value, reference, scope);
      } catch (error) {
        currentFinance(scope, active);
        return rejected(error) ? { status: "rejected", reference, message: "原服务拒绝本次办理，请重新读取当前权限、版本和业务条件。" } : { status: "unknown", reference };
      }
    } };
  };
}

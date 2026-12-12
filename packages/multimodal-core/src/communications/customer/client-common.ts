/** 公共Client动作适配：准备绑定已看版本，仅发送一次；失应答只回读原操作，不持久化表单正文。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientOperationResult,
  type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { CommunicationReceipt, CommunicationReceiptLookup } from "../contracts";
import { CustomerMessageTopic } from "./contracts";
export interface CustomerCommunicationClientRequest {
  request(path: string, options: { method: "get" | "post"; query?: Record<string, unknown>; body?: unknown; retryAuthentication?: false }, lifetime: ClientLifetime): Promise<unknown>;
}
export const CUSTOMER_COMMUNICATION_ROUTES = { inbox: "customer-communications-inbox", message: "customer-communications-message",
  subscriptions: "customer-communications-subscriptions", subscription: "customer-communications-subscription",
  support: "customer-communications-support", detail: "customer-communications-support-detail", choose: "customer-communications-support-choose",
  subjects: "customer-communications-support-subjects", create: "customer-communications-support-create", reply: "customer-communications-support-reply",
  close: "customer-communications-support-close", reopen: "customer-communications-support-reopen" } as const;
export const label = (value: string) => ({ "zh-CN": value, "en-US": value });
export function current(scope: ClientScope, lifetime: ClientLifetime) { lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied"); }
export const offsetOf = (request: ClientPageRequest) => z.coerce.number().int().min(0).max(1000000).parse(request.params.offset ?? 0);
export const idOf = (request: ClientPageRequest) => z.string().uuid().parse(request.params.id);
export function pagination(items: ClientItem[], routeId: string, params: Record<string, string>, offset: number, total: number) {
  if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId, params: { ...params, offset: String(Math.max(0, offset - 20)) } } });
  if (offset + 20 < total) items.push({ id: "next", title: "下一页", destination: { routeId, params: { ...params, offset: String(offset + 20) } } });
}
const actions = {
  [CUSTOMER_COMMUNICATION_ROUTES.message]: ["read", "unread", "archive", "restore", "clear"],
  [CUSTOMER_COMMUNICATION_ROUTES.subscription]: ["enable", "disable"],
  [CUSTOMER_COMMUNICATION_ROUTES.create]: ["create-support"],
  [CUSTOMER_COMMUNICATION_ROUTES.reply]: ["reply"], [CUSTOMER_COMMUNICATION_ROUTES.close]: ["close"], [CUSTOMER_COMMUNICATION_ROUTES.reopen]: ["reopen"]
} as const;
function family(reference: ClientOperationReference) {
  if (reference.coreId !== "multimodal" || !(actions as Record<string, readonly string[]>)[reference.routeId]?.includes(reference.actionId)) throw new ClientError("denied");
  z.string().uuid().parse(reference.operationKey);
  if (reference.actionId === "create-support") { if (reference.targetId !== "new-support") throw new ClientError("denied"); }
  else if (reference.routeId === CUSTOMER_COMMUNICATION_ROUTES.subscription) CustomerMessageTopic.parse(reference.targetId);
  else z.string().uuid().parse(reference.targetId);
  return reference.routeId === CUSTOMER_COMMUNICATION_ROUTES.message ? "inbox"
    : reference.routeId === CUSTOMER_COMMUNICATION_ROUTES.subscription ? "subscription" : "support";
}
const rejected = (error: unknown) => {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["state_conflict", "revision_conflict"].includes(response.data?.code ?? "");
};
type Command = { path: string; body: unknown; targetId: string };
type Build = (request: ClientPageRequest, values: Readonly<Record<string, string>>, scope: ClientScope, lifetime: ClientLifetime, operationId: string) => Promise<Command>;
export function createCustomerCommunicationTransport(http: CustomerCommunicationClientRequest) {
  const read = async (path: string, scope: ClientScope, lifetime: ClientLifetime, query?: Record<string, unknown>) => {
    current(scope, lifetime); const result = await http.request(`/my/messages/${path}`, { method: "get", query }, lifetime); current(scope, lifetime); return result;
  };
  const accept = (input: unknown, reference: ClientOperationReference, scope: ClientScope): ClientOperationResult => {
    const receipt = CommunicationReceipt.parse(input), value = receipt.communications, domain = family(reference);
    if (receipt.tenantId !== scope.principal.tenantId || receipt.operationId !== reference.operationKey || value.actorAudience !== "client"
      || value.kind !== (domain === "inbox" ? "messages" : domain) || value.action !== (domain === "subscription" ? "subscribe" : reference.actionId === "create-support" ? "create" : reference.actionId)
      || reference.actionId === "create-support" && (reference.targetId !== "new-support" || value.revision !== 1)
      || reference.actionId !== "create-support" && value.id !== reference.targetId
      || domain === "inbox" && (value.targets.length !== 1 || value.targets[0].id !== reference.targetId || value.targets[0].revision !== value.revision)) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: domain === "support" ? `原工单 ${value.id} 的办理已记录，请查看当前处理进度。`
      : domain === "subscription" ? "原站内业务订阅已保存。" : reference.actionId === "clear" ? "已从本人消息中清空，原业务与投递证据保留。" : "本人消息状态已保存。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    current(scope, lifetime); const domain = family(reference), lookup = CommunicationReceiptLookup.parse(await read(`${domain}-operations/${reference.operationKey}`, scope, lifetime));
    return lookup.status === "recorded" ? accept(lookup.receipt, reference, scope) : { status: "unknown", reference };
  };
  const prepare = (routeId: string, actionId: string, build: Build): ClientAction["prepare"] => async (request, values, scope, lifetime) => {
    current(scope, lifetime); const operationId = crypto.randomUUID(), command = await build(request, values, scope, lifetime, operationId); current(scope, lifetime);
    const reference: ClientOperationReference = Object.freeze({ coreId: "multimodal", routeId, actionId, targetId: command.targetId, operationKey: operationId });
    family(reference); const body: unknown = JSON.parse(JSON.stringify(command.body)); let dispatched = false;
    return { reference, async execute(nextLifetime) {
      current(scope, nextLifetime);
      if (dispatched) return readReceipt(reference, scope, nextLifetime);
      dispatched = true;
      try { const result = await http.request(`/my/messages/${command.path}`, { method: "post", body, retryAuthentication: false }, nextLifetime);
        current(scope, nextLifetime); return accept(result, reference, scope); }
      catch (error) { current(scope, nextLifetime); return rejected(error) ? { status: "rejected" as const, reference, message: "本次办理未保存，请保留输入并核对当前权限、对象和版本。" } : { status: "unknown" as const, reference }; }
    } };
  };
  return { read, prepare, readReceipt };
}
export type CustomerCommunicationTransport = ReturnType<typeof createCustomerCommunicationTransport>;

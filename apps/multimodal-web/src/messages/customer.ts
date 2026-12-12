/** 既有CustomerWebsite的消息/客服贡献；宿主注入正式Core Client路由，复用唯一会话和公共UI。 */
import { z } from "zod";
import { ClientError, type ClientAccessPort, type ClientContribution, type ClientRoute, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import { CUSTOMER_COMMUNICATION_ROUTES as support } from "@rental-os/multimodal-core/client-communications";
import { INBOX_BATCH_ROUTE, inboxFilters } from "./inbox-batch";

const responseActions = { [support.reply]: "reply", [support.close]: "close", [support.reopen]: "reopen" } as const;
function responseAction(routeId: string) { return Object.hasOwn(responseActions, routeId) ? responseActions[routeId as keyof typeof responseActions] : undefined; }
const supportId = z.string().uuid();
function messageDetailUnavailable(error: unknown) {
  if (error instanceof ClientError) return error.code === "unavailable";
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
  return response?.status === 404 && response.data?.code === "not_found";
}

// 装配层通过正式client-communications出口传入原路由，共用同一会话与准入。
export function createCustomerMessagesConsumer(routes: readonly ClientRoute[], session: ClientSessionPort): {
  contribution: ClientContribution; access: ClientAccessPort;
} {
  if (!routes.length || new Set(routes.map(route => route.id)).size !== routes.length
    || routes.some(route => !route.id.startsWith("customer-communications-"))) throw new Error("客户消息路由贡献不符");
  const detail = routes.find(route => route.id === support.detail);
  const singleSubscription = routes.find(route => route.id === support.subscription);
  const selected = routes.map(route => {
    if (route.id === support.subscriptions && singleSubscription) {
      const enableAct = singleSubscription.actions?.find(a => a.id === "enable");
      const disableAct = singleSubscription.actions?.find(a => a.id === "disable");
      if (enableAct && disableAct) {
        return {
          ...route,
          actions: [
            ...(route.actions ?? []),
            {
              id: "toggle-topic",
              label: { "zh-CN": "切换事件通知开关", "en-US": "Toggle event notification" },
              fields: [
                { name: "topic", label: { "zh-CN": "事件类型", "en-US": "Topic" }, kind: "text", required: true, maxLength: 64 },
                { name: "enabled", label: { "zh-CN": "开关状态", "en-US": "Enabled" }, kind: "text", required: true, maxLength: 8 },
              ],
              async prepare(_request, values, scope, lifetime) {
                lifetime.assertCurrent();
                const topic = z.string().min(1).max(64).parse(values.topic);
                const wantEnabled = values.enabled === "1" || values.enabled === "true";
                const subRequest = { params: { topic }, search: "" };
                const subPage = await singleSubscription.load(subRequest, scope, lifetime);
                lifetime.assertCurrent();
                const delegate = wantEnabled ? enableAct : disableAct;
                const prepared = await delegate.prepare({ ...subRequest, actionBasis: subPage.actionBasis }, {}, scope, lifetime);
                lifetime.assertCurrent();
                const outwardRef = Object.freeze({
                  ...prepared.reference,
                  routeId: support.subscriptions,
                  actionId: "toggle-topic",
                });
                return {
                  reference: outwardRef,
                  async execute(currentLife) {
                    const res = await prepared.execute(currentLife);
                    return { ...res, reference: outwardRef };
                  },
                };
              },
              async readReceipt(reference, scope, lifetime) {
                const innerRef = Object.freeze({
                  ...reference,
                  routeId: support.subscription,
                  actionId: "enable",
                });
                const res = await enableAct.readReceipt(innerRef, scope, lifetime);
                return { ...res, reference };
              },
            },
          ],
        } satisfies ClientRoute;
      }
    }
    if (route.id === support.inbox) return { ...route, async load(request, scope, lifetime) {
      const page = await route.load(request, scope, lifetime); lifetime.assertCurrent();
      return { ...page, items: [{ id: "batch", title: "批量管理当前页消息", destination: { routeId: INBOX_BATCH_ROUTE, params: inboxFilters(request) } }, ...page.items] };
    } } satisfies ClientRoute;
    if (route.id === support.message) return { ...route, async load(request, scope, lifetime) {
      const page = await route.load(request, scope, lifetime); lifetime.assertCurrent();
      return { ...page, description: "已读状态以服务端保存为准；个人清空不删除业务证据。" };
    } } satisfies ClientRoute;
    const response = responseAction(route.id);
    if (!detail || !response) return route;
    return { ...route, async load(request, scope, lifetime) {
      const id = supportId.parse(request.params.id);
      const back = { id: "original-support", title: "返回原工单进度", destination: { routeId: support.detail, params: { id } } };
      try {
        const page = await route.load(request, scope, lifetime); lifetime.assertCurrent();
        return { ...page, items: [...page.items, back] };
      } catch (error) {
        lifetime.assertCurrent();
        if (!(error instanceof ClientError) || error.code !== "unavailable") throw error;
        // 原工单确认动作已撤下时才切为只读。暂时读取失败不能冒充工单状态变化。
        const original = await detail.load(request, scope, lifetime); lifetime.assertCurrent();
        if (original.items.some(item => item.id === `action-${response}` && item.destination?.routeId === route.id && item.destination.params?.id === id))
          throw error;
        return { ...original, description: ["此操作已不适用于当前工单。", original.description].filter(Boolean).join(" "),
          actionBasis: undefined, availableActionIds: [], items: [...original.items, back] };
      }
    } } satisfies ClientRoute;
  });
  const contribution: ClientContribution = { coreId: "multimodal", version: "0.1.0", audience: "client", routes: selected };
  const access: ClientAccessPort = { async authorize(request, lifetime) {
    lifetime.assertCurrent(); const current = session.getSnapshot(), route = selected.find(value => value.id === request.routeId);
    if (!route || request.coreId !== "multimodal" || request.scope.principal.audience !== "client" || current.status !== "authenticated"
      || current.scope.principal.audience !== "client" || current.scope.principal.tenantId !== request.scope.principal.tenantId
      || current.scope.principal.subjectId !== request.scope.principal.subjectId || current.scope.sessionRevision !== request.scope.sessionRevision
      || current.scope.authorizationRevision !== request.scope.authorizationRevision || current.scope.workspaceId !== request.scope.workspaceId
      || current.scope.locationId !== request.scope.locationId) return { status: "denied" };
    const action = route.actions?.find(value => value.id === request.actionId);
    if (request.purpose !== "page" && !action || request.actionId && !action) return { status: "denied" };
    try {
      if (request.purpose === "original_receipt") {
        const reference = request.reference;
        if (!reference || reference.coreId !== request.coreId || reference.routeId !== request.routeId || reference.actionId !== request.actionId) return { status: "denied" };
        await action!.readReceipt(reference, request.scope, lifetime);
      } else if (route.id === support.message && request.purpose === "action" && action?.id === "clear" && request.reference) {
        const page = request.request, reference = request.reference;
        if (!page || !supportId.safeParse(page.params.id).success || reference.targetId !== page.params.id || reference.coreId !== request.coreId
          || reference.routeId !== route.id || reference.actionId !== action.id || !supportId.safeParse(reference.operationKey).success) return { status: "denied" };
        try { await route.load(page, request.scope, lifetime); }
        catch (error) {
          lifetime.assertCurrent();
          if (!messageDetailUnavailable(error)) throw error;
          // 清空会使旧详情不可读；只有同一操作的原收据能复核办理权限，详情本身仍不可读。
          const result = await action.readReceipt(reference, request.scope, lifetime), observed = result.reference;
          if (result.status !== "recorded" || observed.coreId !== reference.coreId || observed.routeId !== reference.routeId
            || observed.actionId !== reference.actionId || observed.targetId !== reference.targetId || observed.operationKey !== reference.operationKey)
            return { status: "unavailable" };
        }
      } else if (detail && request.purpose === "action" && responseAction(route.id)) {
        const page = request.request;
        if (!page) return { status: "denied" };
        if (request.reference) {
          const reference = request.reference;
          if (reference.coreId !== request.coreId || reference.routeId !== route.id || reference.actionId !== responseAction(route.id)
            || reference.actionId !== request.actionId || reference.targetId !== supportId.parse(page.params.id) || !supportId.safeParse(reference.operationKey).success)
            return { status: "denied" };
          // 派发前后复核同一人、同一工单；原动作准备和服务端写入仍检查当前状态和版本。
          await detail.load(page, request.scope, lifetime);
        } else await routes.find(original => original.id === route.id)!.load(page, request.scope, lifetime);
      } else await route.load(request.request ?? { params: {}, search: "" }, request.scope, lifetime);
      lifetime.assertCurrent(); return { status: "allowed" };
    } catch (error) {
      lifetime.assertCurrent(); if (error instanceof ClientError && error.code === "stale") throw error;
      return { status: error instanceof ClientError && error.code === "denied" ? "denied" : "unavailable" };
    }
  } };
  return { contribution, access };
}

/** 复用CustomerWebsite、唯一会话与公共操作缓存；本贡献不创建聊天Shell或请求客户端。 */
import { ClientError, type ClientAccessPort, type ClientContribution, type ClientRoute, type ClientSessionPort } from "@rental-os/platform-client-contracts";
export function createCustomerAssistantConsumer(routes: readonly ClientRoute[], session: ClientSessionPort): { contribution: ClientContribution; access: ClientAccessPort } {
  if (!routes.length || new Set(routes.map(route => route.id)).size !== routes.length || routes.some(route => !route.id.startsWith("multimodal.customer-assistant-"))) throw new Error("客户助手贡献路由不符");
  const selected = [...routes];
  const contribution: ClientContribution = { coreId: "multimodal", version: "0.1.0", audience: "client", routes: selected };
  const access: ClientAccessPort = { async authorize(request, life) {
    life.assertCurrent(); const current = session.getSnapshot(), route = selected.find(value => value.id === request.routeId), scope = request.scope;
    if (!route || request.coreId !== "multimodal" || scope.principal.audience !== "client" || current.status !== "authenticated"
      || current.scope.principal.audience !== "client" || current.scope.principal.tenantId !== scope.principal.tenantId || current.scope.principal.subjectId !== scope.principal.subjectId
      || current.scope.sessionRevision !== scope.sessionRevision || current.scope.authorizationRevision !== scope.authorizationRevision
      || current.scope.workspaceId !== scope.workspaceId || current.scope.locationId !== scope.locationId) return { status: "denied" };
    const action = route.actions?.find(value => value.id === request.actionId);
    // 原ClientOperations.pending仅枚举本人的安全定位，没有actionId/reference；
    // 仍通过原任务列表读权，具体收据正文随后逐操作复权，不借页面params猜对象。
    if (request.purpose === "original_receipt" && !request.actionId && !request.reference) {
      const tasks = selected.find(value => value.id === "multimodal.customer-assistant-tasks");
      if (!tasks) return { status: "unavailable" };
      try { await tasks.load({ params: {}, search: "" }, scope, life); life.assertCurrent(); return { status: "allowed" }; }
      catch (error) { life.assertCurrent(); if (error instanceof ClientError && error.code === "stale") throw error;
        return { status: error instanceof ClientError && error.code === "denied" ? "denied" : "unavailable" }; }
    }
    if (request.purpose !== "page" && !action || request.actionId && !action) return { status: "denied" };
    try {
      if (request.purpose === "original_receipt") {
        const reference = request.reference;
        if (!reference || reference.coreId !== request.coreId || reference.routeId !== request.routeId || reference.actionId !== request.actionId) return { status: "denied" };
        await action!.readReceipt(reference, scope, life);
      } else await route.load(request.request ?? { params: {}, search: "" }, scope, life);
      life.assertCurrent(); return { status: "allowed" };
    } catch (error) {
      life.assertCurrent(); if (error instanceof ClientError && error.code === "stale") throw error;
      return { status: error instanceof ClientError && error.code === "denied" ? "denied" : "unavailable" };
    }
  } };
  return { contribution, access };
}

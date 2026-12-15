/** 既有CustomerWebsite的消息/客服贡献；宿主注入正式Core Client路由，复用唯一会话和公共UI。 */
import { ClientError, type ClientAccessPort, type ClientContribution, type ClientRoute, type ClientSessionPort } from "@rental-os/platform-client-contracts";

// 装配层通过正式client-communications出口传入原路由，共用同一会话与准入。
export function createCustomerMessagesConsumer(routes: readonly ClientRoute[], session: ClientSessionPort): {
  contribution: ClientContribution; access: ClientAccessPort;
} {
  if (!routes.length || new Set(routes.map(route => route.id)).size !== routes.length
    || routes.some(route => !route.id.startsWith("customer-communications-"))) throw new Error("客户消息路由贡献不符");
  const selected = [...routes];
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
      } else await route.load(request.request ?? { params: {}, search: "" }, request.scope, lifetime);
      lifetime.assertCurrent(); return { status: "allowed" };
    } catch (error) {
      lifetime.assertCurrent(); if (error instanceof ClientError && error.code === "stale") throw error;
      return { status: error instanceof ClientError && error.code === "denied" ? "denied" : "unavailable" };
    }
  } };
  return { contribution, access };
}

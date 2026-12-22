/** 合并到现有 CustomerWebsite 的客户贡献；原普通消息列表仍由消息域原入口提供。 */
import { ClientError, type ClientAccessPort, type ClientContribution, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import { createPublishingClientPort, publishingClientRoutes, type PublishingClientRequest } from "@rental-os/multimodal-core/client-publishing";
import { customerInboxBatchRoutes } from "./inbox-batch";
import { customerInboxDatesRoute } from "./inbox-dates";
import { withReportPlanDescription } from "./report-plan";
import { customerMessageAnnouncementRoute } from "./announcement";
const publishingRoutes = (http: PublishingClientRequest) => [...withReportPlanDescription(publishingClientRoutes(createPublishingClientPort(http))),
  ...customerInboxBatchRoutes(http), customerInboxDatesRoute(http), customerMessageAnnouncementRoute(http)];
export function createMessagesPublishingContribution(http: PublishingClientRequest): ClientContribution {
  return { coreId: "multimodal", version: "0.1.0", audience: "client", routes: publishingRoutes(http) };
}
/** 可由原 createMultimodalClientAccess 对这些固定路由委托；准入实际读取本人业务，身份仍取同一SessionPort。 */
export function createMessagesPublishingAccess(http: PublishingClientRequest, session: ClientSessionPort): ClientAccessPort {
  const routes = publishingRoutes(http);
  return { async authorize(request, lifetime) {
    lifetime.assertCurrent(); const current = session.getSnapshot(), route = routes.find(value => value.id === request.routeId);
    if (!route || request.coreId !== "multimodal" || request.scope.principal.audience !== "client" || current.status !== "authenticated"
      || current.scope.principal.audience !== "client" || current.scope.principal.tenantId !== request.scope.principal.tenantId
      || current.scope.principal.subjectId !== request.scope.principal.subjectId || current.scope.sessionRevision !== request.scope.sessionRevision
      || current.scope.authorizationRevision !== request.scope.authorizationRevision || current.scope.workspaceId !== request.scope.workspaceId || current.scope.locationId !== request.scope.locationId)
      return { status: "denied" };
    const action = route.actions?.find(value => value.id === request.actionId);
    if (request.purpose !== "page" && !action || request.actionId && !action) return { status: "denied" };
    try {
      if (request.purpose === "original_receipt") {
        const ref = request.reference;
        if (!ref || ref.coreId !== request.coreId || ref.routeId !== request.routeId || ref.actionId !== request.actionId) return { status: "denied" };
        await action!.readReceipt(ref, request.scope, lifetime);
      } else await route.load(request.request ?? { params: {}, search: "" }, request.scope, lifetime);
      lifetime.assertCurrent(); return { status: "allowed" };
    } catch (error) {
      lifetime.assertCurrent(); if (error instanceof ClientError && error.code === "stale") throw error;
      return { status: error instanceof ClientError && error.code === "denied" ? "denied" : "unavailable" };
    }
  } };
}

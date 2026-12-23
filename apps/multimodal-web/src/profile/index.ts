/** 合并到现有CustomerWebsite和ClientAccessPort；沿同一个公共client会话，不创建个人资料宿主。 */
import { ClientError, type ClientAccessPort, type ClientContribution, type ClientRoute, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import { createProfileClientPort, customerProfileRoutes, verificationForm, type ProfileClientRequest } from "@rental-os/multimodal-core/client-profile";
import type { CustomerAttachmentServices } from "../attachments/runtime";

type ProfileOptions = { accountEditing?: boolean; verification?: CustomerAttachmentServices["verification"] };
function profileRoutes(http: ProfileClientRequest, session: ClientSessionPort, options: ProfileOptions) {
  const port = createProfileClientPort(http, session);
  return customerProfileRoutes({ ...port, verification: options.verification ?? port.verification }, options);
}

export function createCustomerProfileContribution(http: ProfileClientRequest, session: ClientSessionPort, options: ProfileOptions = {}): ClientContribution {
  return { coreId: "multimodal", version: "0.1.0", audience: "client", routes: profileRoutes(http, session, options) };
}
export function createCustomerProfileAccess(http: ProfileClientRequest, session: ClientSessionPort, options: ProfileOptions = {}): ClientAccessPort {
  const routes: ClientRoute[] = profileRoutes(http, session, options);
  return { async authorize(request, lifetime) {
    lifetime.assertCurrent(); const active = session.getSnapshot(), route = routes.find(row => row.id === request.routeId);
    if (!route || request.coreId !== "multimodal" || request.scope.principal.audience !== "client" || active.status !== "authenticated"
      || active.scope.principal.audience !== "client" || active.scope.principal.tenantId !== request.scope.principal.tenantId || active.scope.principal.subjectId !== request.scope.principal.subjectId
      || active.scope.sessionRevision !== request.scope.sessionRevision || active.scope.authorizationRevision !== request.scope.authorizationRevision
      || active.scope.workspaceId !== request.scope.workspaceId || active.scope.locationId !== request.scope.locationId) return { status: "denied" };
    const action = route.actions?.find(row => row.id === request.actionId);
    if (request.purpose !== "page" && !action || request.actionId && !action) return { status: "denied" };
    try {
      if (request.purpose === "original_receipt") {
        const reference = request.reference;
        if (!reference || reference.coreId !== request.coreId || reference.routeId !== request.routeId || reference.actionId !== request.actionId) return { status: "denied" };
        await action!.readReceipt(reference, request.scope, lifetime);
      } else {
        const page = request.request ?? { params: {}, search: "" };
        const current = await route.load(page, request.scope, lifetime);
        if (action && current.availableActionIds?.includes(action.id) === false) {
          // 提交进入待审后，原动作仅凭同一主体、同号的已记录收据通过派发后复核。
          const reference = request.reference;
          if (route.id !== verificationForm || !reference || reference.targetId !== page.params.enterpriseId + "/" + page.params.partyId
            || reference.routeId !== route.id || reference.coreId !== request.coreId || reference.actionId !== action.id
            || (await action.readReceipt(reference, request.scope, lifetime)).status !== "recorded") return { status: "denied" };
        }
      }
      lifetime.assertCurrent(); return { status: "allowed" };
    } catch (error) {
      lifetime.assertCurrent(); if (error instanceof ClientError && error.code === "stale") throw error;
      return { status: error instanceof ClientError && error.code === "denied" ? "denied" : "unavailable" };
    }
  } };
}

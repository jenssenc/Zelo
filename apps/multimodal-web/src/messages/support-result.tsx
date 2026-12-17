/** 通过原操作收据找已提交的本人工单；不从提交文案或工单列表猜测编号。 */
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientOperationReference, type ClientScope } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import { createCustomerCommunicationClientRoutes, CUSTOMER_COMMUNICATION_ROUTES as routes,
  type CustomerCommunicationClientRequest } from "@rental-os/multimodal-core/client-communications";

const Id = z.string().uuid();
const ConfirmedCase = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(),
  communications: z.object({ kind: z.literal("support"), action: z.literal("create"), actorAudience: z.literal("client"), id: Id, revision: z.literal(1) }) }) });
export const localSupportRoute = (routeId: string) => routeId.startsWith("multimodal.") ? routeId.slice("multimodal.".length) : routeId;

export async function readCreatedCustomerSupport(http: CustomerCommunicationClientRequest, reference: ClientOperationReference,
  scope: ClientScope, lifetime: ClientLifetime): Promise<string> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || localSupportRoute(reference.routeId) !== routes.create
    || reference.actionId !== "create-support" || reference.targetId !== "new-support") throw new ClientError("denied");
  const operationId = Id.parse(reference.operationKey);
  let observed: unknown;
  const action = createCustomerCommunicationClientRoutes({ async request(path, input, life) {
    if (path !== `/my/messages/support-operations/${operationId}` || input.method !== "get") throw new ClientError("denied");
    observed = await http.request(path, input, life);
    return observed;
  } }).find(route => route.id === routes.create)?.actions?.find(action => action.id === reference.actionId);
  if (!action) throw new ClientError("unavailable");
  const result = await action.readReceipt({ ...reference, routeId: routes.create }, scope, lifetime);
  lifetime.assertCurrent();
  if (result.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = ConfirmedCase.parse(observed);
  if (receipt.operationId !== operationId || receipt.tenantId !== scope.principal.tenantId) throw new ClientError("denied");
  return receipt.communications.id;
}

export function CustomerSupportResult({ context, http }: { context: ClientPageSupplementContext; http: CustomerCommunicationClientRequest }) {
  const { view, routeId, generation, disabled } = context;
  const { session, feedback } = view.getSnapshot();
  const reference = feedback?.status === "recorded" && feedback.reference.routeId === routeId && feedback.reference.actionId === "create-support"
    ? feedback.reference : undefined;
  const scopeKey = session.status === "authenticated" ? clientScopeKey(session.scope) : "";
  const key = JSON.stringify([scopeKey, generation, reference?.operationKey]);
  const live = useRef({ key, disabled }); live.current = { key, disabled };
  const [result, setResult] = useState<{ key: string; caseId?: string }>();
  const current = () => {
    const state = view.getSnapshot();
    return live.current.key === key && !live.current.disabled && state.generation === generation && state.destination?.routeId === routeId
      && state.page.status === "ready" && state.session.status === "authenticated" && clientScopeKey(state.session.scope) === scopeKey
      && state.feedback?.status === "recorded" && state.feedback.reference.operationKey === reference?.operationKey;
  };
  useEffect(() => {
    if (!reference || !current()) return;
    let active = true;
    const slot = `customer-support-result:${generation}`;
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    void view.runtime.withAccess(routeId, "original_receipt", slot, (scope, life) => readCreatedCustomerSupport(http, reference, scope, life),
      reference.actionId, { reference }).then(caseId => {
      if (active && current()) setResult({ key, caseId });
    }).catch(error => {
      if (active && current() && !(error instanceof ClientError && error.code === "stale")) setResult({ key });
    }).finally(stop);
    return () => { active = false; stop(); view.runtime.cancel(slot); };
  }, [key, disabled, view, http]);
  if (!reference || !current()) return null;
  const caseId = result?.key === key ? result.caseId : undefined;
  const prefix = routeId.startsWith("multimodal.") ? "multimodal." : "";
  const detail = { routeId: `${prefix}${routes.detail}`, params: caseId ? { id: caseId } : undefined };
  if (caseId && view.runtime.routes.some(route => route.id === detail.routeId)) return <p>
    <a href={clientHash(detail)} onClick={event => { if (!current()) event.preventDefault(); }}>查看该工单进度</a>
  </p>;
  return result?.key === key ? <p role="status">暂时无法打开原工单，可在咨询投诉建议中查看本人记录。</p> : <p role="status">正在核对原工单…</p>;
}

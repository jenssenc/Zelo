/** 新建需求保存后的普通接续入口；仍沿原页面寿命、原号读取和公共外壳导航，不自动提交询价。 */
import { useEffect, useId, useRef, useState } from "react";
import { ClientError, clientScopeKey, type ClientOperationReference } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { readSavedDemandResult, savedDemandAction, savedDemandTarget, savedDemandResultRoutes as routes, type SavedDemandClientFactory } from "./demand-result-source";

const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
type Issue = "unknown" | "stale" | "unavailable";
function SavedDemandResult({ context, http, factory, reference }: { context: ClientPageSupplementContext;
  http: OrdersClientRequest; factory: SavedDemandClientFactory; reference: ClientOperationReference }) {
  const { view, page, routeId, generation, request, disabled, locale } = context, { session } = view.getSnapshot();
  const owner = session.status === "authenticated" && session.scope.principal.audience === "client" ? clientScopeKey(session.scope) : "";
  const action = savedDemandAction(routeId, reference.actionId), target = savedDemandTarget(routeId, request), heading = useId(),
    prefix = local(routeId) === routeId ? "" : "multimodal.", slot = `saved-demand-result:${generation}`;
  const [pending, setPending] = useState(false), [issue, setIssue] = useState<{ page: typeof page; owner: string; value: Issue }>();
  const attempt = useRef<symbol | undefined>(undefined), live = useRef({ page, disabled }); live.current = { page, disabled };
  const current = () => {
    const now = view.getSnapshot(), result = now.feedback;
    return !!owner && !!action && !!target && live.current.page === page && !live.current.disabled && !now.busy && now.generation === generation
      && now.destination?.routeId === routeId && now.request === request
      && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner
      && result?.status === "recorded" && result.reference.coreId === "multimodal" && result.reference.routeId === routeId
      && result.reference.actionId === action && result.reference.operationKey === reference.operationKey && result.reference.targetId === target;
  };
  useEffect(() => () => { attempt.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function open() {
    if (!current() || attempt.current) return;
    const running = Symbol(); attempt.current = running; setPending(true); setIssue(undefined);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    const active = () => attempt.current === running && current();
    try {
      const result = await view.runtime.withAccess(routeId, "original_receipt", slot,
        (scope, life) => readSavedDemandResult(http, factory, request, reference, scope, life), action, { request, reference });
      if (!active()) return;
      if (result.status === "unknown") { setIssue({ page, owner, value: "unknown" }); return; }
      const destination = { ...result.destination, routeId: `${prefix}${result.destination.routeId}` };
      view.runtime.find(destination.routeId);
      window.location.hash = clientHash(destination);
    } catch (error) {
      if (active()) setIssue({ page, owner, value: error instanceof ClientError && error.code === "stale" ? "stale" : "unavailable" });
    } finally {
      stop(); view.runtime.cancel(slot);
      if (attempt.current === running) { attempt.current = undefined; setPending(false); }
    }
  }
  if (!current() || !view.runtime.routes.some(route => route.id === `${prefix}${routes.demand}`)) return null;
  const en = locale === "en-US", problem = issue?.page === page && issue.owner === owner ? issue.value : undefined;
  return <section aria-labelledby={heading} aria-busy={pending}>
    <h2 id={heading}>{en ? "Saved request" : "本次保存的需求"}</h2>
    <p>{en ? "Review this saved request before submitting an inquiry. Saving a draft does not submit it."
      : "请先核对这份已保存需求，再明确提交询价；保存草稿不会自动提交。"}</p>
    <div className="zc-controls"><button type="button" disabled={pending} onClick={() => void open()}>
      {pending ? en ? "Checking…" : "正在核对…" : en ? "Review this request and continue" : "核对本次需求并继续询价"}
    </button></div>
    {problem && <p role="status">{problem === "unknown" ? en ? "The save result is still unconfirmed. Check the same operation again."
      : "保存结果仍待核，请继续读取同一操作的结果。" : problem === "stale" ? en ? "The page changed. Refresh before checking this request."
        : "页面依据已变化，请刷新后再核对本次需求。" : en ? "This saved request cannot currently be verified. Refresh and check the original result."
          : "暂时无法核对本次保存的需求，请刷新并核对原结果。"}</p>}
  </section>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerSavedDemandResult(http: OrdersClientRequest, factory: SavedDemandClientFactory, previous: Supplement): Supplement {
  return context => {
    const existing = previous(context), feedback = context.view.getSnapshot().feedback;
    if (feedback?.status !== "recorded" || feedback.reference.coreId !== "multimodal" || feedback.reference.routeId !== context.routeId
      || feedback.reference.actionId !== savedDemandAction(context.routeId, feedback.reference.actionId)
      || feedback.reference.targetId !== savedDemandTarget(context.routeId, context.request))
      return existing;
    return <>{existing}<SavedDemandResult key={`${context.generation}:${feedback.reference.operationKey}`} context={context}
      http={http} factory={factory} reference={feedback.reference} /></>;
  };
}

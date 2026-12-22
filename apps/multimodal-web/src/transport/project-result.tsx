/** 模式确认结果进入原项目；复用公共会话寿命及原号准入，旧页面回调不再读取或导航。 */
import { useEffect, useId, useRef, useState } from "react";
import { ClientError, clientScopeKey, type ClientOperationReference } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { readConfiguredProjectResult, configuredProjectResultActions as actions, configuredProjectResultRoutes as routes,
  type ConfiguredProjectClientFactory } from "./project-result-source";

const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
type Issue = "unknown" | "stale" | "unavailable";
function ConfiguredProjectResult({ context, http, factory, reference }: { context: ClientPageSupplementContext;
  http: OrdersClientRequest; factory: ConfiguredProjectClientFactory; reference: ClientOperationReference }) {
  const { view, page, routeId, generation, request, disabled, locale } = context, { session } = view.getSnapshot();
  const owner = session.status === "authenticated" && session.scope.principal.audience === "client" ? clientScopeKey(session.scope) : "";
  const heading = useId(), prefix = local(routeId) === routeId ? "" : "multimodal.", slot = `configured-project-result:${generation}`;
  const [pending, setPending] = useState(false), [issue, setIssue] = useState<{ page: typeof page; owner: string; value: Issue }>();
  const attempt = useRef<symbol | undefined>(undefined), live = useRef({ page, disabled }); live.current = { page, disabled };
  const current = () => {
    const now = view.getSnapshot(), result = now.feedback;
    return !!owner && live.current.page === page && !live.current.disabled && !now.busy && now.generation === generation
      && now.destination?.routeId === routeId && now.request.params.id === request.params.id
      && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner
      && result?.status === "recorded" && result.reference.coreId === "multimodal" && result.reference.routeId === routeId
      && result.reference.actionId === reference.actionId && result.reference.operationKey === reference.operationKey
      && result.reference.targetId === reference.targetId;
  };
  useEffect(() => () => { attempt.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function open() {
    if (!current() || attempt.current) return;
    const running = Symbol(); attempt.current = running; setPending(true); setIssue(undefined);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    const active = () => attempt.current === running && current();
    try {
      const result = await view.runtime.withAccess(routeId, "original_receipt", slot,
        (scope, life) => readConfiguredProjectResult(http, factory, request, reference, scope, life), reference.actionId, { request, reference });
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
  if (!current() || !view.runtime.routes.some(route => route.id === `${prefix}${routes.project}`)) return null;
  const en = locale === "en-US", problem = issue?.page === page && issue.owner === owner ? issue.value : undefined;
  return <section aria-labelledby={heading} aria-busy={pending}>
    <h2 id={heading}>{en ? "Project confirmation" : "本次项目确认结果"}</h2>
    <p>{en ? "View the current project and its contracts. Each quotation, signature and contract condition is handled separately."
      : "进入当前项目查看已形成的合同；各份报价、签署和合同生效条件仍须分别办理。"}</p>
    <div className="zc-controls"><button type="button" disabled={pending} onClick={() => void open()}>
      {pending ? en ? "Checking…" : "正在核对…" : en ? "View this project" : "查看本次确认的项目"}
    </button></div>
    {problem && <p role="status">{problem === "unknown" ? en ? "The original result is still unconfirmed. Check the same operation again."
      : "原结果仍待核，请继续读取同一操作的结果。" : problem === "stale" ? en ? "The page changed. Refresh before checking again."
        : "页面依据已变化，请刷新后再核对。" : en ? "This project cannot currently be verified. Refresh and check the original result."
          : "暂时无法核对本次项目，请刷新并核对原结果。"}</p>}
  </section>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerConfiguredProjectResult(http: OrdersClientRequest, factory: ConfiguredProjectClientFactory, previous: Supplement): Supplement {
  return context => {
    const existing = previous(context), feedback = context.view.getSnapshot().feedback;
    if (local(context.routeId) !== routes.projectConfirm || feedback?.status !== "recorded" || feedback.reference.coreId !== "multimodal"
      || feedback.reference.routeId !== context.routeId || !actions.some(action => action === feedback.reference.actionId)
      || feedback.reference.targetId !== context.request.params.id) return existing;
    return <>{existing}<ConfiguredProjectResult key={`${context.generation}:${feedback.reference.operationKey}`} context={context}
      http={http} factory={factory} reference={feedback.reference} /></>;
  };
}

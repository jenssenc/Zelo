/** 普通异常报告后的当前详情入口；读取同一原号，原页面或会话失效时停止旧回调。 */
import { useEffect, useId, useRef, useState } from "react";
import { ClientError, clientScopeKey, type ClientOperationReference } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { readReportedIncident, incidentReportAction as action, incidentReportRoutes as routes,
  type IncidentReportClientFactory } from "./incident-report-source";

const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
type Issue = "unknown" | "stale" | "unavailable";
function IncidentReportResult({ context, http, factory, reference }: { context: ClientPageSupplementContext;
  http: OrdersClientRequest; factory: IncidentReportClientFactory; reference: ClientOperationReference }) {
  const { view, page, routeId, generation, request, disabled, locale } = context, { session } = view.getSnapshot();
  const owner = session.status === "authenticated" && session.scope.principal.audience === "client" ? clientScopeKey(session.scope) : "";
  const heading = useId(), prefix = local(routeId) === routeId ? "" : "multimodal.", slot = `incident-report-result:${generation}`;
  const [pending, setPending] = useState(false), [issue, setIssue] = useState<{ page: typeof page; owner: string; value: Issue }>();
  const attempt = useRef<symbol | undefined>(undefined), live = useRef({ page, disabled }); live.current = { page, disabled };
  const current = () => {
    const now = view.getSnapshot(), result = now.feedback;
    return !!owner && live.current.page === page && !live.current.disabled && !now.busy && now.generation === generation
      && now.destination?.routeId === routeId && now.request.params.id === request.params.id
      && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner
      && result?.status === "recorded" && result.reference.coreId === "multimodal" && result.reference.routeId === routeId
      && result.reference.actionId === action && result.reference.operationKey === reference.operationKey && result.reference.targetId === reference.targetId;
  };
  useEffect(() => () => { attempt.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function open() {
    if (!current() || attempt.current) return;
    const running = Symbol(); attempt.current = running; setPending(true); setIssue(undefined);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    const active = () => attempt.current === running && current();
    try {
      const result = await view.runtime.withAccess(routeId, "original_receipt", slot,
        (scope, life) => readReportedIncident(http, factory, request, reference, scope, life), action, { request, reference });
      if (!active()) return;
      if (result.status === "unknown") { setIssue({ page, owner, value: "unknown" }); return; }
      const destination = { ...result.destination, routeId: `${prefix}${result.destination.routeId}` };
      view.runtime.find(destination.routeId); window.location.hash = clientHash(destination);
    } catch (error) {
      if (active()) setIssue({ page, owner, value: error instanceof ClientError && error.code === "stale" ? "stale" : "unavailable" });
    } finally {
      stop(); view.runtime.cancel(slot);
      if (attempt.current === running) { attempt.current = undefined; setPending(false); }
    }
  }
  if (!current() || !view.runtime.routes.some(route => route.id === `${prefix}${routes.record}`)) return null;
  const en = locale === "en-US", problem = issue?.page === page && issue.owner === owner ? issue.value : undefined;
  return <section aria-labelledby={heading} aria-busy={pending}>
    <h2 id={heading}>{en ? "This incident report" : "本次异常报告"}</h2>
    <p>{en ? "Open the original incident to review its current handling. Reporting does not determine liability or confirm cargo handling or compensation."
      : "打开原异常核对当前处理进度。提交报告不代表责任已认定、货物已处置或赔款已到账。"}</p>
    <div className="zc-controls"><button type="button" disabled={pending} onClick={() => void open()}>
      {pending ? en ? "Checking…" : "正在核对…" : en ? "View this incident and its progress" : "查看本次异常与处理进度"}
    </button></div>
    {problem && <p role="status">{problem === "unknown" ? en ? "The original result is not confirmed. Read the same operation again."
      : "原结果仍待核，请继续读取同一操作的结果。" : problem === "stale" ? en ? "The page changed. Refresh before checking again."
        : "页面依据已变化，请刷新后再核对。" : en ? "This report cannot be verified. Refresh the original contract and try again."
          : "暂时无法核对本次报告，请刷新原合同后重试。"}</p>}
  </section>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerIncidentReportResult(http: OrdersClientRequest, factory: IncidentReportClientFactory, previous: Supplement): Supplement {
  return context => {
    const existing = previous(context), feedback = context.view.getSnapshot().feedback;
    if (local(context.routeId) !== routes.report || feedback?.status !== "recorded" || feedback.reference.coreId !== "multimodal"
      || feedback.reference.routeId !== context.routeId || feedback.reference.actionId !== action || feedback.reference.targetId !== context.request.params.id)
      return existing;
    return <>{existing}<IncidentReportResult key={`${context.generation}:${feedback.reference.operationKey}`} context={context}
      http={http} factory={factory} reference={feedback.reference} /></>;
  };
}

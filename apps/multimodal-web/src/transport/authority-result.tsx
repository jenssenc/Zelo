/** 原授权保存/同号恢复后的客户入口；页面或会话失效即停止旧回调，原业务表单仍由公共外壳处理。 */
import { useEffect, useId, useRef, useState } from "react";
import { ClientError, clientScopeKey, type ClientOperationReference } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { readReceiptAuthorityResult, receiptAuthorityResultAction as action, receiptAuthorityResultRoutes as routes,
  type ReceiptAuthorityClientFactory } from "./authority-result-source";

const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
const buttons = [
  { key: "authority", route: routes.record, zh: "查看本次收货授权", en: "View this receipt authority" },
  { key: "deliveries", route: routes.workspace, zh: "查看本合同交付批次", en: "View contract delivery batches" },
  { key: "order", route: "transport-order", zh: "返回本运输合同", en: "Return to this transport contract" }
] as const;
type Target = typeof buttons[number]["key"];
type Issue = "unknown" | "stale" | "unavailable";

function ReceiptAuthorityResult({ context, http, factory, reference }: { context: ClientPageSupplementContext;
  http: OrdersClientRequest; factory: ReceiptAuthorityClientFactory; reference: ClientOperationReference }) {
  const { view, page, routeId, generation, request, disabled, locale } = context, { session } = view.getSnapshot();
  const owner = session.status === "authenticated" && session.scope.principal.audience === "client" ? clientScopeKey(session.scope) : "";
  const heading = useId(), prefix = local(routeId) === routeId ? "" : "multimodal.", slot = `receipt-authority-result:${generation}`;
  const [pending, setPending] = useState<Target>(), [issue, setIssue] = useState<{ page: typeof page; owner: string; value: Issue }>();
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
  async function open(target: Target) {
    if (!current() || attempt.current) return;
    const running = Symbol(); attempt.current = running; setPending(target); setIssue(undefined);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    const active = () => attempt.current === running && current();
    try {
      const result = await view.runtime.withAccess(routeId, "original_receipt", slot,
        (scope, life) => readReceiptAuthorityResult(http, factory, request, reference, scope, life), action, { request, reference });
      if (!active()) return;
      if (result.status === "unknown") { setIssue({ page, owner, value: "unknown" }); return; }
      const destination = { ...result.destinations[target], routeId: `${prefix}${result.destinations[target].routeId}` };
      view.runtime.find(destination.routeId);
      // 仍经过原外壳的未保存表单离开提示与目标页面准入。
      window.location.hash = clientHash(destination);
    } catch (error) {
      if (active()) setIssue({ page, owner, value: error instanceof ClientError && error.code === "stale" ? "stale" : "unavailable" });
    } finally {
      stop(); view.runtime.cancel(slot);
      if (attempt.current === running) { attempt.current = undefined; setPending(undefined); }
    }
  }
  const targets = buttons.filter(button => view.runtime.routes.some(route => route.id === `${prefix}${button.route}`));
  if (!current() || !targets.length) return null;
  const en = locale === "en-US", problem = issue?.page === page && issue.owner === owner ? issue.value : undefined;
  return <section aria-labelledby={heading} aria-busy={!!pending}>
    <h2 id={heading}>{en ? "This receipt authority" : "本次收货授权"}</h2>
    <p>{en ? "Check the current authority before receiving cargo. Saving authority does not confirm a delivery."
      : "请查看授权的当前状态。保存收货授权后，仍须逐批办理实际签收。"}</p>
    <div className="zc-controls">{targets.map(button => <button key={button.key} type="button" disabled={!!pending}
      onClick={() => void open(button.key)}>{pending === button.key ? en ? "Checking…" : "正在核对…" : en ? button.en : button.zh}</button>)}</div>
    {problem && <p role="status">{problem === "unknown" ? en ? "The original result is not confirmed. Read the same operation again."
      : "原结果仍待核，请继续读取同一操作的结果。" : problem === "stale" ? en ? "The page changed. Refresh this contract before checking again."
        : "页面依据已变化，请刷新本合同后再核对。" : en ? "This receipt authority cannot be verified. Refresh the contract and try again."
          : "暂时无法核对本次收货授权，请刷新本合同后重试。"}</p>}
  </section>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerReceiptAuthorityResult(http: OrdersClientRequest, factory: ReceiptAuthorityClientFactory, previous: Supplement): Supplement {
  return context => {
    const existing = previous(context), feedback = context.view.getSnapshot().feedback;
    if (local(context.routeId) !== routes.authority || feedback?.status !== "recorded" || feedback.reference.coreId !== "multimodal"
      || feedback.reference.routeId !== context.routeId || feedback.reference.actionId !== action || feedback.reference.targetId !== context.request.params.id)
      return existing;
    return <>{existing}<ReceiptAuthorityResult key={`${context.generation}:${feedback.reference.operationKey}`} context={context}
      http={http} factory={factory} reference={feedback.reference} /></>;
  };
}

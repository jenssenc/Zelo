/** 未读数读取本人原收件箱总数；不在浏览器登记读状态或维护计数。 */
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientScope } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import { CUSTOMER_COMMUNICATION_ROUTES as routes, type CustomerCommunicationClientRequest } from "@rental-os/multimodal-core/client-communications";

const UnreadPage = z.object({ total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  rows: z.array(z.object({ id: z.string().uuid(), readAt: z.null(), archivedAt: z.null() })).max(1) }).strict();

export async function readCustomerUnreadTotal(http: CustomerCommunicationClientRequest, scope: ClientScope, life: ClientLifetime): Promise<number> {
  life.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const response = await http.request("/my/messages/inbox", { method: "get", query: { state: "unread", offset: 0, limit: 1 } }, life);
  life.assertCurrent();
  const { total, rows } = UnreadPage.parse(response);
  if (rows.length !== Math.min(total, 1)) throw new ClientError("unavailable");
  return total;
}

export function CustomerUnreadCount({ context, http }: { context: ClientPageSupplementContext; http: CustomerCommunicationClientRequest }) {
  const { view, page, routeId, generation, disabled } = context;
  const { session, feedback } = view.getSnapshot();
  const scope = session.status === "authenticated" ? session.scope : undefined;
  const key = JSON.stringify([scope ? clientScopeKey(scope) : "", generation, routeId]);
  const live = useRef({ key, page, disabled }); live.current = { key, page, disabled };
  const [result, setResult] = useState<{ key: string; page: typeof page; feedback: typeof feedback; total: number | null }>();
  const current = () => {
    const now = view.getSnapshot();
    return scope?.principal.audience === "client" && live.current.key === key && live.current.page === page && !live.current.disabled
      && now.generation === generation && now.destination?.routeId === routeId && now.page.status === "ready" && now.page.data === page
      && !now.busy && now.feedback === feedback && now.session.status === "authenticated" && clientScopeKey(now.session.scope) === clientScopeKey(scope);
  };
  useEffect(() => {
    setResult(undefined);
    if (!scope || !current()) return;
    let active = true;
    const slot = `customer-inbox-unread:${generation}:${routeId}`;
    const lifetime = view.runtime.captureLifetime(slot);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    // 原动作收据使页面刷新；失应答时也只重新观察当前服务端状态，不改原操作结果。
    void readCustomerUnreadTotal(http, scope, lifetime).then(total => {
      if (active && current()) setResult({ key, page, feedback, total });
    }).catch(() => {
      if (active && current()) setResult({ key, page, feedback, total: null });
    }).finally(stop);
    return () => { active = false; stop(); view.runtime.cancel(slot); };
  }, [key, page, feedback, disabled, view, http]);
  if (!current()) return null;
  const en = context.locale !== "zh-CN";
  const total = result?.key === key && result.page === page && result.feedback === feedback ? result.total : undefined;
  if (total === undefined) return <p className="zc-status" role="status">{en ? "Checking unread messages…" : "正在核对未读消息…"}</p>;
  if (total === null) return <p className="zc-status" role="status">{en ? "Unread count is currently unavailable." : "暂时无法核对未读消息数量。"}</p>;
  const inbox = routeId.startsWith("multimodal.") ? `multimodal.${routes.inbox}` : routes.inbox;
  const text = en ? `Unread messages: ${total}` : `全部未读消息 ${total} 条`;
  return <p className="zc-status" role="status">{view.runtime.routes.some(route => route.id === inbox)
    ? <a href={clientHash({ routeId: inbox, params: { state: "unread" } })} onClick={event => { if (!current()) event.preventDefault(); }}>{text}</a> : text}</p>;
}

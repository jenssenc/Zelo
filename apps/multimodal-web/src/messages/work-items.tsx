/** 原CustomerWebsite消息补充：同会话读取原待办，释放前复权，切页／撤权取消迟到结果。 */
import { useEffect, useRef, useState } from "react";
import { ClientError, clientScopeKey, type ClientItem } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import { CUSTOMER_COMMUNICATION_ROUTES as messages } from "@rental-os/multimodal-core/client-communications";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { EventWorkItems, type EventWorkItem } from "@rental-os/multimodal-core/event-work-items";
import { CustomerEventWorkItems } from "../assistant/event-work-items";
import { readCustomerMessageOriginsWithAnnouncement } from "./announcement";
import { CustomerSupportResult } from "./support-result";
import { CustomerSupportLinks, customerSupportLinkRoutes } from "./support-links";
import { CustomerMessageInitialRead } from "./initial-read";
import { CustomerStatementOrderLinks, customerStatementOrderRoute } from "./statement-orders";
import { CustomerStatementDownload } from "./statement-export";
import { CustomerStatementInvoiceLinks } from "./statement-invoices";
import { CustomerPaymentStatementLinks, customerPaymentStatementRoute } from "./payment-statements";
import { CustomerUnreadCount } from "./unread-count";
import { CustomerInboxDatesForm, INBOX_DATES_ROUTE } from "./inbox-dates";

const localName = (routeId: string) => routeId.startsWith("multimodal.") ? routeId.slice("multimodal.".length) : routeId;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function MessageOriginLinks({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, routeId, generation, request, page, disabled } = context;
  const session = view.getSnapshot().session;
  const scopeKey = session.status === "authenticated" ? clientScopeKey(session.scope) : "";
  const key = JSON.stringify([scopeKey, generation, routeId, request.params.id, page.actionBasis]);
  const live = useRef({ key, disabled }); live.current = { key, disabled };
  const [result, setResult] = useState<{ key: string; items: ClientItem[] }>();
  const current = () => {
    const now = view.getSnapshot();
    return live.current.key === key && !live.current.disabled && now.generation === generation && now.destination?.routeId === routeId
      && now.page.status === "ready" && now.page.data?.actionBasis === page.actionBasis && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === scopeKey;
  };
  useEffect(() => {
    if (disabled || !scopeKey || !page.actionBasis) return;
    let active = true;
    const slot = `ordinary-message-origin-links:${generation}`;
    setResult(undefined);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    void view.runtime.withAccess(routeId, "page", slot, (scope, life) => readCustomerMessageOriginsWithAnnouncement(http, request, page, scope, life), undefined, { request })
      .then(items => { if (active && current()) setResult({ key, items }); })
      .catch(error => {
        if (active && current() && !(error instanceof ClientError && error.code === "stale"))
          setResult({ key, items: [{ id: "origin-read-unavailable", title: "暂时无法读取关联业务，请刷新消息后重试。" }] });
      }).finally(stop);
    return () => { active = false; stop(); view.runtime.cancel(slot); };
  }, [key, disabled, view, http]);
  if (result?.key !== key || !current()) return null;
  const prefix = routeId.startsWith("multimodal.") ? "multimodal." : "";
  const items = result.items.flatMap(item => {
    if (!item.destination) return [item];
    const destination = { ...item.destination, routeId: `${prefix}${item.destination.routeId}` };
    return view.runtime.routes.some(target => target.id === destination.routeId) ? [{ ...item, destination }] : [];
  });
  return items.length ? <section aria-label="原业务详情"><h2>原业务详情</h2><ul>{items.map(item => <li key={item.id}>{item.destination
    ? <a href={clientHash(item.destination)} onClick={event => { if (!current()) event.preventDefault(); }}>{item.title}</a> : item.title}
    {item.detail && <p>{item.detail}</p>}</li>)}</ul></section> : null;
}

function MessageWorkItems({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const state = context.view.getSnapshot(), scopeKey = state.session.status === "authenticated" ? clientScopeKey(state.session.scope) : "";
  const tenantId = state.session.status === "authenticated" ? state.session.scope.principal.tenantId : "";
  const readKey = JSON.stringify([scopeKey, context.generation, context.routeId, context.request, context.page.actionBasis]);
  const [result, setResult] = useState<{ readKey: string; value: EventWorkItems }>(), [failure, setFailure] = useState<{ readKey: string; error: unknown }>();
  const [loading, setLoading] = useState(false), active = useRef(false), sequence = useRef(0);
  const live = useRef({ context, readKey, scopeKey }); live.current = { context, readKey, scopeKey };
  const slot = `ordinary-message-work-items:${context.generation}:${context.routeId}`;
  const current = () => {
    const now = context.view.getSnapshot();
    return active.current && live.current.readKey === readKey && live.current.scopeKey === scopeKey && !live.current.context.disabled
      && now.generation === context.generation && now.destination?.routeId === context.routeId && now.page.status === "ready"
      && now.session.status === "authenticated" && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === scopeKey;
  };
  const assertCurrent = () => { if (!current()) throw new ClientError("stale"); };
  const read = async () => {
    assertCurrent(); const attempt = ++sequence.current, id = context.request.params.id;
    if (!uuid.test(id ?? "")) throw new ClientError("unavailable");
    setLoading(true); setFailure(undefined); setResult(undefined);
    const stop = context.view.subscribe(() => { if (!current()) context.view.runtime.cancel(slot); });
    try {
      const value = await context.view.runtime.withAccess(context.routeId, "page", slot, async (scope, life) => {
        assertCurrent(); life.assertCurrent();
        const data = EventWorkItems.parse(await http.request(`/my/messages/inbox/${encodeURIComponent(id)}/work-items`, { method: "get" }, life));
        life.assertCurrent(); assertCurrent();
        if (data.items.some(item => item.audience !== "client" || item.tenantId !== scope.principal.tenantId || item.scenario !== "quote" || item.target.kind !== "quote"))
          throw new ClientError("unavailable");
        return data;
      }, undefined, { request: context.request });
      assertCurrent(); if (attempt !== sequence.current) throw new ClientError("stale");
      setResult({ readKey, value }); return value;
    } catch (error) {
      if (current() && attempt === sequence.current) setFailure({ readKey, error });
      throw error;
    } finally { stop(); if (current() && attempt === sequence.current) setLoading(false); }
  };
  useEffect(() => {
    active.current = true;
    if (!context.disabled && scopeKey) void read().catch(() => undefined);
    return () => { active.current = false; sequence.current++; context.view.runtime.cancel(slot); };
  }, [http, context.view, readKey, context.disabled]);
  const prefix = context.routeId.startsWith("multimodal.") ? "multimodal." : "";
  const openQuote = (item: EventWorkItem) => {
    assertCurrent();
    const found = result?.readKey === readKey && result.value.items.find(value => value.key === item.key);
    if (!found || JSON.stringify(found) !== JSON.stringify(item)) throw new ClientError("stale");
    const routeId = `${prefix}transport-quote`;
    context.view.runtime.find(routeId);
    context.view.navigate({ routeId, params: { id: item.target.id } });
  };
  const origin = context.page.items.find(item => item.id === "source")?.destination;
  const originAvailable = origin && ["transport-order", "customer-communications-support-detail"].includes(localName(origin.routeId));
  return <CustomerEventWorkItems locale={context.locale} current={{ readKey, tenantId }} result={result}
    loading={loading && !context.disabled} error={failure?.readKey === readKey ? failure.error : undefined} disabled={context.disabled}
    navigation={{ quote: openQuote }} onRetry={read} openOrigin={originAvailable ? () => {
      assertCurrent(); context.view.runtime.find(origin.routeId); context.view.navigate(origin);
    } : undefined} />;
}
export function createCustomerEventWorkItemsSlots(http: OrdersClientRequest): Pick<ClientShellProps, "renderPageSupplement"> {
  return { renderPageSupplement(context) {
    if (localName(context.routeId) === messages.inbox) return <><CustomerUnreadCount context={context} http={http} /><CustomerInboxDatesForm context={context} /></>;
    if (localName(context.routeId) === INBOX_DATES_ROUTE) return <CustomerInboxDatesForm context={context} />;
    if (localName(context.routeId) === customerStatementOrderRoute) return <><CustomerStatementDownload context={context} http={http} />
      <CustomerStatementOrderLinks context={context} http={http} /><CustomerStatementInvoiceLinks context={context} http={http} /></>;
    if (localName(context.routeId) === customerPaymentStatementRoute) return <CustomerPaymentStatementLinks context={context} http={http} />;
    if (localName(context.routeId) === "customer-communications-support-create") return <CustomerSupportResult context={context} http={http} />;
    if (customerSupportLinkRoutes.some(route => route === localName(context.routeId)))
      return <CustomerSupportLinks context={context} http={http} />;
    if (localName(context.routeId) !== messages.message) return undefined;
    return <div key={JSON.stringify([context.generation, context.routeId, context.request.params.id])}>
      <CustomerMessageInitialRead context={context} http={http} />
      <CustomerUnreadCount context={context} http={http} />
      <MessageOriginLinks context={context} http={http} />
      <MessageWorkItems context={context} http={http} />
    </div>;
  } };
}

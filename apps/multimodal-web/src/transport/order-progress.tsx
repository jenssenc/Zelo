/** 在原运输合同页读取本人进度，原会话或订单变更时不保留旧投影。 */
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { clientScopeKey, type ClientPageData } from "@rental-os/platform-client-contracts";
import { createCustomerOrderTransportClient } from "@rental-os/multimodal-core/client-transport-progress";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import { TRANSPORT_CLIENT_ROUTES } from "./index";
import type { customerWaybillTrackingDestination } from "./waybill-tracking";

const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
const Basis = z.object({ id: z.string().uuid(), revision: z.number().int().positive() });
type OrderBasis = z.infer<typeof Basis>;
type Result = Awaited<ReturnType<ReturnType<typeof createCustomerOrderTransportClient>>>;
const states = { planned: ["已安排", "Planned"], loaded: ["已实装", "Loaded"], departed: ["已发运", "Departed"], arrived: ["已到达", "Arrived"],
  handover: ["交接阶段", "Handover"], completed: ["运单已结束", "Waybill closed"], cancelled: ["运单已取消", "Waybill cancelled"] } as const;
const modes = { road: ["公路", "Road"], rail: ["铁路", "Rail"], water: ["水路", "Water"], air: ["航空", "Air"] } as const;

function OrderProgress({ http, context, order, waybillDestination }: { http: OrdersClientRequest; context: ClientPageSupplementContext; order: OrderBasis;
  waybillDestination?: typeof customerWaybillTrackingDestination }) {
  const { view, page, routeId, generation, disabled, locale } = context, { session } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope && clientScopeKey(scope), slot = `order-transport-progress:${generation}`, title = useId();
  const [query, setQuery] = useState({ offset: 0 }), [result, setResult] = useState<{ query: typeof query; page: ClientPageData; owner: string; data?: Result }>();
  const live = useRef({ query, page, disabled }); live.current = { query, page, disabled };
  const isCurrent = () => {
    const now = view.getSnapshot();
    return live.current.query === query && live.current.page === page && !live.current.disabled
      && now.generation === generation && now.destination?.routeId === routeId && now.destination.params?.id === order.id
      && now.page.status === "ready" && now.page.data === page && !now.busy && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  useEffect(() => {
    if (!scope || !owner || disabled) return;
    if (!isCurrent()) return;
    let mounted = true;
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!isCurrent()) view.runtime.cancel(slot); });
    const settle = (data?: Result) => { if (mounted && isCurrent()) setResult({ query, page, owner, data }); };
    void createCustomerOrderTransportClient(http)(order, query.offset, scope, life).then(settle, () => settle());
    return () => { mounted = false; stop(); view.runtime.cancel(slot); };
  }, [view, page, routeId, generation, scope, owner, slot, disabled, order.id, order.revision, query, http]);

  if (!scope || disabled || !isCurrent()) return null;
  const en = locale === "en-US", lang = en ? 1 : 0;
  const prefix = local(routeId) === routeId ? "" : "multimodal.";
  const waybillLink = (row: Result["waybills"][number]) => {
    if (!waybillDestination) return null;
    const source = waybillDestination(order, row, query.offset), destination = { ...source, routeId: `${prefix}${source.routeId}` };
    if (!view.runtime.routes.some(route => route.id === destination.routeId)) return null;
    return <p><a href={clientHash(destination)} onClick={event => { if (!isCurrent()) event.preventDefault(); }}>
      {en ? "View this waybill’s cargo tracking" : "查看本运单货物轨迹"}
    </a></p>;
  };
  const observed = result?.page === page && result.query === query && result.owner === owner ? result : undefined;
  const data = observed?.data, format = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  const time = (value: string) => <time dateTime={value}>{format.format(new Date(value))}</time>;
  return <section aria-labelledby={title} aria-busy={!observed}>
    <h2 id={title}>{en ? "Transport progress" : "本合同运输进度"}</h2>
    {!observed ? <p role="status">{en ? "Loading transport progress…" : "正在读取运输进度…"}</p> : !data ? <>
      <p role="status">{en ? "Transport progress is unavailable. Retry or refresh the order." : "暂时无法核对运输进度，请重试或刷新订单。"}</p>
      <button type="button" onClick={() => setQuery({ offset: 0 })}>{en ? "Try again" : "重试"}</button>
    </> : <>
      <h3>{en ? "Confirmed transport segments" : "已确认运输段"}</h3>
      {data.currentPlan ? <ul className="zc-items">{data.currentPlan.segments.map(segment => <li key={segment.id}><div>
        <strong>{segment.title} · {modes[segment.mode][lang]}</strong>
        <p>{en ? "Departure window: " : "计划发运窗口："}{time(segment.departureFrom)} – {time(segment.departureUntil)}</p>
        <p>{en ? "Planned arrival by " : "计划到达不晚于："}{time(segment.arrivalUntil)}</p>
      </div></li>)}</ul> : <p>{en ? "No confirmed transport segments are recorded for this contract yet." : "本合同暂未登记已确认的运输段。"}</p>}
      <h3>{en ? "Waybills" : "运单进度"}</h3>
      {data.waybills.length ? <ul className="zc-items">{data.waybills.map(row => <li key={row.id}><div>
        <strong>{row.number} · {row.segmentTitle}</strong>
        {waybillLink(row)}
        <p>{modes[row.mode][lang]}{row.planId !== data.currentPlan?.id || row.planVersion !== data.currentPlan?.version
          ? en ? " · Original plan" : " · 原计划" : ""}</p>
        {row.loadedAt && <p>{en ? "Loaded: " : "实际装载："}{time(row.loadedAt)}</p>}
        {row.departedAt && <p>{en ? "Departed: " : "实际发运："}{time(row.departedAt)}</p>}
        {row.arrivedAt && <p>{en ? "Arrived: " : "实际到达："}{time(row.arrivedAt)}</p>}
      </div><span className="zc-item-status">{states[row.state][lang]}</span></li>)}</ul>
        : <p>{data.totalWaybills ? en ? "No waybills on this page." : "当前页没有运单。"
          : en ? "There are no visible waybills for this contract yet." : "本合同暂未登记可见运单。"}</p>}
      <p>{en ? "For receipt status, open the delivery batch." : "签收结果请到原交付批次核对。"}</p>
      <div className="zc-controls">
        {data.previous !== null && <button type="button" onClick={() => setQuery({ offset: data.previous! })}>{en ? "Previous page" : "上一页"}</button>}
        {data.next !== null && <button type="button" onClick={() => setQuery({ offset: data.next! })}>{en ? "Next page" : "下一页"}</button>}
        <button type="button" onClick={() => setQuery({ offset: query.offset })}>{en ? "Refresh progress" : "刷新运输进度"}</button>
      </div>
    </>}
  </section>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerOrderTransportProgress(http: OrdersClientRequest, previous: Supplement,
  waybillDestination?: typeof customerWaybillTrackingDestination): Supplement {
  return context => {
    const existing = previous(context), id = context.request.params.id;
    if (local(context.routeId) !== TRANSPORT_CLIENT_ROUTES.order || !context.page.items.some(item => item.destination
      && local(item.destination.routeId) === "transport-exceptions" && item.destination.params?.id === id)) return existing;
    let basis: unknown;
    try { basis = JSON.parse(context.page.actionBasis ?? "null"); } catch { return existing; }
    const order = Basis.safeParse(basis);
    if (!order.success || order.data.id !== id) return existing;
    return <>{existing}<OrderProgress key={`${context.generation}:${id}:${order.data.revision}`} http={http} context={context} order={order.data}
      waybillDestination={waybillDestination} /></>;
  };
}

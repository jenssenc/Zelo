/** 从本人账单回查替代前账单或费用对应合同；账务事实和写入仍由原服务处理。 */
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import { createOrdersClientPort, type OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-settlements";
import { TRANSPORT_CLIENT_ROUTES } from "../transport";

export const customerStatementOrderRoute = SETTLEMENT_CLIENT_ROUTES.statement;
const Id = z.string().uuid(), Parties = z.object({ enterpriseId: Id, customerId: Id });
const StatementBasis = Parties.extend({ recordId: Id, revision: z.number().int().positive() }).strict();
const LineTarget = Parties.extend({ businessKind: z.enum(["transport", "service"]), businessId: Id }).strict();
const StatementReference = Parties.extend({ id: Id, state: z.string(), replacesId: Id.nullable() });

function customerStatementBasis(request: ClientPageRequest, page: ClientPageData) {
  let raw: unknown;
  try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { return undefined; }
  const basis = StatementBasis.safeParse(raw);
  return basis.success && basis.data.recordId === request.params.id && basis.data.enterpriseId === request.params.enterpriseId
    && basis.data.customerId === request.params.customerId ? basis.data : undefined;
}

export function customerStatementOrderLines(request: ClientPageRequest, page: ClientPageData) {
  const basis = customerStatementBasis(request, page);
  if (!basis) return [];
  // 正式账单客户端以原费用号标识费用行，其他摘要项使用固定非费用键。
  const rows = page.items.filter(item => Id.safeParse(item.id).success), counts = new Map<string, number>();
  for (const item of rows) counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
  return rows.map((item, index) => {
    const routeId = item.destination?.routeId, parsed = LineTarget.safeParse(item.destination?.params);
    const target = counts.get(item.id) === 1 && (routeId === SETTLEMENT_CLIENT_ROUTES.business || routeId === `multimodal.${SETTLEMENT_CLIENT_ROUTES.business}`)
      && parsed.success && parsed.data.enterpriseId === basis.enterpriseId && parsed.data.customerId === basis.customerId ? parsed.data : undefined;
    return { id: item.id, position: index + 1, title: item.title, target };
  });
}

export async function readCustomerStatementOrder(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chargeId: string, scope: ClientScope, lifetime: ClientLifetime): Promise<{ status: "changed" } | { status: "available"; orderId: string }> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const target = customerStatementOrderLines(request, page).find(row => row.id === chargeId)?.target;
  if (!target) throw new ClientError("denied");
  const fresh = await createSettlementsClientPort(http).statement(request, scope, lifetime);
  lifetime.assertCurrent();
  const current = customerStatementOrderLines(request, fresh).find(row => row.id === chargeId)?.target;
  if (fresh.actionBasis !== page.actionBasis || !current || current.businessKind !== target.businessKind || current.businessId !== target.businessId)
    return { status: "changed" };
  let observed = false;
  await createOrdersClientPort(http, { orderItems(order) {
    if (order.id !== target.businessId || order.kind !== target.businessKind || order.tenantId !== scope.principal.tenantId
      || order.customerUserId !== scope.principal.subjectId || order.enterpriseId !== target.enterpriseId || order.customerId !== target.customerId)
      throw new ClientError("denied");
    observed = true;
    return [];
  } }).order({ params: { id: target.businessId }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  if (!observed) throw new ClientError("unavailable");
  return { status: "available", orderId: target.businessId };
}

type EarlierStatement = { status: "none" | "unavailable" } | { status: "available"; params: z.infer<typeof Parties> & { id: string } };

export async function readCustomerEarlierStatement(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime): Promise<EarlierStatement> {
  lifetime.assertCurrent();
  const basis = customerStatementBasis(request, page);
  if (!basis || scope.principal.audience !== "client") throw new ClientError("denied");
  const { enterpriseId, customerId, recordId } = basis;
  const read = async (id: string) => {
    let raw: unknown;
    const client = createSettlementsClientPort({ async request(path, input, life) {
      if (path !== `/enterprises/${enterpriseId}/customers/${customerId}/finance/statements/${id}` || input.method !== "get") throw new ClientError("denied");
      raw = await http.request(path, input, life);
      return raw;
    } });
    const displayed = await client.statement({ params: { enterpriseId, customerId, id }, search: "" }, scope, lifetime);
    lifetime.assertCurrent();
    return { displayed, record: StatementReference.parse(raw) };
  };
  const original = await read(recordId);
  if (original.displayed.actionBasis !== page.actionBasis) throw new ClientError("stale");
  const previousId = original.record.replacesId;
  if (!previousId) return { status: "none" };
  if (previousId === recordId) return { status: "unavailable" };
  try {
    // 只顺已提交账单的明确前驱回查；两张账单均走现有客户复权。
    const { record } = await read(previousId);
    if (record.state !== "superseded") return { status: "unavailable" };
    return { status: "available", params: { enterpriseId, customerId, id: previousId } };
  } catch (error) {
    lifetime.assertCurrent();
    if (error instanceof ClientError && error.code === "stale" || error instanceof Error && error.name === "AbortError") throw error;
    return { status: "unavailable" };
  }
}

export function CustomerStatementOrderLinks({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, routeId, generation, request, page, disabled } = context;
  const session = view.getSnapshot().session, owner = session.status === "authenticated" ? clientScopeKey(session.scope) : "";
  const heading = useId(), slot = `statement-order-link:${generation}:${routeId}`;
  const live = useRef({ page, disabled }); live.current = { page, disabled };
  const running = useRef<symbol | undefined>(undefined);
  const [pending, setPending] = useState<string>();
  const [notice, setNotice] = useState<{ page: ClientPageData; position: number; status: "changed" | "unavailable" }>();
  const [earlier, setEarlier] = useState<{ page: ClientPageData; owner: string; result: EarlierStatement }>();
  const orderRoute = routeId.startsWith("multimodal.") ? `multimodal.${TRANSPORT_CLIENT_ROUTES.order}` : TRANSPORT_CLIENT_ROUTES.order;
  const registered = view.runtime.routes.some(route => route.id === orderRoute);
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && now.generation === generation && now.destination?.routeId === routeId
      && now.page.status === "ready" && now.page.data === page && !now.busy && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  useEffect(() => {
    setEarlier(undefined);
    if (session.status !== "authenticated" || !current()) return;
    let active = true;
    const earlierSlot = `${slot}:earlier`, lifetime = view.runtime.captureLifetime(earlierSlot);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(earlierSlot); });
    void readCustomerEarlierStatement(http, request, page, session.scope, lifetime).then(result => {
      if (active && current()) setEarlier({ page, owner, result });
    }).catch(() => { /* 当前原账单不可复核时不放历史链接。 */ }).finally(stop);
    return () => { active = false; stop(); view.runtime.cancel(earlierSlot); };
  }, [page, owner, disabled, view, http, slot]);
  async function open(chargeId: string, position: number) {
    if (!current() || !registered || running.current) return;
    const attempt = Symbol(); running.current = attempt; setPending(chargeId); setNotice(undefined);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    try {
      const result = await view.runtime.withAccess(routeId, "page", slot,
        (scope, life) => readCustomerStatementOrder(http, request, page, chargeId, scope, life), undefined, { request });
      if (running.current !== attempt || !current()) return;
      if (result.status === "changed") { setNotice({ page, position, status: result.status }); return; }
      view.runtime.find(orderRoute);
      // 沿公共外壳的 hash 导航，保留账单原表单的未保存保护和目标页准入。
      window.location.hash = clientHash({ routeId: orderRoute, params: { id: result.orderId } });
    } catch {
      if (running.current === attempt && current()) setNotice({ page, position, status: "unavailable" });
    } finally {
      stop();
      if (running.current === attempt) { running.current = undefined; setPending(undefined); }
    }
  }
  const rows = customerStatementOrderLines(request, page);
  const showOrderLines = rows.length > 0 && registered;
  const history = earlier?.page === page && earlier.owner === owner && current() ? earlier.result : undefined;
  if (!owner || !showOrderLines && (!history || history.status === "none")) return null;
  const en = context.locale !== "zh-CN";
  const rowTitle = (row: typeof rows[number]) => en ? `Line ${row.position} · ${row.title}` : `第 ${row.position} 行 · ${row.title}`;
  const label = (kind: "transport" | "service") => kind === "service"
    ? en ? "View service order" : "查看原服务订单" : en ? "View transport order" : "查看原运输订单";
  const checking = en ? "Checking order…" : "正在核对订单…";
  return <>
    {history?.status === "available" && <p className="zc-status"><a href={clientHash({ routeId, params: history.params })}
      onClick={event => { if (!current()) event.preventDefault(); }}>{en ? "View the replaced statement" : "查看替代前的原账单"}</a></p>}
    {history?.status === "unavailable" && <p className="zc-status" role="status">{en ? "The replaced statement is unavailable." : "替代前的原账单暂不可读。"}</p>}
    {showOrderLines && <section aria-labelledby={heading}>
    <h2 id={heading}>{en ? "Orders by statement line" : "按费用行查看原订单"}</h2>
    <ul className="zc-items">{rows.map(row => <li key={row.position}>
      <div><h2>{rowTitle(row)}</h2>{!row.target && <p>{en ? "No original order link is available for this line." : "本行未提供可核对的原订单关联。"}</p>}</div>
      {row.target && <button type="button" disabled={disabled || !!pending} aria-label={`${rowTitle(row)} · ${label(row.target.businessKind)}`}
        onClick={() => void open(row.id, row.position)}>{pending === row.id ? checking : label(row.target.businessKind)}</button>}
    </li>)}</ul>
    {pending && <p role="status" className="zc-status">{checking}</p>}
    {notice?.page === page && <p role="status" className="zc-status">{notice.status === "changed"
      ? en ? "The statement has changed. Refresh before opening the original order." : "账单已变化，请刷新后再打开原订单。"
      : en ? `The original order for line ${notice.position} is unavailable.` : `暂时无法查看第 ${notice.position} 行的原订单。`}</p>}
    </section>}
  </>;
}

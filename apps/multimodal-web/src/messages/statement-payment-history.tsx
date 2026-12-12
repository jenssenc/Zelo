/** 本人账单逐费用查原付款及款项；只显示原债务或核销明确指向该费用的记录。 */
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientDestination, type ClientLifetime, type ClientPageData, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-settlements";
import { FINANCE_CLIENT_ROUTES } from "../finance";
import { customerStatementOrderLines } from "./statement-orders";
import { StatementChargeRefundLinks } from "./statement-refunds";

const Id = z.string().uuid(), Parties = z.object({ enterpriseId: Id, customerId: Id });
const Business = z.object({ kind: z.enum(["transport", "service"]), id: Id });
const FinanceReferences = z.object({ paymentItems: z.array(Parties.extend({ id: Id, orderId: Id, ownerEnterpriseId: Id, ownerCustomerId: Id.nullable(), business: Business,
  receiptMovementId: Id.nullable(), settlementRecordedAt: z.string().datetime().nullable(), debts: z.array(z.object({ chargeId: Id.nullable(), statementId: Id.nullable() })) })),
  movements: z.array(z.object({ id: Id, state: z.string(), business: Business.nullable(), allocations: z.array(z.object({ chargeId: Id, kind: z.string() })) })) });
type HistoryItem = { id: string; relation: "statement" | "charge" | "receipt" | "allocation"; status?: string; destination?: ClientDestination };
const sameBusiness = (business: z.infer<typeof Business> | null, kind: string, id: string) => business?.kind === kind && business.id === id;

export async function readCustomerStatementPaymentHistory(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chargeId: string, scope: ClientScope, lifetime: ClientLifetime): Promise<HistoryItem[]> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const displayed = customerStatementOrderLines(request, page).find(row => row.id === chargeId)?.target;
  if (!displayed) throw new ClientError("denied");
  const fresh = await createSettlementsClientPort(http).statement(request, scope, lifetime);
  const line = customerStatementOrderLines(request, fresh).find(row => row.id === chargeId)?.target;
  lifetime.assertCurrent();
  if (fresh.actionBasis !== page.actionBasis || !line || line.enterpriseId !== displayed.enterpriseId || line.customerId !== displayed.customerId
    || line.businessKind !== displayed.businessKind || line.businessId !== displayed.businessId) throw new ClientError("stale");
  const { enterpriseId, customerId, businessKind, businessId } = line, statementId = Id.parse(request.params.id);
  const path = `/enterprises/${enterpriseId}/customers/${customerId}/finance`;
  let raw: unknown;
  const report = await createSettlementsClientPort({ async request(p, input, life) {
    if (p !== path || input.method !== "get" || input.query?.kind !== businessKind || input.query.id !== businessId) throw new ClientError("denied");
    raw = await http.request(p, input, life); return raw;
  } }).business({ params: line, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const current = FinanceReferences.parse(raw), cards = new Map(report.items.map(item => [item.id, item]));
  if (cards.size !== report.items.length) throw new ClientError("unavailable");
  const related: HistoryItem[] = [], receiptIds = new Set<string>();
  const destination = (candidate: ClientDestination | undefined, routeId: string, id: string) => {
    if (candidate?.routeId === routeId && candidate.params?.id === id && candidate.params.enterpriseId === enterpriseId && candidate.params.customerId === customerId)
      return { routeId, params: { enterpriseId, customerId, id } };
  };
  for (const item of current.paymentItems) {
    if (item.enterpriseId !== enterpriseId || item.customerId !== customerId || !sameBusiness(item.business, businessKind, businessId)) continue;
    const listed = item.debts.filter(debt => debt.chargeId === chargeId && (debt.statementId === null || debt.statementId === statementId));
    if (!listed.length) continue;
    const id = `payment-${item.id}`, card = cards.get(id);
    if (!card) continue;
    related.push({ id, relation: listed.some(debt => debt.statementId === statementId) ? "statement" : "charge", status: card.status,
      destination: item.ownerEnterpriseId === enterpriseId && item.ownerCustomerId === customerId
        ? destination(card.destination, FINANCE_CLIENT_ROUTES.paymentOrder, item.orderId) : undefined });
    if (item.receiptMovementId && item.settlementRecordedAt) receiptIds.add(item.receiptMovementId);
  }
  for (const movement of current.movements) {
    if (movement.state !== "confirmed" || !sameBusiness(movement.business, businessKind, businessId)) continue;
    const allocated = movement.allocations.some(allocation => allocation.chargeId === chargeId && allocation.kind === "allocate");
    if (!allocated && !receiptIds.has(movement.id)) continue;
    const id = `movement-${movement.id}`, card = cards.get(id), linked = destination(card?.destination, SETTLEMENT_CLIENT_ROUTES.movement, movement.id);
    if (linked) related.push({ id, relation: allocated ? "allocation" : "receipt", status: card?.status, destination: linked });
  }
  return related;
}

export async function readCustomerStatementPaymentHistoryTarget(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chargeId: string, chosen: HistoryItem, scope: ClientScope, lifetime: ClientLifetime) {
  const current = await readCustomerStatementPaymentHistory(http, request, page, chargeId, scope, lifetime);
  const item = current.find(row => row.id === chosen.id && row.relation === chosen.relation), target = item?.destination, expected = chosen.destination;
  if (!target?.params || !expected?.params || target.routeId !== expected.routeId || JSON.stringify(target.params) !== JSON.stringify(expected.params))
    throw new ClientError("unavailable");
  const port = createSettlementsClientPort(http), read = target.routeId === FINANCE_CLIENT_ROUTES.paymentOrder ? port.paymentOrder : port.movement;
  await read({ params: target.params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  return { status: "available", destination: target } as const;
}

type Open = (read: (scope: ClientScope, lifetime: ClientLifetime) => Promise<{ status: "available"; destination: ClientDestination }>) => Promise<void>;
export function StatementChargePaymentHistory({ context, http, chargeId, busy, hasRoute, open }: { context: ClientPageSupplementContext;
  http: OrdersClientRequest; chargeId: string; busy: boolean; hasRoute: (id: string) => boolean; open: Open }) {
  const { view, request, routeId, generation, page, locale, disabled } = context, { session } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "", key = JSON.stringify([owner, generation, chargeId]), slot = `statement-payment-history:${generation}`;
  const live = useRef({ key, page, disabled, busy }); live.current = { key, page, disabled, busy };
  const [result, setResult] = useState<{ key: string; page: ClientPageData; items?: HistoryItem[] }>();
  const [loading, setLoading] = useState(false), running = useRef<symbol | undefined>(undefined);
  const current = () => {
    const now = view.getSnapshot();
    return live.current.key === key && live.current.page === page && !live.current.disabled && !live.current.busy && !now.busy
      && now.generation === generation && now.destination?.routeId === routeId && now.page.status === "ready" && now.page.data === page
      && now.session.status === "authenticated" && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  const read = async () => {
    if (!scope || !current() || running.current) return;
    const attempt = Symbol(); running.current = attempt; setLoading(true); setResult(undefined);
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    try {
      const items = await readCustomerStatementPaymentHistory(http, request, page, chargeId, scope, life);
      if (running.current === attempt && current()) setResult({ key, page, items });
    } catch {
      if (running.current === attempt && current()) setResult({ key, page });
    } finally {
      stop(); if (running.current === attempt) { running.current = undefined; setLoading(false); }
    }
  };
  if (!chargeId || !owner || !hasRoute(FINANCE_CLIENT_ROUTES.paymentOrder) && !hasRoute(SETTLEMENT_CLIENT_ROUTES.movement)) return null;
  const en = locale === "en-US", observed = result?.key === key && result.page === page ? result : undefined;
  const labels = en ? { statement: "Payment explicitly linked to this statement", charge: "Payment linked to this charge", receipt: "Original receipt", allocation: "Original receipt with an allocation to this charge" }
    : { statement: "明确关联本账单的付款", charge: "关联本费用的付款", receipt: "原到账款项", allocation: "含本费用核销记录的原款项" };
  return <div><button type="button" disabled={disabled || busy || loading} onClick={() => void read()}>
    {loading ? en ? "Checking…" : "正在核对…" : en ? "Find payments and allocations for this charge" : "查看本费用原付款与核销"}
  </button>
  {observed && (!observed.items?.length ? <p role="status">{observed.items
    ? en ? "No readable payment record references this charge." : "未查到明确关联本费用的可读付款记录。"
    : en ? "The original payment records are unavailable." : "暂时无法核对原付款记录。"}</p>
    : <ul className="zc-items">{observed.items.map(item => <li key={item.id}><span>{labels[item.relation]}{item.status ? ` · ${item.status}` : ""}</span>
      {item.destination && hasRoute(item.destination.routeId) && <button type="button" disabled={disabled || busy || loading}
        onClick={() => { if (current()) void open((scope, life) => readCustomerStatementPaymentHistoryTarget(http, request, page, chargeId, item, scope, life)); }}>
        {en ? "Open original record" : "打开原记录"}</button>}
    </li>)}</ul>)}
  <StatementChargeRefundLinks key={chargeId} context={context} http={http} chargeId={chargeId} busy={busy || loading}
    open={open} readHistory={readCustomerStatementPaymentHistory} />
  </div>;
}

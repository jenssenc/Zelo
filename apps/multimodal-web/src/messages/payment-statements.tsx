/** 付款子项回查直接引用的原账单和原款项，沿用该子项的客户和销售方读权。 */
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-settlements";
import { FINANCE_CLIENT_ROUTES } from "../finance";

export const customerPaymentStatementRoute = FINANCE_CLIENT_ROUTES.paymentOrder;
const Id = z.string().uuid(), Parties = z.object({ enterpriseId: Id, customerId: Id });
const RecordRef = Parties.extend({ id: Id });
const Business = z.object({ kind: z.enum(["transport", "service"]), id: Id });
const Line = Parties.extend({ id: Id, orderId: Id, sellerName: z.string(), business: Business,
  receiptMovementId: Id.nullable(), settlementRecordedAt: z.string().datetime().nullable(),
  debts: z.array(z.object({ statementId: Id.nullable() })) });
const Payment = RecordRef.extend({ items: z.array(Line) });
const Movement = z.object({ id: Id, state: z.string(), business: Business.nullable() });
type Item = { itemId: string; position: number; seller: string };
type Target = Item & { statementPosition: number; params: z.infer<typeof RecordRef> };
type ShownLine = { item: z.infer<typeof Line>; position: number };
type ReadyReceipt = Item & { status: "linked"; params: z.infer<typeof RecordRef>; business: z.infer<typeof Business> };
type Receipt = ReadyReceipt | (Item & { status: "waiting" });
const local = (name: string) => name.startsWith("multimodal.") ? name.slice("multimodal.".length) : name;

async function readCustomerPaymentLines(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime): Promise<ShownLine[]> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const params = RecordRef.parse(request.params), { enterpriseId, customerId, id } = params;
  let raw: unknown;
  const refreshed = await createSettlementsClientPort({ async request(path, input, life) {
    if (path !== `/enterprises/${enterpriseId}/customers/${customerId}/finance/payments/${id}` || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(path, input, life);
    return raw;
  } }).paymentOrder({ params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  if (refreshed.actionBasis !== page.actionBasis) throw new ClientError("stale");
  const value = Payment.parse(raw);
  if (value.id !== id || value.enterpriseId !== enterpriseId || value.customerId !== customerId
    || new Set(value.items.map(item => item.id)).size !== value.items.length) throw new ClientError("denied");
  return value.items.flatMap((item, index) => {
    const card = page.items.find(row => row.id === item.id), shown = card?.destination, anchor = shown?.params;
    // 未设动作版本的已付款页仍以展示的子项和其原业务范围防止串单。
    if (item.orderId !== id || !shown || local(shown.routeId) !== SETTLEMENT_CLIENT_ROUTES.business || !anchor
      || anchor.enterpriseId !== item.enterpriseId || anchor.customerId !== item.customerId
      || anchor.businessKind !== item.business.kind || anchor.businessId !== item.business.id) return [];
    return [{ item, position: index + 1 }];
  });
}

function paymentStatements(lines: ShownLine[]): Target[] {
  return lines.flatMap(({ item, position }) => {
    const statements = new Set(item.debts.flatMap(debt => debt.statementId ? [debt.statementId] : []));
    return [...statements].map((statementId, statementIndex) => ({ itemId: item.id, position, statementPosition: statementIndex + 1, seller: item.sellerName,
      params: { enterpriseId: item.enterpriseId, customerId: item.customerId, id: statementId } }));
  });
}

function paymentReceipts(lines: ShownLine[]): Receipt[] {
  return lines.map(({ item, position }) => {
    const shown = { itemId: item.id, position, seller: item.sellerName };
    if (!item.receiptMovementId || !item.settlementRecordedAt) return { ...shown, status: "waiting" };
    return { ...shown, status: "linked", business: item.business,
      params: { enterpriseId: item.enterpriseId, customerId: item.customerId, id: item.receiptMovementId } };
  });
}

export async function readCustomerPaymentStatementTargets(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime): Promise<Target[]> {
  return paymentStatements(await readCustomerPaymentLines(http, request, page, scope, lifetime));
}

export async function readCustomerPaymentResults(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime) {
  const lines = await readCustomerPaymentLines(http, request, page, scope, lifetime);
  return { statements: paymentStatements(lines), receipts: paymentReceipts(lines) };
}

export async function readCustomerPaymentStatement(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chosen: Target, scope: ClientScope, lifetime: ClientLifetime) {
  const targets = await readCustomerPaymentStatementTargets(http, request, page, scope, lifetime);
  const target = targets.find(item => item.itemId === chosen.itemId && item.params.id === chosen.params.id
    && item.params.enterpriseId === chosen.params.enterpriseId && item.params.customerId === chosen.params.customerId);
  if (!target) throw new ClientError("unavailable");
  // 进入前按该子项双方再次走原客户账单读口；付款总单双方不能代替子项权限。
  await createSettlementsClientPort(http).statement({ params: target.params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  return target.params;
}

export async function readCustomerPaymentMovement(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chosen: ReadyReceipt, scope: ClientScope, lifetime: ClientLifetime) {
  const lines = await readCustomerPaymentLines(http, request, page, scope, lifetime);
  const target = paymentReceipts(lines).find(item => item.status === "linked" && item.itemId === chosen.itemId
    && item.params.id === chosen.params.id && item.params.enterpriseId === chosen.params.enterpriseId && item.params.customerId === chosen.params.customerId);
  if (!target || target.status !== "linked") throw new ClientError("unavailable");
  const { enterpriseId, customerId, id } = target.params;
  let raw: unknown;
  await createSettlementsClientPort({ async request(path, input, life) {
    if (path !== `/enterprises/${enterpriseId}/customers/${customerId}/finance/movements/${id}` || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(path, input, life);
    return raw;
  } }).movement({ params: target.params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const value = Movement.parse(raw);
  if (value.id !== id || value.state !== "confirmed" || value.business?.kind !== target.business.kind || value.business?.id !== target.business.id)
    throw new ClientError("unavailable");
  return target.params;
}

export function CustomerPaymentStatementLinks({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, request, page, routeId, generation, disabled, locale } = context;
  const session = view.getSnapshot().session, en = locale === "en-US";
  const scope = session.status === "authenticated" ? session.scope : undefined, owner = scope ? clientScopeKey(scope) : "";
  const slot = `customer-payment-statements:${generation}`, heading = useId();
  const live = useRef({ page, disabled }); live.current = { page, disabled };
  const [choices, setChoices] = useState<{ page: ClientPageData; owner: string; result: Awaited<ReturnType<typeof readCustomerPaymentResults>> }>();
  const [pending, setPending] = useState<string>(), [failure, setFailure] = useState<{ page: ClientPageData; movement: boolean }>();
  const running = useRef<symbol | undefined>(undefined);
  const prefix = routeId.startsWith("multimodal.") ? "multimodal." : "";
  const statementRoute = `${prefix}${SETTLEMENT_CLIENT_ROUTES.statement}`, movementRoute = `${prefix}${SETTLEMENT_CLIENT_ROUTES.movement}`;
  const hasStatement = view.runtime.routes.some(route => route.id === statementRoute), hasMovement = view.runtime.routes.some(route => route.id === movementRoute);
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && now.generation === generation && now.destination?.routeId === routeId
      && now.page.status === "ready" && now.page.data === page && !now.busy && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  useEffect(() => {
    setChoices(undefined);
    if (!scope || !hasStatement && !hasMovement || !current()) return;
    let active = true;
    const choiceSlot = `${slot}:choices`, lifetime = view.runtime.captureLifetime(choiceSlot);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(choiceSlot); });
    void readCustomerPaymentResults(http, request, page, scope, lifetime).then(result => {
      if (active && current()) setChoices({ page, owner, result });
    }).catch(() => { /* 无当前已获权定位时保留原付款详情。 */ }).finally(stop);
    return () => { active = false; stop(); view.runtime.cancel(choiceSlot); };
  }, [page, owner, hasStatement, hasMovement, disabled, view, http, slot]);
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(`${slot}:open`); }, [view, slot]);
  async function open(target: Target | ReadyReceipt) {
    const movement = "status" in target, destination = movement ? movementRoute : statementRoute;
    if (!scope || !(movement ? hasMovement : hasStatement) || !current() || running.current) return;
    const attempt = Symbol(), openSlot = `${slot}:open`;
    running.current = attempt; setPending(`${movement ? "movement" : "statement"}:${target.itemId}:${target.params.id}`); setFailure(undefined);
    const lifetime = view.runtime.captureLifetime(openSlot);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(openSlot); });
    try {
      const params = "status" in target ? await readCustomerPaymentMovement(http, request, page, target, scope, lifetime)
        : await readCustomerPaymentStatement(http, request, page, target, scope, lifetime);
      if (running.current !== attempt || !current()) return;
      view.runtime.find(destination);
      window.location.hash = clientHash({ routeId: destination, params });
    } catch {
      if (running.current === attempt && current()) setFailure({ page, movement });
    } finally {
      stop();
      if (running.current === attempt) { running.current = undefined; setPending(undefined); }
    }
  }
  const result = choices?.page === page && choices.owner === owner && current() ? choices.result : undefined;
  const targets = hasStatement ? result?.statements ?? [] : [], receipts = hasMovement ? result?.receipts ?? [] : [];
  if (!targets.length && !receipts.length) return null;
  return <section aria-labelledby={heading}>
    <h2 id={heading}>{en ? "Original statements and receipts" : "付款项的原账单和原款项"}</h2>
    {!!targets.length && <ul className="zc-items">{targets.map(target => {
      const key = `statement:${target.itemId}:${target.params.id}`;
      return <li key={key}><button type="button" disabled={disabled || !!pending} onClick={() => void open(target)}>
        {pending === key ? en ? "Checking statement…" : "正在核对原账单…"
          : en ? `View item ${target.position}, statement ${target.statementPosition} · ${target.seller}`
            : `查看第 ${target.position} 项的第 ${target.statementPosition} 张原账单 · ${target.seller}`}
      </button></li>;
    })}</ul>}
    {!!receipts.length && <ul className="zc-items">{receipts.map(receipt => {
      if (receipt.status === "waiting") return <li key={`movement:${receipt.itemId}`}>
        <p>{en ? `Item ${receipt.position} · ${receipt.seller} · Receipt pending verification`
          : `第 ${receipt.position} 项 · ${receipt.seller} · 原款项待核对`}</p></li>;
      const key = `movement:${receipt.itemId}:${receipt.params.id}`;
      return <li key={key}><button type="button" disabled={disabled || !!pending} onClick={() => void open(receipt)}>
        {pending === key ? en ? "Checking receipt…" : "正在核对原款项…"
          : en ? `View item ${receipt.position} receipt and allocations · ${receipt.seller}`
            : `查看第 ${receipt.position} 项原款项与核销记录 · ${receipt.seller}`}
      </button></li>;
    })}</ul>}
    {failure?.page === page && <p role="status" className="zc-status">{failure.movement
      ? en ? "The original receipt is unavailable." : "这笔付款引用的原款项暂不可读。"
      : en ? "The original statement is unavailable." : "这笔付款引用的原账单暂不可读。"}</p>}
  </section>;
}

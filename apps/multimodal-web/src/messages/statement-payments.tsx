/** 从本人账单的原费用进入现有付款准备，只用原操作收据定位已保存的付款方案。 */
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientDestination, type ClientLifetime, type ClientOperationReference,
  type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-settlements";
import { FINANCE_CLIENT_ROUTES as routes } from "../finance";
import { customerStatementOrderLines } from "./statement-orders";
import { StatementChargePaymentHistory } from "./statement-payment-history";
import { renderCustomerRefundProgress } from "./refund-progress";

const Id = z.string().uuid(), Parties = z.object({ enterpriseId: Id, customerId: Id });
const BusinessKind = z.enum(["transport", "service"]), Business = z.object({ kind: BusinessKind, id: Id });
// 正式客户端已解码响应，只取原记录的关联字段。
const Statement = z.object({ state: z.string(), lines: z.array(z.object({ chargeId: Id, business: Business.nullable() })) });
const Charges = z.object({ charges: z.array(z.object({ id: Id, business: Business })) });
const PreparePage = Parties.extend({ businessKind: BusinessKind, businessId: Id, chargeId: Id, accountId: Id.optional(), statementId: Id.optional() });
const PrepareTarget = Parties.extend({ kind: z.literal("business"), id: Id, businessKind: BusinessKind.optional() }).strict();
const SavedReceipt = z.object({ status: z.literal("recorded"), receipt: z.object({ recordId: Id, business: Business }) });
const Payment = z.object({ items: z.array(Parties.extend({ orderId: Id, business: Business, account: z.object({ id: Id }),
  debts: z.array(z.object({ chargeId: Id.nullable(), statementId: Id.nullable().optional() })) })) });
const prepareAction = "prepare-payment", local = (routeId: string) => routeId.startsWith("multimodal.") ? routeId.slice("multimodal.".length) : routeId;
type Port = ReturnType<typeof createSettlementsClientPort>;
type Navigation = { status: "available"; destination: ClientDestination } | { status: "unknown" };
const financePath = ({ enterpriseId, customerId }: z.infer<typeof Parties>) => `/enterprises/${enterpriseId}/customers/${customerId}/finance`;

async function observeFinance<T>(http: OrdersClientRequest, path: string, read: (port: Port) => Promise<T>) {
  let raw: unknown;
  const value = await read(createSettlementsClientPort({ async request(requested, input, life) {
    if (requested !== path || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(requested, input, life); return raw;
  } }));
  return { value, raw };
}

export async function readCustomerStatementPaymentPreparation(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chargeId: string, scope: ClientScope, lifetime: ClientLifetime): Promise<Navigation> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const line = customerStatementOrderLines(request, page).find(row => row.id === chargeId)?.target;
  if (!line) throw new ClientError("denied");
  const path = financePath(line), id = Id.parse(request.params.id);
  const original = await observeFinance(http, `${path}/statements/${id}`, port => port.statement(request, scope, lifetime));
  lifetime.assertCurrent();
  if (original.value.actionBasis !== page.actionBasis) throw new ClientError("stale");
  const statement = Statement.parse(original.raw), rows = statement.lines.filter(row => row.chargeId === chargeId);
  if (rows.length !== 1 || rows[0].business?.kind !== line.businessKind || rows[0].business.id !== line.businessId) throw new ClientError("stale");
  // 当前账单作为来源交原付款服务复核；历史或有争议账单仍在原逐行异议入口处理。
  if (statement.state !== "pending" && statement.state !== "confirmed") throw new ClientError("unavailable");
  const params = { ...line, chargeId, statementId: id };
  const current = await observeFinance(http, path, port => port.paymentPreparation({ params, search: "" }, scope, lifetime));
  lifetime.assertCurrent();
  const charges = Charges.parse(current.raw).charges.filter(charge => charge.id === chargeId);
  if (!current.value.actionBasis || charges.length !== 1 || charges[0].business.kind !== line.businessKind || charges[0].business.id !== line.businessId)
    throw new ClientError("unavailable");
  return { status: "available", destination: { routeId: routes.paymentPrepare, params } };
}

export async function readCustomerPreparedPayment(http: OrdersClientRequest, request: ClientPageRequest, reference: ClientOperationReference,
  scope: ClientScope, lifetime: ClientLifetime): Promise<Navigation> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || local(reference.routeId) !== routes.paymentPrepare
    || reference.actionId !== prepareAction) throw new ClientError("denied");
  const selected = PreparePage.parse(request.params);
  let target: z.infer<typeof PrepareTarget>;
  try { target = PrepareTarget.parse(JSON.parse(reference.targetId)); } catch { throw new ClientError("denied"); }
  if (selected.enterpriseId !== target.enterpriseId || selected.customerId !== target.customerId || target.businessKind && selected.businessKind !== target.businessKind
    || selected.businessId !== target.id) throw new ClientError("denied");
  const path = financePath(selected), operationId = Id.parse(reference.operationKey);
  const receipt = await observeFinance(http, `${path}/operations/${operationId}`,
    port => port.readPaymentReceipt({ ...reference, routeId: routes.paymentPrepare }, scope, lifetime));
  lifetime.assertCurrent();
  if (receipt.value.status === "unknown") return { status: "unknown" };
  if (receipt.value.status !== "recorded") throw new ClientError("unavailable");
  // 旧操作定位可能没有合同类型，使用同号原收据补证，再核原付款子项。
  const { recordId: id, business } = SavedReceipt.parse(receipt.raw).receipt;
  const { enterpriseId, customerId, businessKind, businessId, chargeId, accountId, statementId } = selected, params = { enterpriseId, customerId, id };
  if (business.kind !== businessKind || business.id !== businessId) throw new ClientError("unavailable");
  const original = await observeFinance(http, `${path}/payments/${id}`, port => port.paymentOrder({ params, search: "" }, scope, lifetime));
  lifetime.assertCurrent();
  // 原操作定位是合同粒度；还须以总单中的原债务核对当前费用，不能用同合同的其他付款替代。
  const matching = Payment.parse(original.raw).items.filter(item => item.orderId === id && item.enterpriseId === enterpriseId && item.customerId === customerId
    && item.business.kind === businessKind && item.business.id === businessId && (!accountId || item.account.id === accountId)
    && item.debts.some(debt => debt.chargeId === chargeId && (!statementId || debt.statementId === statementId)));
  if (matching.length !== 1) throw new ClientError("unavailable");
  return { status: "available", destination: { routeId: routes.paymentOrder, params } };
}

function useOriginalPaymentNavigation(context: ClientPageSupplementContext) {
  const { view, page, routeId, generation, disabled } = context, { session } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "", prefix = local(routeId) === routeId ? "" : "multimodal.", slot = `statement-payment:${generation}:${routeId}`;
  const live = useRef({ page, disabled }); live.current = { page, disabled };
  const running = useRef<symbol | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ page: ClientPageData; owner: string; kind: "stale" | "unknown" | "unavailable" }>();
  const hasRoute = (id: string, action?: string) => view.runtime.routes.some(route => route.id === `${prefix}${id}` && (!action || route.actions?.some(item => item.id === action)));
  const current = () => {
    const state = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && state.destination?.routeId === routeId && state.generation === generation && !state.busy
      && state.page.status === "ready" && state.page.data === page && state.session.status === "authenticated"
      && state.session.scope.principal.audience === "client" && clientScopeKey(state.session.scope) === owner;
  };
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function open(read: (scope: ClientScope, life: ClientLifetime) => Promise<Navigation>, originalReference?: () => boolean) {
    const active = () => current() && (!originalReference || originalReference());
    if (!scope || !active() || running.current) return;
    const attempt = Symbol(); running.current = attempt; setBusy(true); setFailure(undefined);
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!active()) view.runtime.cancel(slot); });
    try {
      const value = await read(scope, life);
      if (!active() || running.current !== attempt) return;
      if (value.status === "unknown") { setFailure({ page, owner, kind: "unknown" }); return; }
      const { destination } = value, target = `${prefix}${destination.routeId}`;
      view.runtime.find(target);
      window.location.hash = clientHash({ ...destination, routeId: target });
    } catch (error) {
      if (active() && running.current === attempt) setFailure({ page, owner, kind: error instanceof ClientError && error.code === "stale" ? "stale" : "unavailable" });
    } finally {
      stop(); if (running.current === attempt) { running.current = undefined; setBusy(false); }
    }
  }
  return { open, hasRoute, busy, owner, failure: failure?.page === page && failure.owner === owner && current() ? failure.kind : undefined };
}

function StatementPaymentPreparation({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { request, page, disabled, locale } = context, heading = useId(), field = useId(), links = useOriginalPaymentNavigation(context);
  const [selection, setSelection] = useState<{ page: ClientPageData; owner: string; id: string }>();
  const rows = customerStatementOrderLines(request, page).filter(row => row.target);
  const chargeId = selection?.page === page && selection.owner === links.owner && rows.some(row => row.id === selection.id) ? selection.id : "";
  const canPrepare = links.hasRoute(routes.paymentPrepare, prepareAction);
  if (!links.owner || !rows.length || !canPrepare && !links.hasRoute(routes.paymentOrder) && !links.hasRoute(routes.movement)) return null;
  const en = locale === "en-US";
  return <section aria-labelledby={heading}>
    <h2 id={heading}>{en ? "Pay an original charge" : "按账单费用行办理付款"}</h2>
    <label htmlFor={field}>{en ? "Statement line" : "选择费用行"}</label>{" "}
    <select id={field} value={chargeId} disabled={disabled || links.busy} onChange={event => setSelection({ page, owner: links.owner, id: event.target.value })}>
      <option value="">{en ? "Choose a line" : "请选择一笔原费用"}</option>
      {rows.map(row => <option key={row.id} value={row.id}>{en ? `Line ${row.position}` : `第 ${row.position} 行`} · {row.title}</option>)}
    </select>{" "}
    {canPrepare && <button type="button" disabled={disabled || links.busy || !chargeId}
      onClick={() => void links.open((scope, life) => readCustomerStatementPaymentPreparation(http, request, page, chargeId, scope, life))}>
      {links.busy ? en ? "Checking…" : "正在核对…" : en ? "Open payment preparation" : "前往原付款准备"}
    </button>}
    <StatementChargePaymentHistory key={chargeId} context={context} http={http} chargeId={chargeId} busy={links.busy} hasRoute={links.hasRoute} open={links.open} />
    {links.failure && <p role="status">{links.failure === "stale" ? en ? "The statement changed. Refresh before preparing payment." : "账单已变化，请刷新后再办理。"
      : en ? "The original payment is unavailable for this line." : "本行的原付款入口暂不可用，请核对当前账单和原付款状态。"}</p>}
  </section>;
}

function PreparedPaymentResult({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, routeId, request, disabled, locale } = context, links = useOriginalPaymentNavigation(context), { feedback } = view.getSnapshot();
  const reference = feedback?.status === "recorded" && feedback.reference.routeId === routeId && feedback.reference.actionId === prepareAction ? feedback.reference : undefined;
  if (!reference || !links.owner || !links.hasRoute(routes.paymentOrder)) return null;
  const currentReference = () => {
    const response = view.getSnapshot().feedback;
    return response?.status === "recorded" && response.reference.routeId === routeId && response.reference.actionId === prepareAction
      && response.reference.operationKey === reference.operationKey && response.reference.targetId === reference.targetId;
  };
  const en = locale === "en-US";
  return <div><button type="button" disabled={disabled || links.busy}
    onClick={() => void links.open((scope, life) => readCustomerPreparedPayment(http, request, reference, scope, life), currentReference)}>
    {links.busy ? en ? "Checking the original result…" : "正在核对原操作结果…" : en ? "Review this payment plan" : "查看这次付款明细"}
  </button>{links.failure && <p role="status">{links.failure === "unknown" ? en ? "The original result is still pending. Read the same operation again later."
    : "原操作结果仍待核对，请稍后读取同一操作。" : en ? "This payment plan is unavailable." : "暂时无法核对这次付款明细。"}</p>}</div>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerStatementPaymentSlots(http: OrdersClientRequest, previous: Supplement): Supplement {
  return context => {
    const existing = previous(context), route = local(context.routeId);
    if (route === SETTLEMENT_CLIENT_ROUTES.statement) return <>{existing}<StatementPaymentPreparation context={context} http={http} /></>;
    if (route === routes.paymentPrepare) return <>{existing}<PreparedPaymentResult context={context} http={http} /></>;
    const refund = renderCustomerRefundProgress(context, http);
    return refund === undefined ? existing : <>{existing}{refund}</>;
  };
}

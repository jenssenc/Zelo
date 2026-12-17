/** 从本人账单的已核原款项读取退款及申请，不推定某笔退款已分给本费用。 */
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientDestination, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createRefundApplicationsClientPort, REFUND_APPLICATION_CLIENT_ROUTE } from "@rental-os/multimodal-core/client-refund-applications";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-settlements";
import { customerStatementOrderLines } from "./statement-orders";

const Id = z.string().uuid(), Parties = z.object({ enterpriseId: Id, customerId: Id });
const Business = z.object({ kind: z.enum(["transport", "service"]), id: Id });
const Movement = z.object({ id: Id, revision: z.number().int().positive(), state: z.string(), business: Business.nullable(),
  allocations: z.array(z.object({ chargeId: Id, kind: z.string(), availableRefundAmount: z.string().nullable() })) });
const Refund = z.object({ id: Id, movementId: Id, revision: z.number().int().positive(), amount: z.string(), resultAt: z.string().datetime().nullable(),
  state: z.enum(["draft", "reserved", "unknown", "succeeded", "failed", "cancelled"]) });
const Finance = z.object({ movements: z.array(Movement), refunds: z.array(Refund) });
const Origin = Parties.extend({ refundId: Id, movementId: Id });
const Applications = z.object({ rows: z.array(Origin), total: z.number().int().nonnegative() });
const Draft = Origin.extend({ expectedRevision: z.number().int().positive(), movementRevision: z.number().int().positive(), movementState: z.literal("confirmed") });
type ReadHistory = typeof import("./statement-payment-history")["readCustomerStatementPaymentHistory"];
type RefundView = z.infer<typeof Refund>;
type ScopeLine = NonNullable<ReturnType<typeof customerStatementOrderLines>[number]["target"]>;
type Source = { id: string; relation: "allocation" | "receipt"; refundable: boolean; refunds: RefundView[] };
const sameBusiness = (movement: z.infer<typeof Movement>, line: ScopeLine) => movement.business?.kind === line.businessKind && movement.business.id === line.businessId;
const receiptPath = ({ enterpriseId, customerId }: z.infer<typeof Parties>) => `/enterprises/${enterpriseId}/customers/${customerId}/finance`;
const inScope = (item: z.infer<typeof Origin>, line: ScopeLine, movementId: string, refundId: string) => item.enterpriseId === line.enterpriseId
  && item.customerId === line.customerId && item.movementId === movementId && item.refundId === refundId;

export async function readCustomerStatementRefunds(http: OrdersClientRequest, readHistory: ReadHistory, request: ClientPageRequest,
  page: ClientPageData, chargeId: string, scope: ClientScope, lifetime: ClientLifetime): Promise<{ line: ScopeLine; sources: Source[] }> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const line = customerStatementOrderLines(request, page).find(row => row.id === chargeId)?.target;
  if (!line) throw new ClientError("denied");
  const path = receiptPath(line);
  let raw: unknown;
  const history = await readHistory({ async request(route, input, life) {
    if (input.method !== "get" || (route !== path && route !== `${path}/statements/${request.params.id}`)) throw new ClientError("denied");
    const response = await http.request(route, input, life);
    if (route === path) raw = response;
    return response;
  } }, request, page, chargeId, scope, lifetime);
  lifetime.assertCurrent();
  const value = Finance.parse(raw), movements = new Map(value.movements.map(row => [row.id, row]));
  if (movements.size !== value.movements.length || new Set(value.refunds.map(row => row.id)).size !== value.refunds.length) throw new ClientError("unavailable");
  const sources = history.flatMap(item => {
    if (item.relation !== "allocation" && item.relation !== "receipt" || item.destination?.routeId !== SETTLEMENT_CLIENT_ROUTES.movement) return [];
    const original = item.destination.params;
    if (original?.enterpriseId !== line.enterpriseId || original.customerId !== line.customerId) return [];
    const movement = movements.get(original.id);
    if (!movement || movement.state !== "confirmed" || !sameBusiness(movement, line)) return [];
    const refundable = movement.allocations.some(row => row.kind === "allocate" && row.chargeId === chargeId
      && row.availableRefundAmount !== null && row.availableRefundAmount !== "0.00");
    return [{ id: movement.id, relation: item.relation, refundable, refunds: value.refunds.filter(row => row.movementId === movement.id) }];
  });
  return { line, sources };
}

export async function readCustomerStatementRefundApplication(http: OrdersClientRequest, readHistory: ReadHistory, request: ClientPageRequest,
  page: ClientPageData, chargeId: string, movementId: string, refundId: string, scope: ClientScope, lifetime: ClientLifetime) {
  const { line, sources } = await readCustomerStatementRefunds(http, readHistory, request, page, chargeId, scope, lifetime);
  const source = sources.find(row => row.id === movementId), original = source?.refunds.find(row => row.id === refundId);
  if (!source || !original) throw new ClientError("unavailable");
  const { enterpriseId, customerId } = line, movementPath = `${receiptPath(line)}/movements/${movementId}`;
  let rawMovement: unknown;
  await createSettlementsClientPort({ async request(route, input, life) {
    if (route !== movementPath || input.method !== "get") throw new ClientError("denied");
    rawMovement = await http.request(route, input, life); return rawMovement;
  } }).movement({ params: { enterpriseId, customerId, id: movementId }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const movement = Movement.parse(rawMovement);
  if (movement.id !== movementId || movement.state !== "confirmed" || !sameBusiness(movement, line)
    || source.relation === "allocation" && !movement.allocations.some(row => row.chargeId === chargeId && row.kind === "allocate"))
    throw new ClientError("stale");

  const root = `${receiptPath(line)}/refund-applications`, params = { enterpriseId, customerId, refundId };
  let rawList: unknown;
  const application = await createRefundApplicationsClientPort({ async request(route, input, life) {
    if (input.method !== "get" || (route !== root && route !== `${root}/drafts/${refundId}`)
      || route === root && input.query?.refundId !== refundId) throw new ClientError("denied");
    const response = await http.request(route, input, life);
    if (route === root) rawList = response;
    return response;
  } }).load({ params, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const list = Applications.parse(rawList);
  if (list.rows.some(row => !inScope(row, line, movementId, refundId)) || (list.total > 0) !== (list.rows.length > 0)) throw new ClientError("unavailable");
  if (list.total === 0) {
    if (original.state !== "draft" || !application.actionBasis) throw new ClientError("unavailable");
    const draft = Draft.parse(JSON.parse(application.actionBasis));
    if (!inScope(draft, line, movementId, refundId) || draft.expectedRevision !== original.revision || draft.movementRevision !== movement.revision)
      throw new ClientError("stale");
  }
  return { status: "available", destination: { routeId: REFUND_APPLICATION_CLIENT_ROUTE, params } } as const;
}

const labels = { draft: ["原退款草稿", "Original refund draft"], reserved: ["已占用待退款", "Reserved, pending refund"], unknown: ["原退款结果待核", "Original refund outcome pending"],
  succeeded: ["原退款已核实", "Refund confirmed"], failed: ["原退款确定失败", "Refund failed"], cancelled: ["原退款已取消", "Refund cancelled"] } as const;
type Open = (read: (scope: ClientScope, lifetime: ClientLifetime) => Promise<{ status: "available"; destination: ClientDestination }>) => Promise<void>;
export function StatementChargeRefundLinks({ context, http, chargeId, busy, open, readHistory }: { context: ClientPageSupplementContext; http: OrdersClientRequest;
  chargeId: string; busy: boolean; open: Open; readHistory: ReadHistory }) {
  const { view, request, routeId, generation, page, disabled, locale } = context, { session } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "", slot = `statement-charge-refunds:${generation}:${chargeId}`;
  const live = useRef({ page, disabled, busy }); live.current = { page, disabled, busy };
  const running = useRef<symbol | undefined>(undefined), [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ page: ClientPageData; owner: string; sources?: Source[] }>();
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && !live.current.busy && !now.busy && now.generation === generation
      && now.destination?.routeId === routeId && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function read() {
    if (!scope || !current() || running.current) return;
    const attempt = Symbol(); running.current = attempt; setLoading(true); setResult(undefined);
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    try {
      const { sources } = await readCustomerStatementRefunds(http, readHistory, request, page, chargeId, scope, life);
      if (running.current === attempt && current()) setResult({ page, owner, sources });
    } catch {
      if (running.current === attempt && current()) setResult({ page, owner });
    } finally { stop(); if (running.current === attempt) { running.current = undefined; setLoading(false); } }
  }
  if (!chargeId || !scope) return null;
  const en = locale === "en-US", appRoute = `${routeId.startsWith("multimodal.") ? "multimodal." : ""}${REFUND_APPLICATION_CLIENT_ROUTE}`;
  const hasApplication = view.runtime.routes.some(route => route.id === appRoute);
  const observed = result?.page === page && result.owner === owner && current() ? result : undefined;
  return <div><button type="button" disabled={disabled || busy || loading} onClick={() => void read()}>
    {loading ? en ? "Checking…" : "正在核对…" : en ? "Check refunds for the original receipts" : "核对原款项退款与申请"}
  </button>
  {observed && (observed.sources?.length ? <ul className="zc-items">{observed.sources.map((source, index) => <li key={source.id}><div>
    <strong>{en ? `Original receipt ${index + 1}` : `原款项 ${index + 1}`}</strong>
    {source.refunds.length > 0 ? <ul>{source.refunds.map(refund => <li key={refund.id}><span>
      {refund.state === "succeeded" && !refund.resultAt ? en ? "Refund result time unavailable" : "原退款结果时间待核" : labels[refund.state][en ? 1 : 0]}
      {` · ${refund.amount} ${en ? "CNY" : "元"}`}{refund.resultAt ? ` · ${refund.resultAt}` : ""}
    </span>{hasApplication && <button type="button" disabled={disabled || busy || loading} onClick={() => {
      if (current()) void open((scope, life) => readCustomerStatementRefundApplication(http, readHistory, request, page, chargeId, source.id, refund.id, scope, life));
    }}>{refund.state === "draft" ? en ? "Review draft or application" : "核对草稿或原申请" : en ? "Check original application" : "核对原申请"}</button>}</li>)}</ul>
      : <p>{source.refundable ? en ? "There is no linked refund draft or verified change reference for a new application." : "未找到原退款草稿，也缺少可用于新申请的已核变更依据。"
        : en ? "No refundable allocation or readable refund was found for this receipt." : "这笔款项未找到本费用可退的核销或可读退款记录。"}</p>}
  </div></li>)}</ul> : <p role="status">{observed.sources
    ? en ? "No confirmed receipt could be linked to this charge." : "未找到明确关联本费用的已到账款项。"
    : en ? "Original refund information is unavailable." : "暂时无法核对原退款资料。"}</p>)}
  {observed?.sources?.some(source => source.refunds.length) && <p>{en ? "These are refunds of the original receipts; one receipt can cover multiple charges."
    : "以上是原款项的退款记录；同一笔款项可能涵盖多项费用。"}</p>}
  </div>;
}

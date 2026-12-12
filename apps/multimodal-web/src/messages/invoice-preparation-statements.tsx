/** 从原开票准备回查含所选费用的账单。开票表单和提交仍由原票据客户端处理。 */
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-settlements";
import { createCustomerBusinessPorts } from "../client-business";
import { InvoiceMatchedBusiness as Business } from "./invoice-matching";
import { customerStatementOrderLines } from "./statement-orders";

const Id = z.string().uuid(), Parties = z.object({ enterpriseId: Id, customerId: Id });
const SelectedCharge = Parties.extend({ chargeId: Id, businessKind: Business.shape.kind, businessId: Id });
const StatementLocator = Parties.extend({ id: Id });
const Finance = z.object({ statements: z.array(StatementLocator.extend({ lines: z.array(z.object({ chargeId: Id, business: Business.nullable() })) })) });
type StatementLink = { params: z.infer<typeof StatementLocator>; status?: string };
const hasCharge = (page: ClientPageData, id: string) => page.items.filter(item => item.id === id).length === 1;

export async function readInvoicePreparationStatements(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime): Promise<StatementLink[]> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const selected = SelectedCharge.parse(request.params), { chargeId, enterpriseId, customerId, businessKind, businessId } = selected;
  if (!hasCharge(page, chargeId)) throw new ClientError("denied");
  const prefix = `/enterprises/${enterpriseId}/customers/${customerId}`, businessParams = { enterpriseId, customerId, businessKind, businessId };
  const exactGet = (path: string, input: Parameters<OrdersClientRequest["request"]>[1], expected: string) => {
    if (path !== expected || input.method !== "get" || input.query?.kind !== businessKind || input.query.id !== businessId) throw new ClientError("denied");
  };
  const { invoices } = createCustomerBusinessPorts({ async request(path, input, life) {
    exactGet(path, input, `${prefix}/invoices/options`); return http.request(path, input, life);
  } });
  const prepared = await invoices.submit({ params: selected, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  if (prepared.actionBasis !== page.actionBasis || !hasCharge(prepared, chargeId)) throw new ClientError("stale");

  let raw: unknown;
  const report = await createSettlementsClientPort({ async request(path, input, life) {
    exactGet(path, input, `${prefix}/finance`); raw = await http.request(path, input, life); return raw;
  } }).business({ params: businessParams, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const cards = new Map(report.items.map(item => [item.id, item]));
  if (cards.size !== report.items.length) throw new ClientError("unavailable");
  const seen = new Set<string>();
  return Finance.parse(raw).statements.flatMap(statement => {
    const { id } = statement;
    if (statement.enterpriseId !== enterpriseId || statement.customerId !== customerId || seen.has(id)
      || !statement.lines.some(line => line.chargeId === chargeId && line.business?.kind === businessKind && line.business.id === businessId)) return [];
    const card = cards.get(`statement-${id}`), destination = card?.destination;
    if (!card || destination?.routeId !== SETTLEMENT_CLIENT_ROUTES.statement || destination.params?.id !== id
      || destination.params.enterpriseId !== enterpriseId || destination.params.customerId !== customerId) return [];
    seen.add(id);
    return [{ params: { enterpriseId, customerId, id }, status: card.status }];
  });
}

export async function readInvoicePreparationStatement(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  statementId: string, scope: ClientScope, lifetime: ClientLifetime): Promise<StatementLink> {
  const chosen = (await readInvoicePreparationStatements(http, request, page, scope, lifetime)).find(link => link.params.id === statementId);
  if (!chosen) throw new ClientError("unavailable");
  const bill = { params: chosen.params, search: "" }, detail = await createSettlementsClientPort(http).statement(bill, scope, lifetime);
  lifetime.assertCurrent();
  const line = customerStatementOrderLines(bill, detail).find(row => row.id === request.params.chargeId)?.target;
  if (!line || line.businessKind !== request.params.businessKind || line.businessId !== request.params.businessId) throw new ClientError("stale");
  return chosen;
}

export function InvoicePreparationStatements({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, routeId, generation, request, page, disabled, locale } = context, { session } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "", slot = `invoice-preparation-statements:${generation}`;
  const statementRoute = `${routeId.startsWith("multimodal.") ? "multimodal." : ""}${SETTLEMENT_CLIENT_ROUTES.statement}`;
  const registered = view.runtime.routes.some(target => target.id === statementRoute);
  const selected = SelectedCharge.safeParse(request.params);
  const live = useRef({ page, disabled }); live.current = { page, disabled };
  const running = useRef<symbol | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ page: ClientPageData; owner: string; links?: StatementLink[] }>();
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && !now.busy && now.generation === generation && now.destination?.routeId === routeId
      && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function read(statementId?: string) {
    if (!scope || !registered || !current() || running.current) return;
    const attempt = Symbol(); running.current = attempt; setPending(true);
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    try {
      if (statementId) {
        const { params } = await readInvoicePreparationStatement(http, request, page, statementId, scope, life);
        if (running.current === attempt && current()) {
          view.runtime.find(statementRoute);
          // 沿外壳原导航，保留开票表单退出确认。
          window.location.hash = clientHash({ routeId: statementRoute, params });
        }
      } else {
        const links = await readInvoicePreparationStatements(http, request, page, scope, life);
        if (running.current === attempt && current()) setResult({ page, owner, links });
      }
    } catch {
      if (running.current === attempt && current()) setResult({ page, owner });
    } finally {
      stop(); if (running.current === attempt) { running.current = undefined; setPending(false); }
    }
  }
  if (!selected.success || !owner || !registered || !hasCharge(page, selected.data.chargeId)) return null;
  const en = locale === "en-US", observed = result?.page === page && result.owner === owner && current() ? result : undefined;
  return <div><button type="button" disabled={pending || disabled} onClick={() => void read()}>
    {pending ? en ? "Checking…" : "正在核对…" : en ? "Find statements containing this charge" : "查看含本费用的账单"}
  </button>
  {observed && (observed.links?.length ? <ul className="zc-items">{observed.links.map((link, index) => <li key={link.params.id}>
    <button type="button" disabled={pending || disabled} onClick={() => void read(link.params.id)}>
      {en ? `Open statement ${index + 1}` : `打开账单 ${index + 1}`}
    </button>{link.status && <span>{link.status}</span>}
  </li>)}</ul> : <p role="status">{observed.links
    ? en ? "No readable statement contains this charge." : "未查到包含本费用的可读账单。"
    : en ? "The statements are unavailable. Refresh or try again." : "暂时无法核对这些账单，请刷新或重试。"}</p>)}
  </div>;
}

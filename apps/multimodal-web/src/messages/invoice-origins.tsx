/** 按本人票据的原业务引用回查合同；只有能核对原费用行时才提供账单入口。 */
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientDestination, type ClientLifetime, type ClientPageData,
  type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { createOrdersClientPort, type OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { INVOICE_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-invoices";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-settlements";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import { createCustomerBusinessPorts } from "../client-business";
import { TRANSPORT_CLIENT_ROUTES } from "../transport";
import { InvoiceMatchedBusiness as Business, InvoiceMatchingReference } from "./invoice-matching";

const routes = INVOICE_CLIENT_ROUTES, Id = z.string().uuid(), Parties = z.object({ enterpriseId: Id, customerId: Id });
const RecordId = z.object({ id: Id, revision: z.number().int().positive(), documentId: Id.nullable() });
// 只取正式客户端已完整解码的数据中用于关联定位的字段。
const RequestRef = RecordId.extend({ state: z.string(), lines: z.array(z.object({ chargeId: Id, business: Business, serviceName: z.string() })) });
const BookRef = RecordId.extend({ attachmentTargets: z.array(z.object({ scene: z.string(), id: Id, enterpriseId: Id })).optional(),
  matching: InvoiceMatchingReference.optional() });
const StatementRefs = z.object({ statements: z.array(Parties.extend({ id: Id, lines: z.array(z.object({ chargeId: Id, business: Business.nullable() })) })) });
type Kind = z.infer<typeof Business>["kind"];
type Origin = { id: string; kind?: Kind; label?: string; charges: string[] };
type Link = { destination: ClientDestination; label?: string; status?: string };
type Links = { contract: Link; kind: Kind; statements: Link[]; statementStatus: "checked" | "not_proven" | "unavailable" };
const local = (routeId: string) => routeId.startsWith("multimodal.") ? routeId.slice("multimodal.".length) : routeId;
const isInvoiceOriginRoute = (routeId: string) => local(routeId) === routes.request || local(routeId) === routes.book;

function displayedSource(page: ClientPageData) {
  // 比较正式详情展示的来源信息，用于发现已变版本；不从展示文字截取 ID 或业务关系。
  return JSON.stringify([page.actionBasis, ...["source", "document-source"].map(id => page.items.find(item => item.id === id)?.detail)]);
}

export async function readCustomerInvoiceOrigins(http: OrdersClientRequest, routeId: string, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || !isInvoiceOriginRoute(routeId)) throw new ClientError("denied");
  const parties = Parties.parse(request.params), { enterpriseId, customerId } = parties, id = Id.parse(request.params.id);
  const book = local(routeId) === routes.book;
  const path = `/enterprises/${enterpriseId}/customers/${customerId}/invoices/${book ? "books" : "requests"}/${id}`;
  let raw: unknown;
  const { invoices } = createCustomerBusinessPorts({ async request(route, input, life) {
    if (route !== path || input.method !== "get") throw new ClientError("denied");
    raw = await http.request(route, input, life); return raw;
  } });
  const fresh = await (book ? invoices.book : invoices.request)(request, scope, lifetime);
  lifetime.assertCurrent();
  if (displayedSource(fresh) !== displayedSource(page)) throw new ClientError("stale");
  const record = RecordId.parse(raw), origins = new Map<string, Origin>();
  if (record.id !== id) throw new ClientError("denied");
  function addCharge(chargeId: string, business: z.infer<typeof Business>, label?: string) {
    const origin: Origin = origins.get(business.id) ?? { id: business.id, kind: business.kind, label, charges: [] };
    if (origin.kind !== business.kind) throw new ClientError("unavailable");
    if (!origin.charges.includes(chargeId)) origin.charges.push(chargeId);
    origins.set(origin.id, origin);
  }
  const originalBook = book ? BookRef.parse(raw) : undefined, match = originalBook?.matching;
  if (match) {
    for (const line of match.allocations) addCharge(line.chargeId, line.business);
  } else if (originalBook) {
    // 老响应只证明合同；申请的费用不代表原票实际匹配。
    for (const target of originalBook.attachmentTargets ?? []) {
      if (target.scene === "invoice_business" && target.enterpriseId === enterpriseId) origins.set(target.id, { id: target.id, charges: [] });
    }
  } else {
    const application = RequestRef.parse(raw);
    if (application.state !== "draft") for (const line of application.lines) addCharge(line.chargeId, line.business, line.serviceName);
  }
  const sources = [...origins.values()];
  const matchVersion = match ? [match.id, match.revision, match.sourceUpdatedAt] : undefined;
  return { parties, sources, proof: JSON.stringify([local(routeId), parties, record, matchVersion, sources]) };
}

export async function readCustomerInvoiceOriginLinks(http: OrdersClientRequest, routeId: string, request: ClientPageRequest, page: ClientPageData,
  basis: { proof: string; businessId: string }, scope: ClientScope, lifetime: ClientLifetime, includeStatements = true): Promise<Links> {
  const plan = await readCustomerInvoiceOrigins(http, routeId, request, page, scope, lifetime);
  const source = plan.sources.find(item => item.id === basis.businessId);
  if (plan.proof !== basis.proof || !source) throw new ClientError("stale");
  const { enterpriseId, customerId } = plan.parties, id = source.id;
  let original: { kind: Kind; number: string } | undefined;
  await createOrdersClientPort(http, { orderItems(order) {
    if (order.id !== id || source.kind && order.kind !== source.kind || order.tenantId !== scope.principal.tenantId
      || order.customerUserId !== scope.principal.subjectId || order.enterpriseId !== enterpriseId || order.customerId !== customerId)
      throw new ClientError("denied");
    original = { kind: order.kind, number: order.internalNumber }; return [];
  } }).order({ params: { id }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  if (!original) throw new ClientError("unavailable");
  const { kind, number } = original;
  const contract = { destination: { routeId: TRANSPORT_CLIENT_ROUTES.order, params: { id } }, label: number };
  if (!includeStatements || !source.charges.length) return { contract, kind, statements: [], statementStatus: "not_proven" };

  try {
    const path = `/enterprises/${enterpriseId}/customers/${customerId}/finance`;
    const charges = new Set(source.charges), statements = new Set<string>();
    let raw: unknown;
    const view = await createSettlementsClientPort({ async request(route, input, life) {
      if (route !== path || input.method !== "get" || input.query?.kind !== kind || input.query.id !== id) throw new ClientError("denied");
      raw = await http.request(route, input, life); return raw;
    } }).business({ params: { enterpriseId, customerId, businessKind: kind, businessId: id }, search: "" }, scope, lifetime);
    lifetime.assertCurrent();
    const links = new Map(view.items.map(item => [item.id, item]));
    const verified = StatementRefs.parse(raw).statements.flatMap(statement => {
      if (statement.enterpriseId !== enterpriseId || statement.customerId !== customerId || statements.has(statement.id)
        || !statement.lines.some(line => charges.has(line.chargeId) && line.business?.kind === kind && line.business.id === id)) return [];
      const item = links.get(`statement-${statement.id}`), target = item?.destination?.params;
      if (item?.destination?.routeId !== SETTLEMENT_CLIENT_ROUTES.statement || target?.id !== statement.id
        || target.enterpriseId !== enterpriseId || target.customerId !== customerId) return [];
      statements.add(statement.id);
      return [{ destination: { routeId: SETTLEMENT_CLIENT_ROUTES.statement, params: { enterpriseId, customerId, id: statement.id } }, status: item.status }];
    });
    return { contract, kind, statements: verified, statementStatus: "checked" };
  } catch (error) {
    lifetime.assertCurrent();
    if (error instanceof ClientError && error.code === "stale" || error instanceof Error && error.name === "AbortError") throw error;
    return { contract, kind, statements: [], statementStatus: "unavailable" };
  }
}

function CustomerInvoiceOrigins({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, routeId, generation, request, page, disabled, locale } = context;
  const { session } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "", slot = `customer-invoice-origins:${generation}:${routeId}`, heading = useId();
  const live = useRef({ page, disabled }); live.current = { page, disabled };
  const attempt = useRef<symbol | undefined>(undefined);
  const [plan, setPlan] = useState<{ page: ClientPageData; owner: string; value?: Awaited<ReturnType<typeof readCustomerInvoiceOrigins>> }>();
  const [pending, setPending] = useState<string>();
  const [result, setResult] = useState<{ page: ClientPageData; owner: string; source: string; links?: Links }>();
  const prefix = routeId.startsWith("multimodal.") ? "multimodal." : "";
  const registered = (target: string) => view.runtime.routes.some(route => route.id === `${prefix}${target}`);
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && now.generation === generation && now.destination?.routeId === routeId
      && now.page.status === "ready" && now.page.data === page && !now.busy && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  useEffect(() => {
    if (!scope || !current()) return;
    let active = true;
    const readSlot = `${slot}:sources`, life = view.runtime.captureLifetime(readSlot);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(readSlot); });
    void readCustomerInvoiceOrigins(http, routeId, request, page, scope, life).then(value => {
      if (active && current()) setPlan({ page, owner, value });
    }).catch(() => { if (active && current()) setPlan({ page, owner }); }).finally(stop);
    return () => { active = false; stop(); view.runtime.cancel(readSlot); };
  }, [view, http, slot, page, owner, disabled]);
  useEffect(() => () => { attempt.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  const shown = plan?.page === page && plan.owner === owner && current() ? plan : undefined;

  async function verify(source: Origin, chosen?: ClientDestination) {
    if (!scope || !shown?.value || !current() || attempt.current || (chosen && !registered(chosen.routeId))) return;
    const token = Symbol(); attempt.current = token; setPending(source.id);
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    try {
      const links = await readCustomerInvoiceOriginLinks(http, routeId, request, page, { proof: shown.value.proof, businessId: source.id }, scope, life,
        !chosen || chosen.routeId === SETTLEMENT_CLIENT_ROUTES.statement);
      if (attempt.current !== token || !current()) return;
      if (chosen) {
        const next = [links.contract, ...links.statements].map(link => link.destination).find(dest => dest.routeId === chosen.routeId
          && JSON.stringify(dest.params) === JSON.stringify(chosen.params));
        if (!next) throw new ClientError("unavailable");
        view.runtime.find(`${prefix}${next.routeId}`);
        window.location.hash = clientHash({ ...next, routeId: `${prefix}${next.routeId}` });
      } else setResult({ page, owner, source: source.id, links });
    } catch {
      if (attempt.current === token && current()) setResult({ page, owner, source: source.id });
    } finally {
      stop(); if (attempt.current === token) { attempt.current = undefined; setPending(undefined); }
    }
  }

  if (!shown || !registered(TRANSPORT_CLIENT_ROUTES.order) || shown.value && !shown.value.sources.length) return null;
  const en = locale === "en-US", selected = result?.page === page && result.owner === owner ? result : undefined;
  return <section aria-labelledby={heading}>
    <h2 id={heading}>{en ? "Original contracts and related statements" : "原合同与关联账单"}</h2>
    {!shown.value ? <p role="status">{en ? "Invoice sources are unavailable. Refresh to check again." : "暂时无法核对票据来源，请刷新后重试。"}</p>
      : <ul className="zc-items">{shown.value.sources.map((source, index) => {
        const title = `${en ? "Contract" : "合同"} ${index + 1}${source.label ? ` · ${source.label}` : ""}`;
        const checked = selected?.source === source.id ? selected : undefined, links = checked?.links;
        return <li key={source.id}><div><h3>{title}</h3>
          {checked && !links && <p role="status">{en ? "The original records are unavailable. Refresh to check again." : "暂时无法核对原记录，请刷新后重试。"}</p>}
          {links && <ul>
            <li><button type="button" disabled={disabled || !!pending} onClick={() => void verify(source, links.contract.destination)}>
              {links.kind === "service" ? en ? "View service contract" : "查看原服务合同" : en ? "View transport contract" : "查看原运输合同"} · {links.contract.label}
            </button></li>
            {registered(SETTLEMENT_CLIENT_ROUTES.statement) && links.statements.map((link, index) => <li key={link.destination.params?.id}>
              <button type="button" disabled={disabled || !!pending} onClick={() => void verify(source, link.destination)}>
                {en ? `Statement ${index + 1} containing the original charge` : `查看含原费用的账单 ${index + 1}`}
              </button>{link.status && <span> · {link.status}</span>}
            </li>)}
            {links.statementStatus === "not_proven" && <li>{en ? "This invoice does not identify the charges needed to locate a statement." : "当前原票未提供可核对的费用关联，暂不能定位账单。"}</li>}
            {links.statementStatus === "unavailable" && <li>{en ? "Related statements are unavailable." : "暂时无法核对关联账单。"}</li>}
            {links.statementStatus === "checked" && !links.statements.length && <li>{en ? "No readable statement was found for these charges." : "未查到包含这些原费用的可读账单。"}</li>}
          </ul>}
        </div><button type="button" disabled={disabled || !!pending} aria-label={`${title} · ${en ? "Check records" : "核对原记录"}`} onClick={() => void verify(source)}>
          {pending === source.id ? en ? "Checking…" : "正在核对…" : en ? "Check records" : "核对原记录"}
        </button></li>;
      })}</ul>}
  </section>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
/** 给原宿主组合；同页继续渲染正式原票附件及已有补充。 */
export function withCustomerInvoiceOriginSlot(http: OrdersClientRequest, previous: Supplement): Supplement {
  return context => {
    const existing = previous(context);
    return isInvoiceOriginRoute(context.routeId) ? <>{existing}<CustomerInvoiceOrigins context={context} http={http} /></> : existing;
  };
}

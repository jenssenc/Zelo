/** 从本人账单逐费用办理开票或回查原申请和原票。 */
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientItem, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { INVOICE_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-invoices";
import { createCustomerBusinessPorts } from "../client-business";
import { customerStatementOrderLines } from "./statement-orders";
import { InvoiceMatchedBusiness as Business, InvoiceMatchingReference } from "./invoice-matching";
import { readCurrentStatementInvoiceLine, readCustomerStatementInvoicePreparation } from "./statement-invoice-preparation";

const routes = INVOICE_CLIENT_ROUTES;
const Id = z.string().uuid();
// 仅读取正式票据客户端已解码结果用于关联定位的字段。
const InvoiceReferences = z.object({
  requests: z.array(z.object({ id: Id, lines: z.array(z.object({ chargeId: Id, business: Business })) })),
  invoices: z.array(z.object({ id: Id, matching: InvoiceMatchingReference.optional() }))
});
type Line = ReturnType<typeof customerStatementOrderLines>[number];
type Link = Pick<ClientItem, "title" | "status"> & { route: typeof routes.request | typeof routes.book; params: { enterpriseId: string; customerId: string; id: string } };

export async function readCustomerStatementInvoiceRecords(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  chargeId: string, scope: ClientScope, lifetime: ClientLifetime): Promise<Link[]> {
  const { target: { enterpriseId, customerId, businessKind, businessId } } = await readCurrentStatementInvoiceLine(http, request, page, chargeId, scope, lifetime);
  const path = `/enterprises/${enterpriseId}/customers/${customerId}/invoices`;
  let raw: unknown;
  const { invoices } = createCustomerBusinessPorts({ async request(route, input, life) {
    if (route !== path || input.method !== "get" || input.query?.kind !== businessKind || input.query.id !== businessId) throw new ClientError("denied");
    raw = await http.request(route, input, life);
    return raw;
  } });
  const report = await invoices.business({ params: { enterpriseId, customerId, businessKind, businessId }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const refs = InvoiceReferences.parse(raw);
  const requests = refs.requests.filter(record => record.lines.some(line => line.chargeId === chargeId
    && line.business.kind === businessKind && line.business.id === businessId));
  const byId = new Map(report.items.map(item => [item.id, item]));
  const link = (route: Link["route"], id: string): Link[] => {
    const item = byId.get(`${route === routes.request ? "request" : "book"}-${id}`), target = item?.destination?.params;
    if (!item || item.destination?.routeId !== route || target?.id !== id || target.enterpriseId !== enterpriseId || target.customerId !== customerId) return [];
    return [{ route, params: { id, enterpriseId, customerId }, title: item.title, status: item.status }];
  };
  if (byId.size !== report.items.length) throw new ClientError("unavailable");
  // 申请和真实票的匹配各自核原费用；无申请原票同样只由原活动匹配证明关联。
  return [...requests.flatMap(record => link(routes.request, record.id)),
    ...refs.invoices.filter(book => book.matching?.allocations.some(line => line.chargeId === chargeId
      && line.business.kind === businessKind && line.business.id === businessId)).flatMap(book => link(routes.book, book.id))];
}

export function CustomerStatementInvoiceLinks({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, routeId, generation, request, page, disabled, locale } = context;
  const session = view.getSnapshot().session, scope = session.status === "authenticated" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "", heading = useId(), slot = `statement-invoices:${generation}:${routeId}`;
  const live = useRef({ page, disabled }); live.current = { page, disabled };
  const running = useRef<symbol | undefined>(undefined);
  const [pending, setPending] = useState<{ rowId: string; prepare: boolean }>();
  const [result, setResult] = useState<{ page: ClientPageData; owner: string; rowId: string; links: Link[] }>();
  const [failure, setFailure] = useState<{ page: ClientPageData; owner: string; changed: boolean; prepare: boolean }>();
  const prefix = routeId.startsWith("multimodal.") ? "multimodal." : "";
  const registered = (route: Link["route"]) => view.runtime.routes.some(target => target.id === `${prefix}${route}`);
  const prepareRoute = `${prefix}${routes.submit}`;
  const canPrepare = view.runtime.routes.some(target => target.id === prepareRoute && target.actions?.some(action => action.id === "submit-invoice"));
  const canCheck = registered(routes.request) || registered(routes.book);
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && now.generation === generation && now.destination?.routeId === routeId
      && now.page.status === "ready" && now.page.data === page && !now.busy && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function read(row: Line, chosen?: Link, prepare = false) {
    if (!scope || !current() || running.current || (prepare && !canPrepare) || (chosen && !registered(chosen.route))) return;
    const attempt = Symbol(); running.current = attempt; setPending({ rowId: row.id, prepare }); setFailure(undefined);
    if (!chosen && !prepare) setResult(undefined);
    const lifetime = view.runtime.captureLifetime(slot);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    try {
      if (prepare) {
        const target = await readCustomerStatementInvoicePreparation(http, request, page, row.id, scope, lifetime);
        if (running.current !== attempt || !current()) return;
        view.runtime.find(prepareRoute);
        window.location.hash = clientHash({ ...target, routeId: prepareRoute });
        return;
      }
      const links = (await readCustomerStatementInvoiceRecords(http, request, page, row.id, scope, lifetime)).filter(item => registered(item.route));
      if (running.current !== attempt || !current()) return;
      if (chosen) {
        const target = links.find(item => item.route === chosen.route && item.params.id === chosen.params.id
          && item.params.enterpriseId === chosen.params.enterpriseId && item.params.customerId === chosen.params.customerId);
        if (!target) throw new ClientError("unavailable");
        const destination = `${prefix}${target.route}`;
        view.runtime.find(destination);
        // 保留公共外壳离开有未保存更改页面时的确认和目标页准入。
        window.location.hash = clientHash({ routeId: destination, params: target.params });
      }
      setResult({ page, owner, rowId: row.id, links });
    } catch (error) {
      if (running.current === attempt && current()) {
        const changed = error instanceof ClientError && error.code === "stale";
        if (!prepare || changed) setResult(undefined);
        setFailure({ page, owner, changed, prepare });
      }
    } finally {
      stop();
      if (running.current === attempt) { running.current = undefined; setPending(undefined); }
    }
  }

  const rows = customerStatementOrderLines(request, page).filter(row => row.target);
  if (!owner || !rows.length || !canPrepare && !canCheck) return null;
  const en = locale === "en-US", shown = result?.page === page && result.owner === owner && current() ? result : undefined;
  return <section aria-labelledby={heading}>
    <h2 id={heading}>{en ? "Invoice requests and original invoices" : "开票申请与原票"}</h2>
    <ul className="zc-items">{rows.map(row => {
      const title = en ? `Line ${row.position} · ${row.title}` : `第 ${row.position} 行 · ${row.title}`;
      return <li key={row.id}><div><h3>{title}</h3>
        {shown?.rowId === row.id && (shown.links.length ? <ul>{shown.links.map(item => <li key={`${item.route}:${item.params.id}`}>
          <button type="button" disabled={disabled || !!pending} onClick={() => void read(row, item)}>
            {item.route === routes.request ? item.title : en ? `Original invoice · ${item.title}` : `原票 · ${item.title}`}
          </button>{item.status && <span> · {item.status}</span>}
        </li>)}</ul> : <p role="status">{en ? "No invoice request or original invoice could be linked to this charge." : "本行暂无可核对的开票申请或原票。"}</p>)}
      </div><div>
        {canPrepare && <button type="button" disabled={disabled || !!pending} onClick={() => void read(row, undefined, true)}
          aria-label={`${title} · ${en ? "Prepare invoice request" : "按本费用申请开票"}`}>
          {pending?.rowId === row.id && pending.prepare ? en ? "Checking…" : "正在核对额度…" : en ? "Prepare invoice request" : "按本费用申请开票"}
        </button>}
        {canCheck && <button type="button" disabled={disabled || !!pending} onClick={() => void read(row)} aria-label={`${title} · ${en ? "Check invoices" : "核对票据"}`}>
          {pending?.rowId === row.id && !pending.prepare ? en ? "Checking…" : "正在核对…" : en ? "Check invoices" : "核对本行票据"}
        </button>}
      </div></li>;
    })}</ul>
    {failure?.page === page && failure.owner === owner && current() && <p className="zc-status" role="status">{failure.changed
      ? en ? "The statement has changed. Refresh before checking invoices." : "账单已变化，请刷新后再核对票据。"
      : failure.prepare ? en ? "An invoice request is unavailable for this charge." : "本费用当前不能申请开票，请核对账单和可开额度。"
        : en ? "The linked invoice records are unavailable." : "关联的开票申请或原票暂不可读。"}</p>}
  </section>;
}

/** 在现有原票页补充红蓝票回链，保留原文件和账单查询入口。 */
import { useEffect, useId, useRef, useState } from "react";
import { ClientError, clientScopeKey, type ClientPageData } from "@rental-os/platform-client-contracts";
import { clientHash } from "@rental-os/platform-client-web";
import type { ClientPageSupplementContext, ClientShellProps } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { INVOICE_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-invoices";
import { readCustomerInvoiceColourBasis, readCustomerInvoiceColourLinks, readCustomerInvoiceColourTarget } from "./invoice-colour-sources";

type Basis = Awaited<ReturnType<typeof readCustomerInvoiceColourBasis>>;
type Business = Basis["businesses"][number];
type Links = Awaited<ReturnType<typeof readCustomerInvoiceColourLinks>>;
type Link = Links["books"][number];
const local = (id: string) => id.startsWith("multimodal.") ? id.slice("multimodal.".length) : id;

function InvoiceColourLinks({ context, http }: { context: ClientPageSupplementContext; http: OrdersClientRequest }) {
  const { view, page, routeId, generation, request, disabled, locale } = context, { session } = view.getSnapshot();
  const scope = session.status === "authenticated" && session.scope.principal.audience === "client" ? session.scope : undefined;
  const owner = scope ? clientScopeKey(scope) : "", prefix = local(routeId) === routeId ? "" : "multimodal.", slot = `invoice-colour-links:${generation}`, heading = useId();
  const live = useRef({ page, disabled }); live.current = { page, disabled };
  const running = useRef<symbol | undefined>(undefined), [pending, setPending] = useState(false);
  const [report, setReport] = useState<{ page: ClientPageData; owner: string; basis?: Basis; business?: Business; links?: Links; stale?: boolean }>();
  const current = () => {
    const now = view.getSnapshot();
    return live.current.page === page && !live.current.disabled && !now.busy && now.generation === generation && now.destination?.routeId === routeId
      && now.page.status === "ready" && now.page.data === page && now.session.status === "authenticated"
      && now.session.scope.principal.audience === "client" && clientScopeKey(now.session.scope) === owner;
  };
  const observed = report?.page === page && report.owner === owner && current() ? report : undefined;
  useEffect(() => () => { running.current = undefined; view.runtime.cancel(slot); }, [view, slot]);
  async function read(business?: Business, chosen?: Link) {
    if (!scope || !current() || running.current) return;
    const attempt = Symbol(); running.current = attempt; setPending(true);
    const life = view.runtime.captureLifetime(slot), stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    const active = () => running.current === attempt && current();
    try {
      const basis = business ? observed?.basis : await readCustomerInvoiceColourBasis(http, request, page, scope, life);
      if (!basis) throw new ClientError("stale");
      const selected = business ?? (basis.businesses.length === 1 ? basis.businesses[0] : undefined);
      if (selected && chosen) {
        const destination = await readCustomerInvoiceColourTarget(http, request, page, { stamp: basis.stamp, business: selected }, chosen, scope, life);
        if (active()) {
          const routeId = `${prefix}${destination.routeId}`;
          view.runtime.find(routeId);
          window.location.hash = clientHash({ ...destination, routeId });
        }
      } else {
        const links = selected ? await readCustomerInvoiceColourLinks(http, request, page, { stamp: basis.stamp, business: selected }, scope, life) : undefined;
        if (active()) setReport({ page, owner, basis, business: selected, links });
      }
    } catch (error) { if (active()) setReport({ page, owner, stale: error instanceof ClientError && error.code === "stale" }); }
    finally { stop(); if (running.current === attempt) { running.current = undefined; setPending(false); } }
  }
  if (!scope) return null;
  const en = locale === "en-US", links = observed?.links, selected = observed?.business;
  const render = (item: Link) => <li key={item.params.id}><button type="button" disabled={disabled || pending}
    onClick={() => { if (selected) void read(selected, item); }}>
    {item.route === INVOICE_CLIENT_ROUTES.book ? item.colour === "red" ? en ? "Red invoice" : "原红票" : en ? "Original blue invoice" : "原蓝票" : en ? "Red invoice application" : "红冲申请"} · {item.title}
  </button>{item.legallyVoided ? <span>{en ? "Legally voided" : "已依法作废"}</span> : item.status && <span>{item.status}</span>}
    {item.history?.length ? <span>{en ? "Historical match; opens the current original blue invoice" : "原分配来自历史匹配；打开当前可读的原蓝票"}</span> : null}</li>;
  const registered = (item: Link) => view.runtime.routes.some(route => route.id === `${prefix}${item.route}`);
  const books = links?.books.filter(registered) ?? [], applications = links?.applications.filter(registered) ?? [];
  return <section aria-labelledby={heading}>
    <h2 id={heading}>{en ? "Original blue and red invoices" : "原蓝票与红票"}</h2>
    <button type="button" disabled={disabled || pending} onClick={() => void read()}>
      {pending ? en ? "Checking…" : "正在核对…" : en ? "Check original invoice links" : "核对原红蓝票关系"}
    </button>
    {observed && !observed.basis && <p role="status">{observed.stale ? en ? "Invoice sources changed. Refresh and check again." : "票据来源已变化，请刷新后再核对。"
      : en ? "Invoice sources are unavailable." : "暂时无法核对原票据关系。"}</p>}
    {observed?.basis?.book.legallyVoided && <p>{en ? "This invoice is legally voided." : "本张票据已依法作废。"}</p>}
    {observed?.basis && !observed.basis.businesses.length && <p role="status">{en ? "No verified matching source is available for this invoice." : "这张票据未提供可核实的原分配。"}</p>}
    {observed?.basis && observed.basis.businesses.length > 1 && <ul className="zc-items">{observed.basis.businesses.map((business, index) => <li key={`${business.kind}:${business.id}`}>
      <button type="button" disabled={disabled || pending} onClick={() => void read(business)} aria-pressed={selected?.id === business.id && selected.kind === business.kind}>
        {en ? `Check related contract ${index + 1}` : `核对第 ${index + 1} 个关联合同`}
      </button>
    </li>)}</ul>}
    {links && <>
      {books.length ? <ul className="zc-items">{books.map(render)}</ul>
        : <p role="status">{en ? "No counterpart could be verified from the current matching records." : "当前匹配记录未能核实对应原票。"}</p>}
      {links.unresolved && <p>{en ? "Some original allocations or historical matches are unavailable." : "部分原分配或历史匹配缺少可核实的来源。"}</p>}
      {applications.length > 0 && <><h3>{en ? "Related red invoice requests in progress" : "相关红冲申请进度"}</h3><ul className="zc-items">{applications.map(render)}</ul></>}
    </>}
    <p>{en ? "This invoice does not identify a refund. Check funds on the original payment record." : "票据页没有可核实的原退款关联；实际是否退回资金，请到原款项查看。"}</p>
  </section>;
}

type Supplement = NonNullable<ClientShellProps["renderPageSupplement"]>;
export function withCustomerInvoiceColourLinks(http: OrdersClientRequest, previous: Supplement): Supplement {
  return context => {
    const existing = previous(context);
    return local(context.routeId) === INVOICE_CLIENT_ROUTES.book ? <>{existing}<InvoiceColourLinks context={context} http={http} /></> : existing;
  };
}

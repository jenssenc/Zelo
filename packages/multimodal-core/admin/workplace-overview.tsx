/** 登录首页只显示当前岗位原列表的可见总数。每个业务沿原权限、分页和登记导航，不将查询失败计作零。 */
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, QueryState, useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import styles from "./list-ui.module.css";
import { MULTIMODAL_HTTP as HTTP } from "@rental-os/multimodal-core/http";
import { EnterprisePage } from "@rental-os/multimodal-core/contracts";
import type { Workplace } from "../src/enterprise-workspace/contracts";
import { OrdersPage } from "../src/orders/contracts";
import { PartyPage } from "../src/directory-contracts";
import { WaybillsPage } from "../src/waybills/contracts";
import { ChargePage, MovementPage } from "../src/settlements/contracts";
import { InvoiceRequestPage } from "../src/invoices/contracts";
import { EnterpriseGuide } from "./assistant/enterprise-guide";
import { ReportingOperationsPage } from "./reporting/operations";

const lists = {
  inquiry: ["企业询价", "orders", "orders", "orders-enterprise"],
  order: ["合同订单", "orders", "orders", "orders-enterprise"],
  customer: ["客户档案", "parties", "party-pages", "customers"],
  waybill: ["运单", "waybills", "transport-execution", "waybills-enterprise"],
  charges: ["实际费用", "settlements", "settlements/charges", "workplace-charges"],
  movements: ["收付款", "settlements", "settlements/movements", "workplace-movements"],
  requests: ["开票申请", "invoices", "invoices/requests", "invoices-enterprise"],
  members: ["在岗人员", "members", "members", "members"]
} as const;
type Kind = keyof typeof lists;
const views: Record<Workplace["role"], Kind[]> = {
  administrator: ["members","customer","inquiry","order","waybill","charges","movements","requests"],
  business: ["inquiry","order","customer"], dispatch: ["waybill","order"], operations: ["waybill"],
  finance: ["charges","movements","requests"]
};
const mismatch = () => new Error("业务归属与当前企业不一致，请重新读取");

export function workplaceCount(kind: Kind, input: unknown, enterpriseId: string, tenantId: string) {
  if (kind === "members") {
    const members = HTTP.members.response.parse(input);
    if (members.some(row => row.enterpriseId !== enterpriseId)) throw mismatch();
    return members.filter(row => row.active).length;
  }
  const page = kind === "inquiry" || kind === "order" ? OrdersPage.parse(input)
    : kind === "waybill" ? WaybillsPage.parse(input) : kind === "customer" ? PartyPage.parse(input)
    : kind === "charges" ? ChargePage.parse(input) : kind === "movements" ? MovementPage.parse(input)
    : InvoiceRequestPage.parse(input);
  if (page.rows.length !== Math.min(page.total, 1)) throw mismatch();
  for (const row of page.rows) {
    if ("value" in row) {
      if (row.kind !== kind || row.value.tenantId !== tenantId) throw mismatch();
      if (row.kind === "waybill") {
        if (row.value.operatorEnterpriseId !== enterpriseId && !(row.value.enterpriseId === enterpriseId && row.value.state !== "draft")) throw mismatch();
      } else if ((row.kind !== "order" && row.kind !== "inquiry") || row.value.enterpriseId !== enterpriseId) throw mismatch();
    } else if (row.tenantId !== tenantId || row.enterpriseId !== enterpriseId || (kind === "customer" && (!("kind" in row) || row.kind !== "customer"))) throw mismatch();
  }
  return page.total;
}

function BusinessCount({kind, workplace}: {kind: Kind; workplace: Workplace}) {
  const { enterpriseId, membershipRevision } = workplace;
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const [label, resource, path, pageId] = lists[kind];
  const page = host.pages.get(corePageKey("multimodal",pageId));
  const canRead = !!page && host.canAccess("multimodal", page.definition.permissions)
    && session.canAccess("multimodal", [{resource,action:"read"}]);
  const query = useQuery({queryKey:[...queryKey,"workplace-overview",enterpriseId,membershipRevision,kind],
    gcTime:0, refetchOnMount:"always", enabled:canRead, meta:{ liveRefresh:false }, queryFn: async ({signal}) => {
      const params = kind === "members" ? undefined : {offset:0,limit:1,
        ...(["inquiry","order","waybill","customer"].includes(kind) ? {kind} : {})};
      const raw = await request("/enterprises/" + enterpriseId + "/" + path, {signal,params});
      if (!session.data || !session.isCurrent("multimodal")) throw mismatch();
      return workplaceCount(kind, raw, enterpriseId, session.data.tenantId);
    }});
  if (!canRead) return null;
  const open = () => {
    if (!page || !session.isCurrent("multimodal") || !host.canAccess("multimodal",page.definition.permissions)) return;
    const params: Record<string,string> = {enterpriseId};
    if (kind === "order" || kind === "inquiry") params.kind = kind;
    host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId,params}));
  };
  return <div className={styles.kpiCard}>
    <span className={styles.kpiLabel}>{label}</span>
    <QueryState loading={query.isPending || query.isFetching}
      error={query.error} onRetry={() => query.refetch({throwOnError:true})}>
      {query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && <div className={styles.kpiAction}>
        <strong className={styles.kpiValue}>{query.data}</strong>
        <Button type="link" size="small" onClick={open}>查看{label}</Button>
      </div>}
    </QueryState>
  </div>;
}
export function BusinessOverview({workplace}: {workplace: Workplace}) {
  const session = useCoreSession();
  const kinds = views[workplace.role].filter(k => session.canAccess("multimodal",[{resource:lists[k][1],action:"read"}]));
  return <CorePage title="本企业业务"><EnterpriseGuide workplace={workplace}/><ListSection title="当前可见记录">
    {kinds.length ? <div className={styles.overviewGrid}>{kinds.map(kind => <BusinessCount key={kind} kind={kind} workplace={workplace} />)}</div>
      : <Alert type="info" title="当前岗位没有可展示的业务列表，请从已授权菜单办理"/>}
  </ListSection></CorePage>;
}

export function PlatformOverview() {
  const host = useCorePageHost();
  const page = host.pages.get(corePageKey("multimodal","reporting-operations"));
  if (page && host.canAccess("multimodal",page.definition.permissions)) return <ReportingOperationsPage/>;
  return <DirectoryOverview/>;
}
function DirectoryOverview() {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const query = useQuery({queryKey:[...queryKey,"platform-enterprise-count"],gcTime:0,refetchOnMount:"always",
    queryFn:async ({signal})=>{
      const page = EnterprisePage.parse(await request("/enterprise-pages",{signal,params:{offset:0,limit:1}}));
      if(!session.isCurrent("multimodal") || page.rows.some(row=>row.tenantId!==session.data?.tenantId)) throw mismatch();
      return page.total;
    }});
  return <CorePage title="平台工作台" actions={[{id:"directory",kind:"navigate",label:"查看企业资料",
    to:{coreId:"multimodal",pageId:"carrier-management"}}]}>
    <QueryState loading={query.isPending} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>
      {query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData &&
        <RecordFacts items={[{key:"total",label:"可查企业",value:query.data}]} />}
    </QueryState>
  </CorePage>;
}

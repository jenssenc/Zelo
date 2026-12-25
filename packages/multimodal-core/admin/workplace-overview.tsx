/** 登录首页只显示当前岗位原列表的可见总数。每个业务沿原权限、分页和登记导航，不将查询失败计作零。 */
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, DataTableText, QueryState, useCorePageHost, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ListSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import styles from "./list-ui.module.css";
import { columnRole, RowAction, ShortCode, shortAt } from "./list-ui";
import { replyDeadline, sourceNames, supervisionFilters, supervisionStateLabels } from "./reporting/shared";
import { useMultimodalListState } from "./transport-resources/shared";
import type { SupervisionFilters } from "../src/reporting/contracts";
import { SupervisionInbox } from "../src/enterprise-workspace/contracts";
import { MULTIMODAL_HTTP as HTTP } from "@rental-os/multimodal-core/http";
import { EnterprisePage } from "@rental-os/multimodal-core/contracts";
import type { Workplace } from "../src/enterprise-workspace/contracts";
import { staffReadAreas } from "../src/employee-applications/contracts";
import { OrdersPage } from "../src/orders/contracts";
import { PartyPage } from "../src/directory-contracts";
import { WaybillsPage } from "../src/waybills/contracts";
import { SupplierCommissionPage } from "../src/transport-plans/projections";
import { HandoversPage } from "../src/handovers/contracts";
import { ChargeDefinitionPage } from "../src/billing/contracts";
import { ReportPage } from "../src/reporting/contracts";
import { ChargePage, MovementPage } from "../src/settlements/contracts";
import { InvoiceRequestPage } from "../src/invoices/contracts";
import { EnterpriseGuide } from "./assistant/enterprise-guide";
import { ReportingOperationsPage } from "./reporting/operations";

const lists = {
  inquiry: ["企业询价", "orders", "orders", "orders-enterprise"],
  quote: ["销售报价", "orders", "orders", "orders-enterprise"],
  order: ["合同订单", "orders", "orders", "orders-enterprise"],
  customer: ["客户档案", "parties", "party-pages", "customers"],
  waybill: ["运单", "waybills", "transport-execution", "waybills-enterprise"],
  commission: ["本企业受托任务", "plans", "received-commissions", "transport-plans-enterprise"],
  handover: ["运输交接", "handovers", "handovers", "handovers-enterprise"],
  billing: ["收费项与科目", "billing", "billing/charges", "billing-charges"],
  reports: ["周期报告", "reporting", "reporting/reports", "reporting-records"],
  charges: ["实际费用", "settlements", "settlements/charges", "workplace-charges"],
  movements: ["收付款", "settlements", "settlements/movements", "workplace-movements"],
  requests: ["开票申请", "invoices", "invoices/requests", "invoices-enterprise"],
  members: ["在岗人员", "members", "members", "members"]
} as const;
type Kind = keyof typeof lists;
const overviewKinds = Object.keys(lists) as Kind[];
const mismatch = () => new Error("业务归属与当前企业不一致，请重新读取");

export function workplaceCount(kind: Kind, input: unknown, enterpriseId: string, tenantId: string) {
  if (kind === "members") {
    const members = HTTP.members.response.parse(input);
    if (members.some(row => row.enterpriseId !== enterpriseId)) throw mismatch();
    return members.filter(row => row.active).length;
  }
  if (kind === "commission") {
    // 受托投影的 enterpriseId 属于委托方，不能用它判断本企业归属。
    const page = SupplierCommissionPage.parse(input);
    if (page.rows.length !== Math.min(page.total, 1) || page.rows.some(row =>
      row.tenantId !== tenantId || row.supplierEnterpriseId !== enterpriseId || !row.issuedAt)) throw mismatch();
    return page.total;
  }
  const page = kind === "inquiry" || kind === "quote" || kind === "order" ? OrdersPage.parse(input)
    : kind === "handover" ? HandoversPage.parse(input) : kind === "billing" ? ChargeDefinitionPage.parse(input)
    : kind === "reports" ? ReportPage.parse(input)
    : kind === "waybill" ? WaybillsPage.parse(input) : kind === "customer" ? PartyPage.parse(input)
    : kind === "charges" ? ChargePage.parse(input) : kind === "movements" ? MovementPage.parse(input)
    : InvoiceRequestPage.parse(input);
  if (page.rows.length !== Math.min(page.total, 1)) throw mismatch();
  for (const row of page.rows) {
    if ("value" in row) {
      if (row.kind !== kind || row.value.tenantId !== tenantId) throw mismatch();
      if (row.kind === "waybill") {
        if (row.value.operatorEnterpriseId !== enterpriseId && !(row.value.enterpriseId === enterpriseId && row.value.state !== "draft")) throw mismatch();
      } else if (row.kind === "handover") {
        const v = row.value;
        if (v.operatorEnterpriseId !== enterpriseId && (v.state === "draft"
          || (v.enterpriseId !== enterpriseId && v.receiverEnterpriseId !== enterpriseId))) throw mismatch();
      } else if ((row.kind !== "order" && row.kind !== "inquiry" && row.kind !== "quote") || row.value.enterpriseId !== enterpriseId) throw mismatch();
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
        ...(["inquiry","quote","order","waybill","customer","commission","handover"].includes(kind) ? {kind} : {})};
      const raw = await request("/enterprises/" + enterpriseId + "/" + path, {signal,params});
      if (!session.data || !session.isCurrent("multimodal")) throw mismatch();
      return workplaceCount(kind, raw, enterpriseId, session.data.tenantId);
    }});
  if (!canRead) return null;
  const open = () => {
    if (!page || !session.isCurrent("multimodal") || !host.canAccess("multimodal",page.definition.permissions)) return;
    const params: Record<string,string> = {enterpriseId};
    if (kind === "order" || kind === "inquiry" || kind === "quote" || kind === "reports") params.kind = kind;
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
  const session = useCoreSession(),host=useCorePageHost();
  const available=(pageId:string)=>{
    const page=host.pages.get(corePageKey("multimodal",pageId));
    return page && host.canAccess("multimodal",page.definition.permissions);
  };
  const areas=staffReadAreas[workplace.role];
  const kinds = overviewKinds.filter(k => areas.includes(lists[k][1]) && available(lists[k][3])
    && session.canAccess("multimodal",[{resource:lists[k][1],action:"read"}]));
  const actions:CoreAdminPageAction<unknown>[]=[];
  const {enterpriseId,role,state}=workplace;
  function enter(pageId:string,label:string,params:Record<string,string>={enterpriseId}) {
    if(available(pageId))actions.push({id:pageId,kind:"navigate",label,to:{coreId:"multimodal",pageId,params}});
  }
  if(role==="administrator")enter("staff-requests","员工开户申请");
  if(areas.includes("qualifications"))enter("enterprise-qualifications","经营资质");
  if(areas.includes("accounts"))enter("accounts","本企业银行账户",{enterpriseId,subjectId:"enterprise"});
  if(areas.includes("reporting"))enter("reporting-workspace","统计工作台");
  if(areas.includes("resource-safety"))enter("resource-safety-list","安全维护",{owner:enterpriseId,kind:"plan"});
  if(areas.includes("exceptions"))enter("exceptions-enterprise","签收与异常");
  if(areas.includes("transport"))enter("transport-enterprise","线路与运力",{enterpriseId,kind:"service_route"});
  if(areas.includes("support"))enter("support","客服工单",{});
  if(areas.includes("messages"))enter("messages","本人消息",{});
  if(state==="active" && (role==="administrator" || role==="business"))enter("customer-create","新增客户或核对官网申请");
  return <CorePage title="本企业业务" actions={actions}><EnterpriseGuide workplace={workplace}/><ListSection title="当前可见记录">
    {kinds.length ? <div className={styles.overviewGrid}>{kinds.map(kind => <BusinessCount key={kind} kind={kind} workplace={workplace} />)}</div>
      : <Alert type="info" title={actions.length ? "请从上方入口进入已授权业务" : "当前岗位暂无可读业务，请联系企业管理员核对岗位与权限"}/>}
  </ListSection></CorePage>;
}

export function PlatformOverview() {
  const host = useCorePageHost(), session = useCoreSession();
  const page = host.pages.get(corePageKey("multimodal","reporting-operations"));
  if (page && host.canAccess("multimodal",page.definition.permissions)) return <ReportingOperationsPage/>;
  if (session.canAccess("multimodal",[{resource:"supervision",action:"read"}])) {
    if (!session.canAccess("multimodal",[{resource:"reporting",action:"read"}]))
      return <CorePage title="监管工作台"><Alert type="info" title="当前账号没有统计读取权限，请核对监管岗位授权"/></CorePage>;
    return <GovernmentOverview/>;
  }
  return <DirectoryOverview/>;
}
type CaseRow = SupervisionInbox["rows"][number];
function GovernmentOverview() {
  const host=useCorePageHost(),session=useCoreSession(),{request,queryKey}=useCoreRequest();
  const [filters, filter] = useMultimodalListState<SupervisionFilters & { offset: number }>(queryKey, "supervision-inbox", { timing: "all", offset: 0 });
  const { state, offset } = filters;
  const limit=20, detail=host.pages.get(corePageKey("multimodal","reporting-governance"));
  const query=useQuery({queryKey:[...queryKey,"supervision-inbox","progress",filters],gcTime:0,retry:false,
    refetchOnMount:"always",meta:{liveRefresh:false},queryFn:async({signal})=>{
      const result=SupervisionInbox.parse(await request("/enterprise-workspaces/supervision",{
        params:{ ...filters, limit, include: "progress", includeMetric: "true" },signal}));
      if(!session.isCurrent("multimodal") || result.tenantId!==session.data?.tenantId || result.userId!==session.data.subjectId
        || result.total!==(state?result.counts[state]:Object.values(result.counts).reduce((n,v)=>n+v,0))
        || result.rows.some(row => !row.progress || state && row.state !== state
          || filters.sourceKind && row.progress.sourceKind !== filters.sourceKind
          || filters.metricId && row.metric?.metricId !== filters.metricId
          || filters.from && Date.parse(row.progress.issuedAt) < Date.parse(filters.from)
          || filters.until && Date.parse(row.progress.issuedAt) >= Date.parse(filters.until))
        || result.rows.length!==Math.max(0,Math.min(limit,result.total-offset)))throw mismatch();
      return result;
    }});
  const data=query.isSuccess && query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData ? query.data : undefined;
  return <CorePage title="监管工作台" summary="按当前获权的企业和业务范围统计。打开事项可核对原要求、企业说明和监管意见。"
    actions={[{id:"reports",kind:"navigate",label:"统计与监管",to:{coreId:"multimodal",pageId:"reporting"}}]}>
    <ListSection title="监管说明事项" controls={supervisionFilters(filters, next => filter({ ...next, offset: 0 }), data?.counts)}>
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>
        {data && <Table<CaseRow> caption="可查监管事项" rowKey={r=>r.enterpriseId+":"+r.id} dataSource={data.rows}
          pagination={{current:offset/limit+1,pageSize:limit,total:data.total,showSizeChanger:false,onChange:p=>filter({ ...filters, offset:(p-1)*limit })}}
          columns={[
            {title:"责任企业",...columnRole.primary(186),render:(_,r)=><DataTableText primary={r.legalName}
              secondary={r.progress && sourceNames[r.progress.sourceKind]} />},
            {title:"说明要求",...columnRole.text(260),render:(_,r)=><DataTableText primary={r.question} secondary={<ShortCode value={r.id} />} />},
            {title:"核查指标",...columnRole.text(152),render:(_,r)=>r.metric?.label ?? "原事项未关联"},
            {title:"当前状态",...columnRole.compact(118),render:(_,r)=><DataTableText primary={supervisionStateLabels[r.state]}
              secondary={r.progress && "第 " + r.progress.round + " 轮"} />},
            {title:"首次签发",...columnRole.dateTime(148),render:(_,r)=>shortAt(r.progress?.issuedAt)},
            {title:"回复期限",...columnRole.dateTime(168),render:(_,r)=>replyDeadline(r.schedule)},
            {title:"最近答复",...columnRole.dateTime(148),render:(_,r)=>shortAt(r.progress?.lastReplyAt, "尚未答复")},
            {title:"最近办理",...columnRole.compact(164),render:(_,r)=>shortAt(r.updatedAt)},
            {title:"操作",...columnRole.actions(88),render:(_,r)=>detail && host.canAccess("multimodal",detail.definition.permissions)?
              <RowAction onClick={()=>{
                if(!session.isCurrent("multimodal") || !host.canAccess("multimodal",detail.definition.permissions))return;
                host.navigate(resolveCorePageLocation(host.pages,{coreId:"multimodal",pageId:"reporting-governance",
                  params:{enterpriseId:r.enterpriseId,recordId:r.id,kind:"supervision-cases"}}));
              }}>查看事项</RowAction>:"无详情权限"}
          ]}/>}
      </QueryState>
    </ListSection>
  </CorePage>;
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

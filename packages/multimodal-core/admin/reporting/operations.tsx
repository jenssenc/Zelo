/** 一个运营查询工作台消费原分页和字段投影；独立运营权限不借政府统计入口。 */
import { useEffect, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, DataTableText, Form, Input, Select, useCoreForm, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { OperationsDataset, OperationsQuery, OperationsStatisticsQuery, OperationsStatisticsResult, type OperationsRow, type OperationsStatisticRow } from "../../src/reporting/operations/contracts";
import { fieldValue, labels, OperationsRecordFields, recordFacts, recordFilter, recordTitle, stateLabel, useRecords, type ResultRow } from "./operations-records";
import { MetricId, ReportMode } from "../../src/reporting/contracts";
import { at, permit, useReportingNavigation, ReportQueryFields } from "./shared";
import { OperationsEnterpriseProfile } from "../../src/enterprise-workspace/contracts";
import { OperationsRoster } from "../../src/employee-applications/contracts";
function amountText(row: OperationsRow) {
  const amount = row.fields.find(field => field.code === "amount")?.value;
  return amount == null ? "—" : [amount, row.fields.find(field => field.code === "currency")?.value].filter(Boolean).join(" ");
}
const metricLabels: Record<string, string> = { orders_created: "新增订单", orders_completed: "完成订单", orders_in_transit: "在途订单", orders_waiting: "待运订单", duration_trend: "运输时长趋势",
  region_ranking: "区域排行", order_map: "订单区域", orders_trend: "订单趋势", latest_orders: "最新订单", first_received_weight: "首接货量", freight_publications: "货源发布",
  route_adoptions: "线路采用", online_deals: "线上成交", regional_weight: "区域货量", revenue: "已确认收入", receivables: "待收余额", gross_margin: "业务毛利率",
  net_profit: "完整期间净利润", revenue_share: "收入占比", year_over_year: "收入同比", taxes: "实际税费", revenue_trend: "收入趋势", regional_revenue: "区域收入" };
type Values = { mode: "records" | "statistics"; dataset: OperationsDataset; enterpriseId?: string; recordId?: string; metric: OperationsStatisticsQuery["metric"];
  section: OperationsStatisticsQuery["section"]; from: string; until: string; cutoff: string; timeZone: string; customerId?: string; routeId?: string; transportMode?: string;
  region?: string; comparisonFrom?: string; comparisonUntil?: string; filter?: Record<string, string | null> };
export function OperationsEnterpriseSelect({ value, onChange, disabled = false, required = false }: {
  value?: string; onChange?: (v?: string) => void; disabled?: boolean; required?: boolean;
}) {
  const [search,setSearch]=useState(""), [filter,setFilter]=useState({text:"",offset:0});
  useEffect(()=>{
    const timer=setTimeout(()=>setFilter(current=>current.text===search.trim()?current:{text:search.trim(),offset:0}),250);
    return ()=>clearTimeout(timer);
  },[search]);
  const {query}=useRecords(disabled ? undefined : OperationsQuery.parse({dataset:"enterprises",enterpriseId:null,offset:filter.offset,limit:20,
    ...(filter.text?{enterpriseSearch:filter.text}:{})}), "enterprise-directory");
  const page=query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && !query.isFetching && search.trim()===filter.text?query.data:undefined;
  const selection = value && !page?.rows.some(row => row.id === value) ? OperationsQuery.safeParse({
    dataset: "enterprises", enterpriseId: value, recordId: value, limit: 1 }) : undefined;
  const current = useRecords(selection?.data, "enterprise-selection").query.data?.rows[0];
  const options=(page?.rows??[]).map(row=>({value:row.id,label:[row.enterpriseName??recordTitle(row),row.id.slice(-8)].join(" · ")}));
  return <>
    <Select disabled={disabled} allowClear={!required} showSearch filterOption={false} placeholder={required ? "选择来源企业" : "当前获权的全部企业"} value={value}
      loading={query.isFetching} options={options} onSearch={text=>setSearch(text.slice(0,160))}
      labelRender={item=>item.label??(current ? recordTitle(current) : "正在核对原企业")}
      onChange={(next?:string)=>{
        const row=page?.rows.find(r=>r.id===next);
        if(next && !row)return;
        setSearch(""); onChange?.(next);
      }}/>
    {page && page.total>20 && <>
      <Button disabled={!filter.offset} onClick={()=>setFilter({...filter,offset:filter.offset-20})}>上一页</Button>
      <Button disabled={page.nextOffset===null} onClick={()=>setFilter({...filter,offset:page.nextOffset??0})}>下一页</Button>
    </>}
    {query.isError && <Alert type="warning" title="企业目录读取失败" action={<Button onClick={()=>query.refetch()}>重试</Button>}/>}
  </>;
}
function OperationsMembers({row}:{row:ResultRow}) {
  const [filter,setFilter]=useState<{active:"active"|"inactive";offset:number;limit:number}>({active:"active",offset:0,limit:20});
  const {request,queryKey}=useCoreRequest(),session=useCoreSession();
  const allowed=()=>session.isCurrent("multimodal") && ["platform-operations:read","enterprise:read","members:read"]
    .every(code=>session.canAccess("multimodal",permit(code)));
  const key=[...queryKey,"operations-staff",row.enterpriseId,row.revision,filter];
  const query=useQuery({queryKey:key,enabled:allowed(),gcTime:0,retry:false,refetchOnMount:"always",
    refetchOnWindowFocus:"always",refetchOnReconnect:"always",meta:{liveRefresh:false},queryFn:async({signal})=>{
      const result=OperationsRoster.parse(await request("/enterprise-workspaces/profiles/"+row.enterpriseId+"/members",
        {signal,params:{...filter,enterpriseRevision:row.revision}}));
      if(!allowed() || result.tenantId!==session.data?.tenantId || result.enterpriseId!==row.enterpriseId
        || result.enterpriseRevision!==row.revision || result.active!==filter.active || result.offset!==filter.offset || result.limit!==filter.limit
        || result.rows.length!==Math.min(filter.limit,Math.max(result.total-filter.offset,0)))throw new Error("企业或成员范围已变化");
      return result;
    }});
  if(!allowed())return null;
  const names={administrator:"企业管理员",business:"业务",dispatch:"调度",operations:"运输作业",finance:"财务"};
  const account={active:"账号启用",disabled:"账号已停用",reset_required:"待改密",unavailable:"未取得账号状态"};
  const active=filter.active==="active";
  return <MultimodalList<ReturnType<typeof OperationsRoster.parse>["rows"][number]>
    query={{...query,isPlaceholderData:query.isPlaceholderData || !query.isFetchedAfterMount || query.isFetching, data:query.isError?undefined:query.data}}
    queryKey={key} rowKey="key" caption={active?"企业在岗成员":"企业已撤销岗位"}
    controls={<Select aria-label="成员在岗状态" value={filter.active}
      options={[{label:"在岗成员",value:"active"},{label:"已撤销关系",value:"inactive"}]}
      onChange={(value:"active"|"inactive")=>setFilter({...filter,active:value,offset:0})}/>}
    pagination={{offset:filter.offset,limit:filter.limit,onChange:(offset,limit)=>setFilter({...filter,offset,limit:Math.min(100,limit)})}}
    columns={[
      {title:active?"在岗人员":"原岗位",key:"person",...columnRole.primary(180),render:(_,v)=>
        <DataTableText primary={active?v.name??"未取得姓名":names[v.role]} secondary={active?names[v.role]:"关系已撤销"}/>},
      {title:active?"公共账号":"关系版本",key:"status",...columnRole.text(145),render:(_,v)=>active?account[v.account]:"第 "+v.memberRevision+" 版"},
      {title:"关系更新时间",key:"time",...columnRole.text(170),render:(_,v)=>v.updatedAt?at(v.updatedAt):"原记录未提供"}
    ]}/>;
}
function Profile({row}:{row:ResultRow}) {
  const [expanded,setExpanded]=useState(false);
  const {request,queryKey}=useCoreRequest(), session=useCoreSession();
  const allowed=session.canAccess("multimodal",permit("platform-operations:read")) && session.canAccess("multimodal",permit("enterprise:read"));
  const query=useQuery({queryKey:[...queryKey,"operations-enterprise-profile",row.id,row.revision],enabled:allowed,
    gcTime:0,refetchOnMount:"always",meta:{liveRefresh:false},queryFn:async ({signal})=>{
      const value=OperationsEnterpriseProfile.parse(await request("/enterprise-workspaces/profiles/"+row.id,{signal}));
      if(value.id!==row.enterpriseId || value.id!==row.id || row.revision!==value.revision
        || value.tenantId!==session.data?.tenantId || !session.isCurrent("multimodal"))
        throw new Error("企业资料已变化，请重新查询列表");
      return value;
    }});
  if(!allowed)return null;
  if(query.isError)return <Alert type="warning" title="资料已更新或不可读，请重新查询企业目录"/>;
  if(!query.isSuccess || !query.isFetchedAfterMount || query.isFetching || query.isPlaceholderData)
    return <Alert type="info" title="正在核对企业资料"/>;
  const value=query.data;
  return <><RecordFacts items={[
    {key:"code",label:"统一社会信用代码",value:value.creditCode},
    {key:"name",label:"企业联系人",value:value.contactName},
    {key:"phone",label:"联系电话",value:value.contactPhone},
    {key:"date",label:"登记时间",value:at(value.createdAt)}
  ]}/>
  {session.canAccess("multimodal",permit("members:read")) && <>
    <Button onClick={()=>setExpanded(!expanded)}>{expanded?"收起成员关系":"查看企业成员关系"}</Button>
    {expanded && <OperationsMembers key={row.id+":"+row.revision} row={row}/>}
  </>}</>;
}
function OperationsRecordDetail({ selected, reload }: { selected: ResultRow; reload: () => void }) {
  const { can, navigate } = useReportingNavigation();
  const { enterpriseId, dataset, id } = selected;
  const { query } = useRecords(OperationsQuery.parse({ enterpriseId, dataset, recordId: id, limit: 1 }), "detail");
  if (query.isError) return <Alert type="warning" title="无法核实当前记录，已收起明细" action={<Button onClick={reload}>刷新列表</Button>} />;
  if (!query.data) return <Alert type="info" title="正在核对原业务记录" />;
  const current = query.data.rows[0];
  if (!current || query.data.total !== 1 || query.data.rows.length !== 1 || current.revision !== selected.revision
    || current.sourceVersion !== selected.sourceVersion) return <Alert type="warning" title="原记录或可见范围已变化" action={<Button onClick={reload}>刷新列表</Button>} />;
  return <FormSection title={recordTitle(current) + "明细"}>
    <RecordFacts items={[{ key: "id", label: "记录编号", value: current.id },
      { key: "state", label: "状态", value: stateLabel(dataset, current.state) },
      { key: "revision", label: "原修订", value: current.revision ?? "未提供" }, ...recordFacts(current)]} />
    {dataset === "enterprises" && <Profile key={current.id} row={current} />}
    {can("support:read") && <Button onClick={() => navigate("reporting-operations-cases", { enterpriseId })}>查看治理材料</Button>}
    {can("support:read") && can("support:manage") && can("support:assign") && <Button onClick={() =>
      navigate("reporting-operations-case-source", { enterpriseId, dataset, sourceId: id })}>以此记录提问题</Button>}
  </FormSection>;
}

export function ReportingOperationsPage() {
  const {queryKey}=useCoreRequest();
  return <OperationsWorkspace key={JSON.stringify(queryKey)} />;
}
function OperationsWorkspace() {
  const { params } = useReportingNavigation(), { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const session = useCoreSession();
  const dataset=OperationsDataset.safeParse(params.dataset).data??"enterprises";
  const chosenDataset = Form.useWatch("dataset", form) ?? dataset;
  const [target, setTarget] = useState<OperationsQuery|undefined>(()=>params.mode==="statistics"?undefined:
    OperationsQuery.parse({dataset,enterpriseId:params.enterpriseId??null})), [selected, setSelected] = useState<ResultRow>();
  const [statisticsTarget, setStatisticsTarget] = useState<OperationsStatisticsQuery>(), [selectedStatistic, setSelectedStatistic] = useState<OperationsStatisticRow>();
  const mode = Form.useWatch("mode", form) ?? (params.mode === "statistics" ? "statistics" : "records");
  const editor = useCoreForm({ form, permissions: permit("platform-operations:read"), onSave: async value => {
    if (value.mode === "statistics") {
      const filter = { customerId: value.customerId || undefined, routeId: value.routeId || undefined, mode: value.transportMode || undefined, region: value.region || undefined };
      const next = OperationsStatisticsQuery.parse({ kind: "statistics", enterpriseId: value.enterpriseId || null, metric: value.metric, section: value.section,
        report: { from: value.from, until: value.until, timeZone: value.timeZone, cutoff: value.cutoff, filter,
          comparison: value.comparisonFrom || value.comparisonUntil ? { from: value.comparisonFrom, until: value.comparisonUntil, timeZone: value.timeZone } : null } });
      setSelectedStatistic(undefined); setStatisticsTarget(next); setTarget(undefined);
    } else {
      const filter = recordFilter(value.dataset, value.filter);
      if (filter?.from && filter.until && Date.parse(filter.from) >= Date.parse(filter.until)) throw new Error("结束时间须晚于起始时间");
      const next = OperationsQuery.parse({ dataset: value.dataset, enterpriseId: value.enterpriseId || null,
        recordId: value.recordId?.trim() || null, filter, offset: 0, limit: 20 });
      setSelected(undefined); setTarget(next); setStatisticsTarget(undefined);
    }
  } });
  const {key,query}=useRecords(target);
  const selectedCurrent = !query.error && !query.isFetching ? query.data?.rows.find(row => row.id === selected?.id && row.enterpriseId === selected.enterpriseId) : undefined;
  const canRead = () => session.isCurrent("multimodal") && session.canAccess("multimodal", permit("platform-operations:read"));
  const statisticKey = [...queryKey, "operations-period-statistics", statisticsTarget];
  const statistics = useQuery({ queryKey: statisticKey, meta: { liveRefresh: false }, gcTime: 0, retry: false, refetchOnMount: "always",
    refetchOnWindowFocus: "always", refetchOnReconnect: "always", enabled: Boolean(statisticsTarget) && canRead(), queryFn: async ({ signal }) => {
      const result = OperationsStatisticsResult.parse(await request("/reporting/operations/statistics", { method: "post", data: statisticsTarget, signal, retryAuthentication: false }));
      if (!canRead() || result.scope.tenantId !== session.data?.tenantId || JSON.stringify(result.query) !== JSON.stringify(statisticsTarget)
        || result.metric.id !== statisticsTarget?.metric) throw new Error("运营统计范围已变化，请重新查询");
      return result;
    } });
  const statisticCurrent = canRead() && statistics.isSuccess && statistics.isFetchedAfterMount && !statistics.isFetching && !statistics.isPlaceholderData ? statistics.data : undefined;
  const selectedStatisticCurrent = statisticCurrent?.rows.find(row => row.key === selectedStatistic?.key);
  return <Form form={form} layout="vertical" initialValues={{ mode: params.mode === "statistics" ? "statistics" : "records",
    dataset, enterpriseId: params.enterpriseId,
    metric: MetricId.safeParse(params.metric).success ? params.metric : "revenue", section: "sources", timeZone: "Asia/Shanghai" }} {...editor.formProps} onValuesChange={(changed, values) => {
      editor.formProps.onValuesChange?.(changed, values);
      if (changed.dataset || changed.mode) form.setFieldValue("filter", {});
      setTarget(undefined); setSelected(undefined); setSelectedStatistic(undefined); setStatisticsTarget(undefined);
    }}>
    <CorePage title="运营业务查询" actions={[
      { id: "query", kind: "save", presentation: { control: "button" }, pending: editor.busy, label: mode === "statistics" ? "查询期间指标" : "查询业务", emphasis: "primary", form, onSave: editor.submit, permissions: permit("platform-operations:read") }
    ]}>
      {Boolean(editor.error) && <Alert type="error" title="查询条件未通过" description={"请检查编号格式、时间范围和业务时区。"} />}
      <FormSection title="查询范围"><Form.Item name="mode" label="查询方式"><Select options={[{ value: "records", label: "业务记录" }, { value: "statistics", label: "期间指标与明细" }]} /></Form.Item>
        <Form.Item name="enterpriseId" label="归属企业（可按名称搜索）"><OperationsEnterpriseSelect /></Form.Item>
        {mode === "records" && <><Form.Item name="dataset" label="数据集" rules={[{ required: true }]}><Select options={OperationsDataset.options.map(value => ({ value, label: labels[value] }))} /></Form.Item>
          <Form.Item name="recordId" label="业务记录编号"><Input allowClear maxLength={36} /></Form.Item>
          <OperationsRecordFields key={chosenDataset} dataset={chosenDataset} /></>}
      </FormSection>
      {mode === "statistics" && <FormSection title="统计口径">
        <Form.Item name="metric" label="指标" rules={[{ required: true }]}><Select options={MetricId.options.map(value => ({ value, label: metricLabels[value] }))} /></Form.Item>
        <Form.Item name="section" label="明细方式"><Select options={[{ value: "sources", label: "组成记录" }, { value: "groups", label: "分组汇总" }]} /></Form.Item>
        <ReportQueryFields />
        <Form.Item name="transportMode" label="运输方式"><Select allowClear options={ReportMode.options.map(value => ({ value, label: { road: "公路", rail: "铁路", water: "水运", air: "航空", transfer: "中转" }[value] }))} /></Form.Item>
      </FormSection>}
      {mode === "records" && target && <MultimodalList<ResultRow> query={query} queryKey={key} rowKey={row => `${row.enterpriseId}:${row.dataset}:${row.id}`} caption={labels[target.dataset]} pagination={{ offset: target.offset, limit: target.limit,
        onChange: (offset, limit) => { setSelected(undefined); setTarget({ ...target, offset, limit: Math.min(50, limit) }); } }} columns={[
        { title: labels[target.dataset], key: "record", ...columnRole.primary(184), render: (_, row) => <DataTableText primary={recordTitle(row)} secondary={<ShortCode value={row.id} />} /> },
        ...(["projects", "contracts", "waybills", "payment_orders"].includes(target.dataset) ? [
          { ...columnRole.text(122), title: target.dataset === "waybills" ? "运输方式" : "交易模式", key: "mode",
            render: (_: unknown, row: ResultRow) => fieldValue(row, target.dataset === "waybills" ? "mode" : "transaction_mode") ?? "未提供" }] : []),
        ...(target.dataset === "cargo" ? [{ title: "货位数量", key: "quantity", ...columnRole.text(136), render: (_: unknown, row: ResultRow) =>
          <TabularText>{[fieldValue(row, "quantity"), fieldValue(row, "quantity_unit")].filter(Boolean).join(" ") || "未提供"}</TabularText> }] : []),
        ...(target.dataset==="enterprises"?[]:[{ title: "归属企业", key:"enterprise", ...columnRole.text(168), render: (_:unknown,row:ResultRow) =>
          <DataTableText primary={row.enterpriseName??"名称未提供"} secondary={<ShortCode value={row.enterpriseId}/>}/> }]),
        { title: "状态", dataIndex: "state", ...columnRole.status(90), render: value => <StatusPill tone="neutral">{stateLabel(target.dataset, value)}</StatusPill> },
        ...(query.data?.rows.some(row => row.fields.some(field => field.code === "amount")) ? [
          { title: target.dataset === "contracts" ? "原成交含税金额" : "金额 / 币种", key: "amount", ...columnRole.money(136), render: (_: unknown, row: OperationsRow) => <TabularText>{amountText(row)}</TabularText> }
        ] : []),
        { title: "版本", dataIndex: "revision", ...columnRole.compact(64), render: value => <TabularText>{value == null ? "—" : "v" + value}</TabularText> },
        { title: "更新时间", dataIndex: "sourceUpdatedAt", ...columnRole.dateTime(144), render: value => <TabularText>{value ? shortAt(value) : "来源未提供"}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => setSelected(row)}>查看明细</RowAction></RowActions> }
      ]} />}
      {mode === "records" && target && query.data && !query.error && !query.isFetching && <RecordFacts items={[{ key: "scope", label: "当前范围", value: `运营独立授权 · ${query.data.scope.enterpriseCount} 家企业` },
        { key: "observed", label: "读取时间", value: at(query.data.scope.observedAt) }, { key: "source", label: "来源时间", value: query.data.sourceUpdatedAt ? at(query.data.sourceUpdatedAt) : "来源未提供" },
        { key: "meaning", label: "口径", value: query.data.meaning, wide: true }]} />}
      {mode === "records" && target && !query.error && !query.isFetching && query.data?.missing.length ? <Alert type="warning" title="来源缺项" description={query.data.missing.join("；")} /> : null}
      {mode === "records" && target && selectedCurrent && <OperationsRecordDetail selected={selectedCurrent}
        key={selectedCurrent.enterpriseId + selectedCurrent.dataset + selectedCurrent.id} reload={() => { setSelected(undefined); void query.refetch(); }} />}
      {mode === "statistics" && statisticsTarget && <>
        {statisticCurrent && <RecordFacts items={[{ key: "metric", label: statisticCurrent.metric.label, value: statisticCurrent.metric.value === null ? "未核实完整" : `${statisticCurrent.metric.value} ${statisticCurrent.metric.unit}` },
          { key: "basis", label: "统计口径", value: statisticCurrent.metric.timeBasis, wide: true }, { key: "scope", label: "独立运营范围", value: `${statisticCurrent.scope.enterpriseCount} 家企业` },
          { key: "period", label: "期间", value: `${at(statisticsTarget.report.from)} 至 ${at(statisticsTarget.report.until)}（不含）` }, { key: "zone", label: "业务时区", value: statisticsTarget.report.timeZone },
          { key: "cutoff", label: "来源截止", value: at(statisticsTarget.report.cutoff) }, { key: "read", label: "读取时间", value: at(statisticCurrent.scope.observedAt) },
          { key: "sourceTime", label: "统一来源更新时间", value: statisticCurrent.sourceUpdatedAt ? at(statisticCurrent.sourceUpdatedAt) : "原来源未提供" }]} />}
        <MultimodalList<OperationsStatisticRow> query={{ ...statistics, data: statisticCurrent }} queryKey={statisticKey} rowKey="key" caption="期间指标明细" pagination={{ offset: statisticsTarget.offset, limit: statisticsTarget.limit,
          onChange: (offset, limit) => { setSelectedStatistic(undefined); setStatisticsTarget({ ...statisticsTarget, offset, limit: Math.min(50, limit) }); } }} columns={[
          { title: "组成", dataIndex: "label", ...columnRole.primary(220) },
          { title: "指标值", dataIndex: "value", ...columnRole.money(140), render: (value, row) => <TabularText>{value === null ? "未核实完整" : `${value} ${row.unit}`}</TabularText> },
          { title: "发生时间", dataIndex: "at", ...columnRole.dateTime(148), render: value => <TabularText>{value ? shortAt(value) : "不适用或未提供"}</TabularText> },
          { title: "操作", ...columnRole.actions(104), render: (_, row) => <RowActions><RowAction onClick={() => setSelectedStatistic(row)}>查看原版本</RowAction></RowActions> }
        ]} />
        {statisticCurrent?.missing.length ? <Alert type="warning" title="原统计缺项" description={statisticCurrent.missing.join("；")} /> : null}
        {selectedStatisticCurrent && <FormSection title="原组成依据"><RecordFacts items={[
          { key: "referenceCount", label: "原引用总数", value: `${selectedStatisticCurrent.referenceCount}（本次显示${selectedStatisticCurrent.references.length}条）` },
          { key: "factCount", label: "原事实总数", value: `${selectedStatisticCurrent.factCount}（本次显示${selectedStatisticCurrent.facts.length}条）` },
          ...selectedStatisticCurrent.references.map((reference, i) => ({ key: `reference:${i}`, label: `${reference.kind} · ${reference.enterpriseId}`, value: `${reference.id} / ${reference.version}` })),
          ...selectedStatisticCurrent.facts.map((fact, i) => ({ key: `fact:${i}`, label: fact.label, value: fact.value ?? "未提供" }))
        ]} /></FormSection>}
      </>}
    </CorePage></Form>;
}
export function reportingOperationsPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "reporting-operations", path: "/reporting/operations", title: "运营业务查询", menu: { order: 8 }, permissions: permit("platform-operations:read"), component: ReportingOperationsPage }];
}

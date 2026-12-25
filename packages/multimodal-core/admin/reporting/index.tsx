/** 报表模块级页面贡献，原宿主负责注册；企业财务与政府监管沿同一定义、不同当前数据范围。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileBarChart2 } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import dayjs from "dayjs";
import { AppliedListSearch, EnterprisePickerList, useMultimodalListState } from "../transport-resources/shared";
import { EnterpriseBusinessEntry } from "../enterprise-workspace";
import { EnterprisePage } from "@rental-os/multimodal-core/contracts";
import { Alert, CorePage, DataTableText, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ListSection, RecordFacts, CardFacts, CardSection, DatePicker, ListFilterItem, RecordDetailLayout, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { PerformancePolicyPage, PerformanceReviewPage, PeriodListQuery, PeriodPage as PeriodDataPage, ReportExportSchema, ReportPage, ReportSnapshotSchema, SupervisionCasePage,
  type PerformancePolicy, type PerformanceReview, type PeriodListRow, type ReportSnapshot, type SupervisionFilters, type SupervisionListItem } from "../../src/reporting/contracts";
import type { z } from "zod";
import type { ReplyAssignmentFilter } from "../../src/reporting/contracts";
import { PeriodPage, periodStatus } from "./period";
import { reportSnapshotReferences } from "../../src/reporting/receipts";
import { ReportingWorkspace } from "./workspace";
import { replyDeadline, reportingDates, reportTime, ReportOrigin, sourceNames, supervisionFilters } from "./shared";
import { ReportingOutput } from "./view";
import { ReportingReferencePage } from "./reference";
import { ReportingGovernancePage } from "./governance";
import { reportingOperationsPages } from "./operations";
import { operationsCasePages } from "./operations-cases";
import { destination, permit, reportPath, supervisionStateLabels, useReportingNavigation, type ReportingAdminContext } from "./shared";
import { CardDividerRow, CardMetaList, CardMetaRow, CardStack, columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
export type { ReportingAdminContext } from "./shared";
function Home({ context }: { context?: ReportingAdminContext }) {
  const { navigate, can } = useReportingNavigation();
  const city = can("supervision:read") && !can("platform-operations:read");
  if (city && !can("enterprise:read")) return <CorePage><Alert type="info" title="未授权企业统计范围" /></CorePage>;
  return <EnterpriseBusinessEntry pageId="reporting-workspace" render={id => <ReportingWorkspace direct={id} context={context} />}>
    <CorePage>{city && <CityCoverage />}<EnterprisePickerList statisticsOnly={city}
    actions={row => <RowAction onClick={() => navigate("reporting-workspace", { enterpriseId: row.id })}>查看统计与监管</RowAction>}
    cardActions={(row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("reporting-workspace", { enterpriseId: row.id }))}>查看统计与监管</NativeButton>
    )}
    /></CorePage>
  </EnterpriseBusinessEntry>;
}
// 仅按原授权分页总数统计，不把本页行数、企业登记数当作运输量或全市经营指标。
function CityCoverage() {
  const { request, queryKey } = useCoreRequest();
  const counts = useQuery({ queryKey: [...queryKey, "city-enterprise-coverage"], gcTime: 0,
    meta: { liveRefresh: false }, refetchOnMount: "always", queryFn: ({ signal }) =>
      Promise.all((["active", "suspended"] as const).map(async state => {
        const page = EnterprisePage.parse(await request("/enterprise-pages", { params: { state, offset: 0, limit: 1 }, signal }));
        if (page.rows.some(row => row.state !== state) || page.rows.length !== Math.min(1, page.total)) throw new Error("统计范围已变化");
        return page.total;
      })) });
  return <ListSection title="监管范围"><QueryState loading={counts.isPending || counts.isFetching} error={counts.error}
    onRetry={() => counts.refetch({ throwOnError: true })}>
    {counts.isSuccess && counts.isFetchedAfterMount && !counts.isFetching && <RecordFacts items={[
      { key: "active", label: "已开通物流企业", value: String(counts.data[0]) },
      { key: "suspended", label: "暂停新增业务", value: String(counts.data[1]) }
    ]} />}
  </QueryState></ListSection>;
}
function Records() {
  const { can, params, observer } = useReportingNavigation();
  if (observer && params.kind.startsWith("performance-")) return <CorePage actions={[
    { id: "back", kind: "navigate", label: "返回统计", slot: "navigation", to: destination("reporting-workspace", { enterpriseId: params.enterpriseId }) }
  ]}><Alert type="info" title="绩效资料仅供所属企业内部查阅" /></CorePage>;
  if (params.kind === "periods" && !can("settlements:read") && !can("reporting:period"))
    return <CorePage actions={[{ id: "back", kind: "navigate", label: "返回统计", slot: "navigation",
      to: destination("reporting-workspace", { enterpriseId: params.enterpriseId }) }]}>
      <Alert type="info" title="当前岗位未获准查阅期间财务资料" />
    </CorePage>;
  return <RecordList key={JSON.stringify([params.enterpriseId, params.kind])} />;
}
function replyAssignee(row: SupervisionListItem) {
  if (row.assignment === undefined) return "—";
  if (!row.assignment) return "待认领";
  return row.assignment.mine ? "我负责" : row.assignment.name ?? "已认领";
}
function RecordList() {
  const { params, navigate, can, observer } = useReportingNavigation(), { enterpriseId, kind } = params, { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  type Filters = Pick<PeriodListQuery, "from" | "until" | "periodFrom" | "periodUntil" | "state" | "currency" | "sourceReference" | "supplementStatus"> & { revision?: string };
  const [range, setRange] = useMultimodalListState<Filters>(queryKey, "report-window:" + enterpriseId + ":" + kind, {});
  const applyRange = (fields: Filters) => { setOffset(0); setRange({ ...range, ...fields }); };
  const session = useCoreSession();
  const canHandle = kind === "supervision-cases" && can("reporting:supervision-reply");
  const showMetric = kind === "supervision-cases" && (can("supervision:read") || !can("platform-operations:read"));
  type CaseFilters = SupervisionFilters & { assignment?: z.infer<typeof ReplyAssignmentFilter> };
  const [cases, setCases] = useMultimodalListState<CaseFilters>([...queryKey, canHandle], "supervision-cases:" + enterpriseId, { timing: "all" });
  const filters = kind === "supervision-cases" ? cases : undefined;
  const selection = kind === "periods" ? { ...range, supplementStatus: observer ? undefined : range.supplementStatus, includeAmounts: "true" }
    : filters && showMetric ? { ...filters, includeMetric: "true" } : filters ?? range;
  const key = [...queryKey, "reporting-records", enterpriseId, kind, offset, limit, selection];
  type Row = PeriodListRow | ReportSnapshot | SupervisionListItem | PerformancePolicy | PerformanceReview;
  const definitions = { periods: { title: "期间损益资料", schema: PeriodDataPage }, reports: { title: "周期报告", schema: ReportPage },
    "supervision-cases": { title: "监管说明事项", schema: SupervisionCasePage }, "performance-policies": { title: "企业绩效权重", schema: PerformancePolicyPage },
    "performance-reviews": { title: "绩效奖励与改进确认", schema: PerformanceReviewPage } };
  const definition = definitions[kind as keyof typeof definitions];
  const query = useQuery<{ rows: Row[]; total: number }>({ queryKey: key, meta: { liveRefresh: false }, gcTime: 0, refetchOnMount: "always", queryFn: async ({ signal }) => {
    if (!definition) throw new Error("报表记录类型无效");
    if (kind === "periods" && range.revision && (!/^\d+$/.test(range.revision) || !PeriodListQuery.shape.revision.safeParse(Number(range.revision)).success))
      throw new Error("请按正整数填写资料修订号");
    const result = definition.schema.parse(await request(reportPath(enterpriseId, kind), { params: { offset, limit, ...selection }, signal }));
    if (!session.isCurrent("multimodal") || result.rows.some(row => row.tenantId !== session.data?.tenantId || row.enterpriseId !== enterpriseId
      || filters?.metricId && (!("metric" in row) || row.metric?.metricId !== filters.metricId)))
      throw new Error("报表归属已变化，请重新查询");
    return result;
  } });
  const openRow = (row: Row) => {
    const target = { enterpriseId, recordId: row.id };
    if (kind === "periods") navigate("reporting-period", target);
    else if (kind === "reports") navigate("reporting-report", target);
    else navigate("reporting-governance", { ...target, kind });
  };
  const rowTitle = (row: Row) => "title" in row ? row.title : "question" in row ? row.question : "weights" in row ? `权重生效 ${shortAt(row.effectiveAt)}`
    : "subjectId" in row ? `${row.subjectId} · ${row.action === "reward" ? "奖励记录" : "改进记录"}` : `${reportTime(row.from, row.timeZone)} 至 ${reportTime(row.until, row.timeZone)}（不含）`;
  const reportTypes = { overview: "综合", road: "公路", rail: "铁路", water: "水运", air: "航空", transfer: "中转" };
  const rowStatus = (row: Row) => {
    if ("question" in row) return <StatusPill tone={row.state === "closed" ? "success" : "warning"}>{supervisionStateLabels[row.state]}</StatusPill>;
    if ("state" in row) return <StatusPill tone={row.state === "confirmed" ? "success" : "warning"}>{periodStatus(row)}</StatusPill>;
    return <StatusPill tone="info">{"weights" in row || "subjectId" in row ? row.replacesId ? "更正版本" : "首次确认" : "已保存"}</StatusPill>;
  };
  const cardView: ListCard<Row> & { defaultView: "list" } = {
    defaultView: "list",
    title: rowTitle,
    subtitle: row => definition?.title ?? "报表记录",
    status: rowStatus,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={FileBarChart2}>编号：{row.id.slice(0, 8)}…{row.id.slice(-4)}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label={"question" in row ? "首次签发" : "创建时间"} value={shortAt(row.createdAt)} />
        {"coverage" in row && <CardDividerRow label="资料修订" value={(row.replacesId ? "更正" : "原件") + " · 第 " + row.revision + " 版"} />}
        {"reconciliation" in row && <>
          <CardDividerRow label="账内收入 / 成本（元）" value={(row.reconciliation?.revenueNet ?? "待核实") + " / " + (row.reconciliation?.cost ?? "待核实")} />
          <CardDividerRow label="账外收入 / 成本（元）" value={(row.confirmedAmounts?.externalRevenue ?? "待核实") + " / " + (row.confirmedAmounts?.externalCost ?? "待核实")} />
          <CardDividerRow label="期间费用（元）" value={row.confirmedAmounts?.expenses ?? "待核实"} />
          <CardDividerRow label="其他损益（元）" value={row.confirmedAmounts?.otherPnl ?? "待核实"} />
          <CardDividerRow label="实缴税费（元）" value={row.confirmedAmounts?.taxesPaid ?? "待核实"} />
        </>}
        {"question" in row && <CardDividerRow label="回复期限" value={replyDeadline(row.schedule)} />}
        {showMetric && "question" in row && <CardDividerRow label="核查指标" value={row.metric?.label ?? "原事项未关联"} />}
        {canHandle && "question" in row && <CardDividerRow label="本轮经办" value={replyAssignee(row)} />}
      </CardStack>
    ),
    details: row => (
      <CardSection title={definition?.title ?? "报表记录"}>
        <CardFacts items={[
          { label: "记录标题", value: rowTitle(row) },
          { label: "记录编号", value: row.id },
          { label: "创建时间", value: shortAt(row.createdAt) },
          ...("question" in row ? [{ label: "回复期限", value: replyDeadline(row.schedule) }, { label: "要求依据", value: row.evidence }] : []),
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => openRow(row))}>查看记录</NativeButton>
    ),
  };
  const failed = (query.error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
  if (failed?.status === 403 || (failed?.status === 404 && failed.data?.code === "not_found")) {
    return <CorePage title={definition?.title ?? "报表记录"} actions={[{ id: "back", kind: "navigate", label: "返回统计", slot: "navigation", to: destination("reporting-workspace", { enterpriseId }) }]}>
      <Alert type="info" title={failed.status === 403 ? "当前岗位未获准查看这些明细" : "原业务记录或版本缺失，或不在当前可见范围"} description="可返回统计查看已授权的指标。" />
    </CorePage>;
  }
  return <CorePage title={definition?.title ?? "报表记录"} actions={[{ id: "back", kind: "navigate", label: "返回统计", slot: "navigation", to: destination("reporting-workspace", { enterpriseId }) },
    ...(kind === "periods" && can("reporting:period") ? [{ id: "create", kind: "navigate" as const, label: "录入或导入期间数据", to: destination("reporting-period", { enterpriseId, recordId: "new" }), permissions: permit("reporting:period") }]
      : kind.startsWith("performance-") && can(kind === "performance-policies" ? "reporting:performance-configure" : "reporting:performance-confirm") ? [{ id: "create", kind: "navigate" as const, label: kind === "performance-policies" ? "新增绩效权重" : "新增奖励或改进记录", to: destination("reporting-governance", { enterpriseId, kind, recordId: "new" }),
        permissions: permit(kind === "performance-policies" ? "reporting:performance-configure" : "reporting:performance-confirm") }] : [])]}>
    <MultimodalList<Row> query={query} queryKey={key} rowKey="id" caption={definition?.title ?? "报表记录"} cardView={cardView} controls={<>
      {filters && supervisionFilters(filters, value => { setOffset(0); setCases(value); }, undefined, showMetric)}
      {canHandle && <ListFilterItem label="本轮经办" width="select" active={!!cases.assignment}>
        <Select aria-label="本轮经办" allowClear placeholder="全部经办" value={cases.assignment}
          options={[{ value: "mine", label: "我负责的" }, { value: "unclaimed", label: "待认领" }, { value: "assigned", label: "已认领" }]}
          onChange={assignment => { setOffset(0); setCases({ ...cases, assignment }); }} />
      </ListFilterItem>}
      {kind === "periods" && <>
        <ListFilterItem label="来源凭据" kind="search" active={!!range.sourceReference}>
          <AppliedListSearch label="来源凭据" placeholder="来源凭据" maxLength={191} value={range.sourceReference ?? ""}
            onApply={value => applyRange({ sourceReference: value || undefined })} />
        </ListFilterItem>
        <ListFilterItem label="资料修订" width="select" active={!!range.revision}>
          <AppliedListSearch label="资料修订" placeholder="修订号" maxLength={16} value={range.revision ?? ""} onApply={value => applyRange({ revision: value || undefined })} />
        </ListFilterItem>
        <ListFilterItem label="确认状态" width="select" active={!!range.state}>
          <Select aria-label="确认状态" allowClear placeholder="全部确认状态" value={range.state}
            options={[{ value: "draft", label: "全部草稿" }, { value: "confirmed", label: "已确认" }]} onChange={state => applyRange({ state })} />
        </ListFilterItem>
        {!observer && <ListFilterItem label="退补状态" width="select" active={!!range.supplementStatus}>
          <Select aria-label="退补状态" allowClear placeholder="全部退补状态" value={range.supplementStatus}
            options={[{ value: "pending", label: "待补正" }, { value: "replied", label: "已补正" }]}
            onChange={supplementStatus => applyRange({ supplementStatus })} />
        </ListFilterItem>}
        {reportingDates("核算期（北京时间）", range.periodFrom, range.periodUntil, (periodFrom, periodUntil) => applyRange({ periodFrom, periodUntil }))}
        <ListFilterItem label="币种" width="select" active={!!range.currency}>
          <Select aria-label="币种" allowClear placeholder="全部币种" value={range.currency} options={[{ value: "CNY", label: "人民币（CNY）" }]}
            onChange={currency => applyRange({ currency })} />
        </ListFilterItem>
      </>}
      {!filters && <ListFilterItem label="创建日期" width="dateRange" active={Boolean(range.from)}><DatePicker.RangePicker placeholder={["创建开始日期", "创建截止日期"]} value={range.from && range.until ? [dayjs(range.from), dayjs(range.until).subtract(1, "day")] : null}
      onChange={dates => applyRange({ from: dates?.[0]?.startOf("day").toISOString(), until: dates?.[1]?.startOf("day").add(1, "day").toISOString() })} /></ListFilterItem>}
    </>} pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: kind === "reports" ? "报告名称" : kind === "periods" ? "损益期间" : kind === "supervision-cases" ? "待说明事项" : kind === "performance-policies" ? "生效时间" : "考核对象", key: "title", ...columnRole.primary(240), render: (_, row) => <DataTableText primary={rowTitle(row)} secondary={<ShortCode value={row.id} />} /> },
      { title: kind === "reports" ? "统计期间" : kind === "periods" ? "会计口径" : kind === "supervision-cases" ? "原业务" : "依据", key: "basis", ...columnRole.text(220), render: (_, row) =>
          "output" in row ? reportTime(row.query.from, row.query.timeZone) + " 至 " + reportTime(row.query.until, row.query.timeZone) + "（不含）"
            : "accountingBasis" in row ? row.accountingBasis : "question" in row ? <DataTableText primary={sourceNames[row.reference.kind]} secondary={<ShortCode value={row.reference.id} />} /> : row.evidence },
      ...(kind === "periods" ? [
        { title: "资料修订", key: "revision", ...columnRole.compact(110), render: (_: unknown, row: Row) => "coverage" in row && (row.replacesId ? "更正" : "原件") + " · 第 " + row.revision + " 版" },
        { title: "账内未税收入（元）", key: "revenue", ...columnRole.money(148), render: (_: unknown, row: Row) => "reconciliation" in row &&
          <DataTableText primary={row.reconciliation?.revenueNet ?? "待核实"} secondary={"另补收入 " + (row.confirmedAmounts?.externalRevenue ?? "待核实")} /> },
        { title: "账内业务成本（元）", key: "cost", ...columnRole.money(148), render: (_: unknown, row: Row) => "reconciliation" in row &&
          <DataTableText primary={row.reconciliation?.cost ?? "待核实"} secondary={"另补成本 " + (row.confirmedAmounts?.externalCost ?? "待核实")} /> },
        { title: "期间费用（元）", key: "expenses", ...columnRole.money(128), render: (_: unknown, row: Row) => "reconciliation" in row && (row.confirmedAmounts?.expenses ?? "待核实") },
        { title: "其他损益（元）", key: "otherPnl", ...columnRole.money(128), render: (_: unknown, row: Row) => "reconciliation" in row && (row.confirmedAmounts?.otherPnl ?? "待核实") },
        { title: "实缴税费（元）", key: "taxesPaid", ...columnRole.money(128), render: (_: unknown, row: Row) => "reconciliation" in row && (row.confirmedAmounts?.taxesPaid ?? "待核实") },
        { title:"资料核实", key:"coverage", ...columnRole.compact(110), render:(_:unknown,row:Row) => "coverage" in row && Object.values(row.coverage).filter(Boolean).length + " / " + Object.keys(row.coverage).length + " 项" },
        { title:"补充明细", key:"items", ...columnRole.text(126), render:(_:unknown,row:Row) => "items" in row && <DataTableText primary={row.items.length + " 项"} secondary={row.currency} /> },
        { title:"确认时间", key:"confirmed", ...columnRole.dateTime(148), render:(_:unknown,row:Row) => "confirmedAt" in row && shortAt(row.confirmedAt, "—") },
        { title: "确认人", key: "confirmedBy", ...columnRole.code(138), render: (_: unknown, row: Row) => "confirmedBy" in row && <ShortCode value={row.confirmedBy} /> },
      ] : kind === "reports" ? [
        { title:"报告类型", key:"kind", ...columnRole.compact(98), render:(_:unknown,row:Row) => "output" in row && reportTypes[row.kind] },
        { title:"来源截止", key:"cutoff", ...columnRole.dateTime(148), render:(_:unknown,row:Row) => "output" in row && reportTime(row.query.cutoff,row.query.timeZone) },
        { title:"统计范围", key:"scope", ...columnRole.text(150), render:(_:unknown,row:Row) => "output" in row && [row.query.filter.region, row.query.filter.mode && reportTypes[row.query.filter.mode], row.query.filter.routeId && "指定线路", row.query.filter.customerId && "指定客户"].filter(Boolean).join(" · ") || "企业全部授权范围" },
      ] : kind === "supervision-cases" ? [
        ...(showMetric ? [{ title: "核查指标", key: "metric", ...columnRole.text(152), render: (_: unknown, row: Row) => "question" in row && (row.metric?.label ?? "原事项未关联") }] : []),
        { title: "回复期限", key: "due", ...columnRole.dateTime(164), render: (_: unknown, row: Row) => "question" in row && replyDeadline(row.schedule) },
        ...(canHandle ? [{ title: "本轮经办", key: "assignment", ...columnRole.text(128), render: (_: unknown, row: Row) => "question" in row && replyAssignee(row) }] : []),
        { title:"核查依据", key:"evidence", ...columnRole.text(196), render:(_:unknown,row:Row) => row.evidence },
        { title:"当前责任方", key:"party", ...columnRole.text(118), render:(_:unknown,row:Row) => "question" in row && (row.state === "awaiting_reply" ? "物流企业" : row.state === "awaiting_review" ? "政府监管" : "已结案") },
        { title:"最近办理", key:"updated", ...columnRole.dateTime(148), render:(_:unknown,row:Row) => shortAt(row.updatedAt) },
      ] : kind === "performance-policies" ? [
        ...([["onTime","准时"],["completion","完成"],["safety","安全"],["damage","货损"],["rating","评价"]] as const).map(([field,label]) => ({
          title:label+"权重", key:field, ...columnRole.compact(95), render:(_:unknown,row:Row) => "weights" in row && row.weights[field]
        })),
      ] : [
        { title:"对象类型", key:"subject", ...columnRole.compact(108), render:(_:unknown,row:Row) => "subjectKind" in row && (row.subjectKind === "driver" ? "司机" : "承运商") },
        { title:"样本数", key:"samples", ...columnRole.compact(96), render:(_:unknown,row:Row) => "snapshot" in row && row.snapshot.sampleCount },
        { title:"原综合分", key:"score", ...columnRole.compact(96), render:(_:unknown,row:Row) => "snapshot" in row && (row.snapshot.weightedScore ?? "待核实") },
        { title:"确认内容", key:"decision", ...columnRole.text(180), render:(_:unknown,row:Row) => "text" in row && row.text },
      ]),
      { title: "状态", key: "state", ...columnRole.status(136), render: (_, row) => rowStatus(row) },
      { title: filters ? "首次签发" : "创建时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
      { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => openRow(row)}>查看记录</RowAction></RowActions> },
    ]} />
  </CorePage>;
}
function ReportDetail() {
  const { params } = useReportingNavigation(); return <ReportRecord key={`${params.enterpriseId}:${params.recordId}`} />;
}
function ReportRecord() {
  const { params, navigate, observer, can } = useReportingNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const lifetime = useRef(new AbortController()); useEffect(() => () => lifetime.current.abort(), []);
  const session = useCoreSession();
  const query = useQuery({ queryKey: [...queryKey, "report-snapshot", enterpriseId, recordId], gcTime: 0, refetchOnMount: "always",
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const saved = ReportSnapshotSchema.parse(await request(reportPath(enterpriseId, "reports/" + encodeURIComponent(recordId)), { signal }));
    if (!session.isCurrent("multimodal") || saved.tenantId !== session.data?.tenantId || saved.enterpriseId !== enterpriseId || saved.id !== recordId)
      throw new Error("原报告与当前企业或登录范围不一致");
    return saved;
  } });
  const report = query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined;
  const period = report && (can("settlements:read") || can("reporting:period"))
    ? reportSnapshotReferences(report).find(ref => ref.kind === "period" && ref.enterpriseId === enterpriseId) : undefined;
  return <RecordDetailLayout title="原周期报告" onBack={() => navigate("reporting-records", { enterpriseId, kind: "reports" })} header={<CorePage actions={[
    { id: "back", kind: "navigate", label: "返回周期报告", slot: "navigation", to: destination("reporting-records", { enterpriseId, kind: "reports" }) },
    ...(period ? [{ id: "period", kind: "navigate" as const, label: "查看引用期间", to: destination("reporting-period", { enterpriseId, recordId: period.id }) }] : []),
    ...(observer ? [] : [{ id: "export", kind: "command" as const, label: "导出原报告", intent: "review" as const, disabled: !report, execute: async () => {
      if (!report) throw new Error("请重新读取原报告");
      const value = ReportExportSchema.parse(await request(reportPath(enterpriseId, `reports/${recordId}/export`), { signal: lifetime.current.signal }));
      lifetime.current.signal.throwIfAborted(); const url = URL.createObjectURL(new Blob([value.content], { type: value.mediaType }));
      try { const link = document.createElement("a"); link.href = url; link.download = `multimodal-report-${report.id}.json`; link.click(); } finally { URL.revokeObjectURL(url); }
    } }])
  ]}>{null}</CorePage>}><QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {report && <ReportOrigin.Provider value={{ enterpriseId, scope: { id: report.id, revision: report.revision }, output: report.output }}>
      <ReportingOutput value={report.output} />
    </ReportOrigin.Provider>}
    {query.fetchStatus === "paused" && <Alert type="info" title="原报告读取已暂停，恢复连接后请重新核对" />}
  </QueryState></RecordDetailLayout>;
}
export function reportingPages(context?: ReportingAdminContext): CoreAdminContribution<ComponentType>["pages"] {
  return [
    ...reportingOperationsPages(), ...operationsCasePages(),
    { id: "reporting", path: "/reporting", title: "统计与监管", menu: { order: 7 }, permissions: permit("reporting:read"), component: () => <Home context={context} /> },
    { id: "reporting-workspace", path: "/enterprises/:enterpriseId/reporting", title: "统计工作台", parent: "reporting", permissions: permit("reporting:read"), component: () => <ReportingWorkspace context={context} /> },
    { id: "reporting-records", path: "/enterprises/:enterpriseId/reporting/records/:kind", title: "报表记录", parent: "reporting-workspace", permissions: permit("reporting:read"), component: Records },
    { id: "reporting-period", path: "/enterprises/:enterpriseId/reporting/periods/:recordId", title: "期间财务资料", parent: "reporting-workspace", permissions: permit("reporting:read"), component: () => <PeriodPage context={context} /> },
    { id: "reporting-report", path: "/enterprises/:enterpriseId/reporting/reports/:recordId", title: "原周期报告", parent: "reporting-workspace", permissions: permit("reporting:read"), component: ReportDetail },
    { id: "reporting-case-source", path: "/enterprises/:enterpriseId/reporting/cases/:caseId/source/:kind/:recordId/:version", title: "监管业务明细", parent: "reporting-workspace", permissions: permit("reporting:read"), component: () => <ReportingReferencePage context={context} /> },
    { id: "reporting-report-source", path: "/enterprises/:reportEnterpriseId/reporting/reports/:reportId/source/:enterpriseId/:kind/:recordId/:version", title: "报告明细", parent: "reporting-workspace", permissions: permit("reporting:read"), component: () => <ReportingReferencePage context={context} /> },
    { id: "reporting-reference", path: "/enterprises/:enterpriseId/reporting/references/:kind/:recordId/:version", title: "原组成记录", parent: "reporting-workspace", permissions: permit("reporting:read"), component: () => <ReportingReferencePage context={context} /> },
    { id: "reporting-metric-source", path: "/enterprises/:enterpriseId/reporting/metric-sources/:selectionId/:kind/:recordId/:version", title: "指标来源明细", parent: "reporting-workspace", permissions: [...permit("reporting:read"), ...permit("supervision:read")], component: () => <ReportingReferencePage context={context} /> },
    { id: "reporting-governance", path: "/enterprises/:enterpriseId/reporting/governance/:kind/:recordId", title: "监管与绩效办理", parent: "reporting-workspace", permissions: permit("reporting:read"), component: () => <ReportingGovernancePage context={context} /> }
  ];
}

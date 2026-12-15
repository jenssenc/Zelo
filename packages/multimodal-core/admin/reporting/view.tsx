/** 报表显示原Core值、时间口径及可追溯组成行；缺项不会渲染为零或虚构图形。 */
import { Alert, ListSection, Select, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { useMultimodalListState } from "../transport-resources/shared";
import { RecordDetailStack, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import type { ReportOutput } from "../../src/reporting/contracts";
import { columnRole, RowAction, RowActions, shortAt, ShortCode, TabularText } from "../list-ui";
import { reportTime, sourceNames, useReportingNavigation } from "./shared";
import { ReportingChart } from "./charts";
const displayTerms = new Map(Object.entries({ road: "公路", rail: "铁路", air: "航空", water: "水运", transfer: "中转", active: "已生效",
  driver: "司机", carrier: "承运商", confirmed: "已确认", cancelled: "已取消", signed: "已签收", completed: "已完成", in_transit: "运输中", delivered: "已交付" }));
function term(value: string | null) { return !value ? "待核" : displayTerms.get(value) ?? value; }
export function ReportingOutput({ value }: { value: ReportOutput }) {
  const { navigate, params } = useReportingNavigation(), { queryKey } = useCoreRequest();
  const [display, change] = useMultimodalListState(queryKey, "report-view:" + params.enterpriseId + ":" + (params.recordId ?? "preview"), { group: "metrics", metric: "" });
  const selected = value.metrics.find(item => item.id === display.metric) ?? value.metrics[0];
  const time = (stamp: string) => reportTime(stamp, value.query.timeZone);
  return <RecordDetailStack>
    <ListSection title="数据范围与口径"><RecordFacts items={[{ key: "period", label: "统计区间", value: `${time(value.query.from)} 至 ${time(value.query.until)}（不含）` },
      { key: "zone", label: "业务时区", value: value.query.timeZone }, { key: "cutoff", label: "来源截止", value: time(value.query.cutoff) },
      { key: "enterprises", label: "企业范围", value: value.scope.enterpriseIds.join("、"), wide: true }]} />
      {value.missing.length > 0 && <Alert type="warning" title="数据尚不完整" description={value.missing.join("；")} />}</ListSection>
    <Tabs activeKey={display.group} onChange={group => change({ ...display, group })} items={[
      { key: "metrics", label: "业务指标" }, { key: "orders", label: "项目与合同" }, { key: "capacity", label: "运力" },
      { key: "trips", label: "趟次消耗" }, { key: "modes", label: "分段与中转" }, { key: "performance", label: "运输绩效" }
    ]} />
    {display.group === "orders" && <ListSection title="项目、对客合同与实际联运"><RecordFacts items={[
      { key: "projects", label: "期间生效合同涉及的去重项目", value: value.orderComposition.projectCount ?? "待核" },
      { key: "contracts", label: "期间生效且当前有效对客合同", value: value.orderComposition.contractCount ?? "待核" },
      { key: "online", label: "在线成交合同", value: value.orderComposition.onlineContractCount ?? "待核" },
      { key: "offline", label: "已核线下补录合同", value: value.orderComposition.offlineContractCount ?? "待核" },
      { key: "onlineAmount", label: "在线合同金额", value: value.orderComposition.onlineContractGross === null ? "待核" : `CNY ${value.orderComposition.onlineContractGross}` },
      { key: "offlineAmount", label: "线下补录合同金额", value: value.orderComposition.offlineContractGross === null ? "待核" : `CNY ${value.orderComposition.offlineContractGross}` },
      { key: "gross", label: "客户成交额（非实收）", value: value.orderComposition.effectiveGross === null ? "待核" : `CNY ${value.orderComposition.effectiveGross}` },
      { key: "actual", label: "已实际发生至少两种运输方式", value: value.orderComposition.actualMultimodal ?? "待核" },
      { key: "planned", label: "计划联运但尚未实际实现", value: value.orderComposition.plannedMultimodalOnly ?? "待核" },
      { key: "single", label: "当前仅实际发生一种运输方式", value: value.orderComposition.singleMode ?? "待核" },
      { key: "unknown", label: "尚无实际运输方式", value: value.orderComposition.actualModeUnknown ?? "待核" },
      { key: "cancelled", label: "期间生效后已取消", value: value.orderComposition.cancelled ?? "待核" }, { key: "terminated", label: "期间生效后已终止", value: value.orderComposition.terminated ?? "待核" }
    ]} />{value.orderComposition.missing.length > 0 && <Alert type="warning" title="项目与合同统计缺项" description={value.orderComposition.missing.join("；")} />}</ListSection>
    }
    {display.group === "metrics" && !selected && <Alert type="info" title="本期暂无业务指标" />}
    {display.group === "metrics" && value.metrics.filter(metric => metric.id === selected?.id).map(metric => <ListSection key={metric.id} title={metric.label}
      controls={<Select aria-label="选择业务指标" showSearch={{ optionFilterProp: "label" }} value={metric.id} options={value.metrics.map(item => ({ value: item.id, label: item.label }))}
        onChange={id => change({ ...display, metric: id })} />}>
      <RecordFacts items={[{ key: "value", label: "当前值", value: metric.value === null ? "待核或见组成明细" : `${metric.value} ${metric.unit}` },
        { key: "basis", label: "时间口径", value: metric.timeBasis, wide: true }]} />
      {metric.missing.length > 0 && <Alert type="warning" title="指标缺项" description={metric.missing.join("；")} />}
      <ReportingChart metric={metric} aggregates={value.aggregates} query={value.query} />
      {value.aggregates.some(row => row.metricId === metric.id) && <Table rowKey="key" dataSource={value.aggregates.filter(row => row.metricId === metric.id)} pagination={{ pageSize: 10 }} columns={[
        { title: "按业务时区或地区归集", dataIndex: "label", ...columnRole.primary(200) },
        { title: "汇总值", key: "value", ...columnRole.code(128), render: (_, row) => <TabularText>{row.value === null ? "待核" : `${row.value} ${row.unit}`}</TabularText> },
        { title: "组成条数", dataIndex: "samples", ...columnRole.compact(88), render: value => <TabularText>{value}</TabularText> },
        { title: "缺项", dataIndex: "missing", ...columnRole.text(160), render: missing => missing.join("；") || "—" },
        { title: "原记录", ...columnRole.actions(112), render: (_, row) => row.references.length ? <RowActions>{row.references.map(reference => <RowAction key={`${reference.enterpriseId}:${reference.kind}:${reference.id}:${reference.version}`}
          onClick={() => navigate(params.recordId ? "reporting-report-source" : "reporting-reference", { ...(params.recordId ? { reportId: params.recordId, reportEnterpriseId: params.enterpriseId } : {}), enterpriseId: reference.enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version })}>查看原记录</RowAction>)}</RowActions> : "—" }
      ]} />}
      <Table rowKey="key" dataSource={metric.rows} pagination={{ pageSize: 10 }} columns={[
        { title: "组成记录", dataIndex: "label", ...columnRole.primary(180) },
        { title: "原值", key: "amount", ...columnRole.code(124), render: (_, row) => <TabularText>{row.value === null ? "待核" : `${row.value} ${row.unit}`}</TabularText> },
        { title: "时间", dataIndex: "at", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "区域", dataIndex: "region", ...columnRole.compact(96), render: value => value || "—" },
        { title: "依据", key: "facts", ...columnRole.text(220), render: (_, row) => row.facts.map(item => `${item.label}：${/方式|状态|类型/.test(item.label) ? term(item.value) : item.value ?? "待核"}`).join("；") },
        { title: "原记录", ...columnRole.actions(112), render: (_, row) => row.references.length ? <RowActions>{row.references.map(reference => <RowAction key={`${reference.enterpriseId}:${reference.kind}:${reference.id}:${reference.version}`} onClick={() => navigate(params.recordId ? "reporting-report-source" : "reporting-reference", { ...(params.recordId ? { reportId: params.recordId, reportEnterpriseId: params.enterpriseId } : {}),
          enterpriseId: reference.enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version })}>查看{sourceNames[reference.kind] ?? "记录"}</RowAction>)}</RowActions> : "—" }
      ]} /></ListSection>)}
    {display.group === "capacity" && <ListSection title="四方式与中转能力"><Table rowKey={row => `${row.mode}:${row.resourceId}:${row.unit}:${row.window.from}`} dataSource={value.capacities} pagination={{ pageSize: 10 }} columns={[
      { title: "方式", dataIndex: "mode", ...columnRole.compact(84), render: value => term(value) },
      { title: "资源", dataIndex: "resourceId", ...columnRole.code(148), render: value => <ShortCode value={value} /> },
      { title: "单位", dataIndex: "unit", ...columnRole.compact(80) },
      { title: "扣停用后额定能力", dataIndex: "supply", ...columnRole.compact(128), render: value => <TabularText>{value ?? "待核"}</TabularText> },
      { title: "确认占用", dataIndex: "occupied", ...columnRole.compact(96), render: value => <TabularText>{value ?? "待核"}</TabularText> },
      { title: "利用率", dataIndex: "utilization", ...columnRole.compact(88), render: value => <TabularText>{value === null ? "不计算" : `${value}%`}</TabularText> },
      { title: "缺项", dataIndex: "missing", ...columnRole.primary(180), render: value => value.join("；") || "—" }
    ]} /></ListSection>}
    {display.group === "trips" && <ListSection title="共享趟次空载与实际消耗"><Table rowKey="mode" dataSource={value.trips} pagination={false} columns={[
      { title: "运输方式", dataIndex: "mode", ...columnRole.compact(88), render: value => term(value) },
      { title: "已结束趟次", dataIndex: "finishedTrips", ...columnRole.compact(96), render: value => <TabularText>{value}</TabularText> },
      { title: "装载可核", dataIndex: "verifiedLoadingTrips", ...columnRole.compact(88), render: value => <TabularText>{value}</TabularText> },
      { title: "全程空载", dataIndex: "emptyTrips", ...columnRole.compact(88), render: value => <TabularText>{value}</TabularText> },
      { title: "空载率", dataIndex: "emptyTripRate", ...columnRole.compact(96), render: amount => <TabularText>{amount === null ? "无可比数据" : `${amount}%`}</TabularText> },
      { title: "装载未齐", dataIndex: "unknownLoadingTrips", ...columnRole.compact(88), render: value => <TabularText>{value}</TabularText> },
      { title: "空驶里程", dataIndex: "knownEmptyDistanceKm", ...columnRole.compact(96), render: amount => <TabularText>{amount === null ? "待核" : `${amount} km`}</TabularText> },
      { title: "实际消耗", key: "consumption", ...columnRole.text(140), render: (_, row) => <TabularText>{row.consumption.map(value => `${value.quantity ?? "待核"} ${value.unit}`).join("；") || "—"}</TabularText> },
      { title: "缺项", dataIndex: "missing", ...columnRole.primary(160), render: missing => missing.join("；") || "—" },
      { title: "原趟次", ...columnRole.actions(104), render: (_, row) => row.references.length ? <RowActions>{row.references.map(reference => <RowAction key={reference.id} onClick={() => navigate(params.recordId ? "reporting-report-source" : "reporting-reference", { ...(params.recordId ? { reportId: params.recordId, reportEnterpriseId: params.enterpriseId } : {}), enterpriseId: reference.enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version })}>查看原趟次</RowAction>)}</RowActions> : "—" }
    ]} /></ListSection>}
    {display.group === "modes" && <ListSection title="分段与中转周期报告"><Table rowKey="key" dataSource={[...value.modeRows, ...value.transferRows]} pagination={{ pageSize: 10 }} columns={[
      { title: "原任务", dataIndex: "label", render: (label: string) => label.replace(/^(road|rail|water|air|transfer)(?=分段实际运输)/, mode => term(mode)), ...columnRole.primary(180) },
      { title: "处理量", key: "value", ...columnRole.code(124), render: (_, row) => <TabularText>{row.value === null ? "待核" : `${row.value} ${row.unit}`}</TabularText> },
      { title: "实际时点", dataIndex: "at", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
      { title: "时效、容量及消耗", key: "facts", ...columnRole.text(240), render: (_, row) => row.facts.map(item => `${item.label}：${/方式|状态|类型/.test(item.label) ? term(item.value) : item.value ?? "待核"}`).join("；") }
    ]} /></ListSection>}
    {display.group === "performance" && <ListSection title="司机与承运商绩效"><Table rowKey={row => `${row.enterpriseId}:${row.subjectKind}:${row.subjectId}`} dataSource={value.performance} pagination={{ pageSize: 10 }} columns={[
      { title: "企业", dataIndex: "enterpriseId", ...columnRole.code(132), render: value => <ShortCode value={value} /> },
      { title: "对象", dataIndex: "subjectId", ...columnRole.code(132), render: value => <ShortCode value={value} /> },
      { title: "类型", dataIndex: "subjectKind", ...columnRole.compact(80), render: value => term(value) },
      { title: "样本", dataIndex: "sampleCount", ...columnRole.compact(72), render: value => <TabularText>{value}</TabularText> },
      { title: "准时率", dataIndex: "onTimeRate", ...columnRole.compact(84), render: value => <TabularText>{value === null ? "待核" : `${value}%`}</TabularText> },
      { title: "完成率", dataIndex: "completionRate", ...columnRole.compact(84), render: value => <TabularText>{value === null ? "待核" : `${value}%`}</TabularText> },
      { title: "安全事件", dataIndex: "confirmedSafetyEvents", ...columnRole.compact(84), render: value => <TabularText>{value}</TabularText> },
      { title: "货损", dataIndex: "confirmedDamageEvents", ...columnRole.compact(72), render: value => <TabularText>{value}</TabularText> },
      { title: "均评", dataIndex: "averageRating", ...columnRole.compact(72), render: value => <TabularText>{value ?? "—"}</TabularText> },
      { title: "综合分", dataIndex: "weightedScore", ...columnRole.compact(84), render: value => <TabularText>{value ?? "待核"}</TabularText> },
      { title: "权重与缺项", key: "weights", ...columnRole.primary(180), render: (_, row) => `${row.weights ? JSON.stringify(row.weights) : "尚未配置权重"} ${row.missing.join("；")}` }
    ]} /></ListSection>}
  </RecordDetailStack>;
}

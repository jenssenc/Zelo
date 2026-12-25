/** 报表显示原Core值、时间口径及可追溯组成行；已列组成与完整指标分开，不从页面补算缺项。 */
import { ContentAction } from "@rental-os/platform-admin/ui";
import { Alert, Button, ListSection, Select, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { useMultimodalListState } from "../transport-resources/shared";
import { DataTableStatus, RecordDetailStack, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import type { ReportOutput } from "../../src/reporting/contracts";
import { reportTime, sourceNames, useReportingNavigation } from "./shared";
import { ReportingChart } from "./charts";
import styles from "../list-ui.module.css";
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
      { key: "definition", label: "指标定义版本", value: value.definitionVersion }, { key: "generated", label: "报告生成时间", value: time(value.generatedAt) },
      { key: "enterprises", label: "企业范围", value: value.scope.enterpriseIds.length > 1 ? "共 " + value.scope.enterpriseIds.length + " 家" : value.scope.enterpriseIds[0], wide: true }]} />
      {value.missing.length > 0 && <Alert type="warning" title="数据尚不完整" description={value.missing.join("；")} />}</ListSection>
    <Tabs className="uxd-section-tabs" activeKey={display.group} onChange={group => change({ ...display, group })} items={[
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
    {display.group === "metrics" && value.metrics.length > 0 && <div className={styles.overviewGrid} role="list" aria-label="核心业务指标">
      {value.metrics.slice(0, 8).map(metric => {
        const active = metric.id === selected?.id;
        return <ContentAction surface="kpi" key={metric.id} data-active={active || undefined} aria-pressed={active}
          onClick={() => change({ ...display, metric: metric.id })}>
          <span className={styles.kpiLabel}>
            <span>{metric.label}</span>
            {metric.missing.length > 0 && <DataTableStatus variant="soft" tone="warning">含缺项</DataTableStatus>}
          </span>
          <strong className={styles.kpiValue}>
            {metric.value === null ? "待核" : metric.value}
            {metric.value !== null && metric.unit && <span className={styles.kpiUnit}>{metric.unit}</span>}
          </strong>
          <span className={styles.kpiMeta}>{metric.timeBasis}</span>
        </ContentAction>;
      })}
    </div>}
    {display.group === "metrics" && value.metrics.filter(metric => metric.id === selected?.id).map(metric => <ListSection key={metric.id} title={metric.label}
      controls={<Select aria-label="选择业务指标" showSearch={{ optionFilterProp: "label" }} value={metric.id} options={value.metrics.map(item => ({ value: item.id, label: item.label }))}
        onChange={id => change({ ...display, metric: id })} />}>
      <RecordFacts items={[{ key: "value", label: metric.id === "taxes" ? "已确认实缴税费" : "当前值",
        value: metric.value === null ? metric.id === "taxes" ? "实缴资料待补" : "待核或见组成明细" : `${metric.value} ${metric.unit}` },
        ...(metric.id === "taxes" ? [{ key: "invoiceTax", label: "销项蓝红票税额净值",
          value: value.financial.invoiceTax === null ? "票据税额待核" : `${value.financial.invoiceTax} CNY` }] : []),
        { key: "basis", label: "时间口径", value: metric.timeBasis, wide: true }]} />
      {(metric.status !== "ready" || metric.missing.length > 0) && <Alert type="warning"
        title={metric.status === "unavailable" ? "指标来源尚未接入" : "指标存在缺项"}
        description={metric.missing.length ? metric.missing.join("；") : "当前没有可确认的完整指标值，请核原组成和时间口径。"} />}
      <ReportingChart metric={metric} aggregates={value.aggregates} query={value.query} />
      {value.aggregates.some(row => row.metricId === metric.id) && <Table rowKey="key" scroll={{ x: "max-content" }} dataSource={value.aggregates.filter(row => row.metricId === metric.id)} pagination={{ pageSize: 10 }} columns={[
        { title: "按业务时区或地区归集", dataIndex: "label" }, { title: "已列组成汇总", key: "value", render: (_, row) => row.value === null ? "待核" : `${row.value} ${row.unit}` },
        { title: "组成条数", dataIndex: "samples" }, { title: "缺项", dataIndex: "missing", render: missing => missing.join("；") },
        { title: "原记录", key: "source", render: (_, row) => row.references.map(reference => <Button key={`${reference.enterpriseId}:${reference.kind}:${reference.id}:${reference.version}`}
          onClick={() => navigate(params.recordId ? "reporting-report-source" : "reporting-reference", { ...(params.recordId ? { reportId: params.recordId, reportEnterpriseId: params.enterpriseId } : {}), enterpriseId: reference.enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version })}>查看原记录</Button>) }
      ]} />}
      {value.scope.supervision && metric.rows.length === 0 ? <Alert type="info" title="当前范围没有可查阅的原始明细" /> :
      <Table rowKey="key" scroll={{ x: "max-content" }} dataSource={metric.rows} pagination={{ pageSize: 10 }} columns={[{ title: "组成记录", dataIndex: "label" },
        { title: "原值", key: "amount", render: (_, row) => row.value === null ? "待核" : `${row.value} ${row.unit}` }, { title: "时间", dataIndex: "at", render: stamp => stamp ? time(stamp) : "—" }, { title: "区域", dataIndex: "region" },
        { title: "依据", key: "facts", render: (_, row) => row.facts.map(item => `${item.label}：${/方式|状态|类型/.test(item.label) ? term(item.value) : item.value ?? "待核"}`).join("；") },
        { title: "原记录", key: "source", render: (_, row) => row.references.map(reference => <Button key={`${reference.enterpriseId}:${reference.kind}:${reference.id}:${reference.version}`} onClick={() => navigate(params.recordId ? "reporting-report-source" : "reporting-reference", { ...(params.recordId ? { reportId: params.recordId, reportEnterpriseId: params.enterpriseId } : {}),
          enterpriseId: reference.enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version })}>查看{sourceNames[reference.kind] ?? "记录"}</Button>) }
      ]} />}</ListSection>)}
    {display.group === "capacity" && <ListSection title="四方式与中转能力"><Table rowKey={row => `${row.mode}:${row.resourceId}:${row.unit}:${row.window.from}`} scroll={{ x: "max-content" }} dataSource={value.capacities} pagination={{ pageSize: 10 }} columns={[
      { title: "方式", dataIndex: "mode", render: value => term(value) }, { title: "资源", dataIndex: "resourceId" }, { title: "单位", dataIndex: "unit" }, { title: "扣停用后额定能力", dataIndex: "supply", render: value => value ?? "待核" },
      { title: "确认占用", dataIndex: "occupied", render: value => value ?? "待核" }, { title: "利用率", dataIndex: "utilization", render: value => value === null ? "不计算" : `${value}%` },
      { title: "缺项", dataIndex: "missing", render: value => value.join("；") }
    ]} /></ListSection>}
    {display.group === "trips" && <ListSection title="共享趟次空载与实际消耗">
      <Alert type="info" title="空载率口径" description="全程空载趟次 ÷ 装载可核趟次；装载未齐项不计分母。来源不完整时，仅代表本报告已列趟次。" />
      <Table rowKey="mode" scroll={{ x: "max-content" }} dataSource={value.trips} pagination={false} columns={[
      { title: "运输方式", dataIndex: "mode", render: value => term(value) }, { title: "已列结束趟次", dataIndex: "finishedTrips" }, { title: "已列装载可核趟次", dataIndex: "verifiedLoadingTrips" },
      { title: "已列全程空载趟次", dataIndex: "emptyTrips" }, { title: "可核趟次空载率", dataIndex: "emptyTripRate", render: amount => amount === null ? "无可比数据" : `${amount}%` },
      { title: "已列装载未齐趟次", dataIndex: "unknownLoadingTrips" }, { title: "已列可核空驶里程", dataIndex: "knownEmptyDistanceKm", render: amount => amount === null ? "待核" : `${amount}公里` },
      { title: "原单位实际消耗", key: "consumption", render: (_, row) => row.consumption.map(value => `${value.quantity ?? "待核"} ${value.unit}`).join("；") },
      { title: "缺项", dataIndex: "missing", render: missing => missing.join("；") },
      { title: "原趟次", key: "references", render: (_, row) => row.references.map(reference => <Button key={reference.id} onClick={() => navigate(params.recordId ? "reporting-report-source" : "reporting-reference", { ...(params.recordId ? { reportId: params.recordId, reportEnterpriseId: params.enterpriseId } : {}), enterpriseId: reference.enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version })}>查看原趟次</Button>) }
    ]} /></ListSection>}
    {display.group === "modes" && <ListSection title="分段与中转周期报告"><Table rowKey="key" scroll={{ x: "max-content" }} dataSource={[...value.modeRows, ...value.transferRows]} pagination={{ pageSize: 10 }} columns={[
      { title: "原任务", dataIndex: "label", render: (label: string) => label.replace(/^(road|rail|water|air|transfer)(?=分段实际运输)/, mode => term(mode)) }, { title: "处理量", key: "value", render: (_, row) => row.value === null ? "待核" : `${row.value} ${row.unit}` },
      { title: "实际时点", dataIndex: "at", render: stamp => stamp ? time(stamp) : "—" }, { title: "时效、容量及消耗", key: "facts", render: (_, row) => row.facts.map(item => `${item.label}：${/方式|状态|类型/.test(item.label) ? term(item.value) : item.value ?? "待核"}`).join("；") }
    ]} /></ListSection>}
    {display.group === "performance" && <ListSection title="司机与承运商绩效"><Table rowKey={row => `${row.enterpriseId}:${row.subjectKind}:${row.subjectId}`} scroll={{ x: "max-content" }} dataSource={value.performance} pagination={{ pageSize: 10 }} columns={[
      { title: "企业", dataIndex: "enterpriseId" }, { title: "对象", dataIndex: "subjectId" }, { title: "类型", dataIndex: "subjectKind", render: value => term(value) }, { title: "样本数", dataIndex: "sampleCount" },
      { title: "准时率", dataIndex: "onTimeRate", render: value => value === null ? "待核" : `${value}%` }, { title: "完成率", dataIndex: "completionRate", render: value => value === null ? "待核" : `${value}%` },
      { title: "已核安全事件", dataIndex: "confirmedSafetyEvents" }, { title: "已核货损", dataIndex: "confirmedDamageEvents" }, { title: "平均评价", dataIndex: "averageRating" },
      { title: "综合分", dataIndex: "weightedScore", render: value => value ?? "待核" }, { title: "权重与缺项", key: "weights", render: (_, row) => `${row.weights ? JSON.stringify(row.weights) : "尚未配置权重"} ${row.missing.join("；")}` }
    ]} /></ListSection>}
  </RecordDetailStack>;
}

/** 财务看板只展示本次查询或原报告里的金额和比例。分组定位只在本次有权读取的原组成中进行。 */
import { useState } from "react";
import { Alert, Button, ListSection, Table } from "@rental-os/platform-admin/core";
import { ContentTransition, DataTableStatus, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import type { ReportMetric, ReportOutput, ReportRow } from "../../src/reporting/contracts";
import { reportReferenceKey } from "../../src/reporting/receipts";
import { ReportingChart } from "./charts";
import { metricLabels, reportTime, sourceNames, useOpenMetricSource, useReportingNavigation } from "./shared";
import styles from "../list-ui.module.css";

const indicators = ["revenue", "receivables", "gross_margin", "net_profit", "revenue_share", "year_over_year", "taxes", "revenue_trend", "regional_revenue"] as const;
type Indicator = typeof indicators[number];
type Group = ReportOutput["aggregates"][number];
const money = (value: string | null) => value === null ? "待核" : value + " 元";

function basis(value: ReportOutput, metric: ReportMetric) {
  const { financial, financialBasis, query } = value;
  switch (metric.id) {
    case "gross_margin": return [
      { key: "revenue", label: "确认未税收入（分母）", value: money(financial.revenueNet) },
      { key: "cost", label: "同口径业务成本", value: money(financial.cost) },
      { key: "gross", label: "业务毛利（分子）", value: financialBasis ? money(financialBasis.grossProfit) : "原报告未分别留存" },
      { key: "estimated", label: "其中暂估成本", value: money(financial.estimatedCost) }
    ];
    case "year_over_year": return [
      { key: "current", label: "本期未税收入", value: money(financial.revenueNet) },
      { key: "prior", label: financialBasis?.samePeriodLastYear ? "上年同期未税收入" : "对比期未税收入",
        value: !query.comparison ? "未指定对比期间" : financialBasis ? money(financialBasis.comparisonRevenue) : "原报告未分别留存" },
      ...(query.comparison ? [{ key: "period", label: "对比期间", value: reportTime(query.comparison.from, query.timeZone) + " 至 "
        + reportTime(query.comparison.until, query.timeZone) + "（不含）", wide: true }] : [])
    ];
    case "taxes": return [
      { key: "paid", label: "确认实缴税费", value: metric.value === null ? "实缴资料待补" : money(metric.value) },
      { key: "invoice", label: "销项蓝红票税额净值", value: money(financial.invoiceTax) }
    ];
    case "revenue_share": return [{ key: "total", label: "所选范围未税收入", value: money(financial.revenueNet) }];
    default: return [];
  }
}

function MetricLinks({ value }: { value: ReportOutput }) {
  const { can, observer, navigate } = useReportingNavigation();
  if (value.scope.enterpriseIds.length !== 1 || value.scope.supervision || observer) return null;
  const [enterpriseId] = value.scope.enterpriseIds;
  return <>
    {can("settlements:read") && <>
      <Button onClick={() => navigate("workplace-charges", { enterpriseId })}>核对费用与收入</Button>
      <Button onClick={() => navigate("workplace-movements", { enterpriseId })}>核对收付与核销</Button>
      <Button onClick={() => navigate("workplace-costs", { enterpriseId })}>核对自营成本</Button>
    </>}
    {(can("settlements:read") || can("reporting:period")) &&
      <Button onClick={() => navigate("reporting-records", { enterpriseId, kind: "periods" })}>期间损益资料</Button>}
  </>;
}

function groupRows(metric: ReportMetric, group: Group) {
  const sources = new Set(group.references.map(reportReferenceKey));
  // 同笔收入可能在多个地区出现。按组内原引用和这笔分摊的归属共同定位。
  return metric.rows.filter(row => {
    if (!row.references.some(ref => sources.has(reportReferenceKey(ref)))) return false;
    if (group.key === "unassigned") return row.region === null;
    if (group.key.startsWith("region:")) return row.region === group.label;
    return true;
  });
}

function FinancialDetail({ value, metric }: { value: ReportOutput; metric: ReportMetric }) {
  const open = useOpenMetricSource();
  const [group, select] = useState<Group>();
  const groups = value.aggregates.filter(item => item.metricId === metric.id);
  const active = group && groups.includes(group) ? group : undefined;
  const rows = active ? groupRows(metric, active) : metric.rows;
  const share = metric.id === "revenue_share";
  const trend = metric.id === "revenue_trend";
  const grouping = share ? { customer: "客户", route: "线路", region: "归属地区" }[value.query.revenueShareBy ?? "customer"]
    : trend ? value.query.revenueInterval === "month" ? "业务月" : "业务日" : "地区";
  return <RecordDetailStack>
    <ListSection title={metric.label} extra={<MetricLinks value={value} />}>
      <RecordFacts items={[...basis(value, metric), { key: "basis", label: "核算口径", value: metric.timeBasis, wide: true }]} />
      {metric.missing.length > 0 && <Alert type="warning" title="核算提示" description={metric.missing.join("；")} />}
      <ReportingChart metric={metric} aggregates={value.aggregates} query={value.query} />
      {groups.length > 0 && <Table<Group> rowKey="key" dataSource={groups} pagination={{ pageSize: 10 }} scroll={{ x: "max-content" }} columns={[
        { title: grouping, dataIndex: "label" },
        ...(share && groups.some(row => row.revenueNet !== undefined) ? [{ title: "未税收入", key: "net", render: (_: unknown, row: Group) => money(row.revenueNet ?? null) }] : []),
        { title: share ? "占比" : "未税收入", key: "amount", render: (_, row) => row.value === null ? "待核" : row.value + " " + row.unit },
        { title: "组成条数", dataIndex: "samples" },
        { title: "核对", key: "detail", render: (_, row) => row.references.length ? <Button onClick={() => select(row)}>查看该组明细</Button> : "仅汇总" }
      ]} />}
    </ListSection>
    <ListSection title={active ? grouping + " · " + active.label : "组成明细"} extra={active ? <Button onClick={() => select(undefined)}>全部明细</Button> : undefined}>
      {rows.length === 0 ? <Alert type="info" title={value.scope.supervision ? "当前范围没有可查阅的原始明细" : "本次报告未列组成记录"} /> :
        <Table<ReportRow> rowKey="key" dataSource={rows} pagination={{ pageSize: 10 }} scroll={{ x: "max-content" }} columns={[
          { title: "原记录", dataIndex: "label" },
          { title: "原值", key: "value", render: (_, row) => row.value === null ? "待核" : row.value + " " + row.unit },
          { title: "时间", dataIndex: "at", render: at => at ? reportTime(at, value.query.timeZone) : "待核" },
          { title: "地区", dataIndex: "region", render: region => region ?? "—" },
          { title: "依据", key: "facts", render: (_, row) => row.facts.map(fact => fact.label + " " + (fact.value ?? "待核")).join("；") || "—" },
          { title: "核对来源", key: "source", render: (_, row) => row.references.map(ref =>
            <Button key={reportReferenceKey(ref)} onClick={() => open(metric.id, ref)}>查看{sourceNames[ref.kind]}</Button>) }
        ]} />}
    </ListSection>
  </RecordDetailStack>;
}

export function FinancialDashboard({ value }: { value: ReportOutput }) {
  const [selected, select] = useState<Indicator>("revenue");
  const metrics = new Map(value.metrics.map(metric => [metric.id, metric]));
  const active = metrics.get(selected);
  return <RecordDetailStack>
    <div className={styles.overviewGrid} role="group" aria-label="财务指标">
      {indicators.map(id => {
        const metric = metrics.get(id);
        const unknown = id === "year_over_year" ? "无可比数据" : id === "taxes" ? "实缴资料待补" : "待核";
        return <button type="button" key={id} className={styles.kpiCard} data-active={selected === id || undefined}
          aria-pressed={selected === id} disabled={!metric} onClick={() => select(id)}>
          <span className={styles.kpiLabel}>{metricLabels[id]}
            {metric && metric.status !== "ready" && <DataTableStatus variant="soft" tone="warning">{metric.status === "unavailable" ? "未接入" : "待核"}</DataTableStatus>}
          </span>
          <strong className={styles.kpiValue}>{metric ? metric.value ?? unknown : "原报告未列"}
            {metric?.value != null && <span className={styles.kpiUnit}>{metric.unit === "CNY" ? "元" : metric.unit}</span>}
          </strong>
          <span className={styles.kpiMeta}>{id === "taxes" ? "销项票税净额 " + money(value.financial.invoiceTax) : metric?.timeBasis}</span>
        </button>;
      })}
    </div>
    <ContentTransition value={selected}>{active && <FinancialDetail key={selected} value={value} metric={active} />}</ContentTransition>
  </RecordDetailStack>;
}

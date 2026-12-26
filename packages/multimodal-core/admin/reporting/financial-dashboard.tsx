/** 财务看板只展示本次查询或原报告里的金额和比例。分组定位只在本次有权读取的原组成中进行。 */
import { useState } from "react";
import { Alert, Button, ListSection, Select, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { ContentTransition, DataTableStatus, ListFilterItem, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import type { ReportMetric, ReportOutput, ReportRow } from "../../src/reporting/contracts";
import { reportReferenceKey } from "../../src/reporting/receipts";
import { ReportingChart } from "./charts";
import { columnRole, RowAction, RowActions, ShortCode } from "../list-ui";
import { useMultimodalListState } from "../transport-resources/shared";
import { metricLabels, reportTime, sourceNames, useOpenMetricSource, useReportingNavigation } from "./shared";
import styles from "../list-ui.module.css";

const indicators = ["revenue", "receivables", "gross_margin", "net_profit", "revenue_share", "year_over_year", "taxes", "revenue_trend", "regional_revenue"] as const;
type Indicator = typeof indicators[number];
type Group = ReportOutput["aggregates"][number];
const money = (value: string | null) => value === null ? "待核" : value + " 元";

function unavailableAmount(value: ReportOutput, id: Indicator) {
  if (id === "year_over_year") return "无可比数据";
  if (id === "gross_margin" && value.financial.cost === null) return "成本待齐";
  if ((id === "net_profit" || id === "taxes") && Object.keys(value.query.filter).length) return "仅整期可查";
  return id === "taxes" ? "实缴资料待补" : "待核";
}

function basis(value: ReportOutput, metric: ReportMetric) {
  const { financial, financialBasis, query } = value;
  switch (metric.id) {
    case "receivables": return value.receivables ? [
      { key: "open", label: "正待收合计", value: money(value.receivables.outstanding) },
      { key: "excess", label: "应退或待分配", value: money(value.receivables.excess) },
      { key: "advance", label: "未分配预收", value: money(value.receivables.advance) },
      { key: "draft", label: "未确认费用（含税）", value: money(value.receivables.draft) },
      { key: "time", label: "数据截止", value: reportTime(query.cutoff, query.timeZone) + " · " + query.timeZone },
      { key: "net", label: "待收净额", value: money(financial.receivableGross) },
      { key: "scope", label: "分列口径", wide: true, value: "待收净额为正待收减应退或待分配。预收和草稿单列，预收账面余额含在途退款和用途占用。" }
    ] : [{ key: "legacy", label: "分列金额", value: "原报告未分别留存" }];
    case "gross_margin": return [
      { key: "revenue", label: "确认未税收入（分母）", value: money(financial.revenueNet) },
      { key: "cost", label: "同口径业务成本", value: money(financial.cost) },
      { key: "gross", label: "业务毛利（分子）", value: financialBasis ? money(financialBasis.grossProfit) : "原报告未分别留存" },
      { key: "estimated", label: "其中暂估成本", value: money(financial.estimatedCost) },
      ...(financialBasis?.costPeriod ? [{ key: "review", label: "期间核对", value: "整期已核齐，仅列筛选范围的原分摊金额", wide: true }] : [])
    ];
    case "net_profit": return [
      { key: "revenue", label: "账内未税收入", value: money(financial.revenueNet) },
      { key: "cost", label: "账内业务成本", value: money(financial.cost) },
      { key: "gross", label: "业务毛利", value: financialBasis ? money(financialBasis.grossProfit) : "原报告未分别留存" },
      { key: "profit", label: "完整期间净利润", value: metric.value === null ? unavailableAmount(value, "net_profit") : money(metric.value) }
    ];
    case "year_over_year": return [
      { key: "current", label: "本期未税收入", value: money(financial.revenueNet) },
      { key: "prior", label: financialBasis?.samePeriodLastYear ? "上年同期未税收入" : "对比期未税收入",
        value: !query.comparison ? "未指定对比期间" : financialBasis ? money(financialBasis.comparisonRevenue) : "原报告未分别留存" },
      ...(query.comparison ? [{ key: "period", label: "对比期间", value: reportTime(query.comparison.from, query.timeZone) + " 至 "
        + reportTime(query.comparison.until, query.timeZone) + "（不含）", wide: true }] : [])
    ];
    case "taxes": return [
      { key: "paid", label: "确认实缴税费", value: metric.value === null ? unavailableAmount(value, "taxes") : money(metric.value) },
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

const receivableCategories = { outstanding: "待收", excess: "应退或待分配", settled: "已清", advance: "未分配预收", draft: "未确认费用" };
type Category = keyof typeof receivableCategories;
type ReceivableFilters = { customer?: string; category?: Category; statement?: string };

// 只记住同一份报告的选择。回到页面后，候选项仍取自重新核权的明细。
function useDashboardState<T>(value: ReportOutput, name: string, initial: T) {
  const { queryKey } = useCoreRequest();
  const { params } = useReportingNavigation();
  return useMultimodalListState([...queryKey, params.enterpriseId, params.recordId, value.generatedAt], name, initial);
}

function ReceivableRows({ value, metric }: { value: ReportOutput; metric: ReportMetric }) {
  const open = useOpenMetricSource();
  const { can, observer, navigate } = useReportingNavigation();
  const canOpenParty = !observer && !value.scope.supervision && can("parties:read");
  const [filters, apply] = useDashboardState<ReceivableFilters>(value, "receivable-filters", {});
  const rows = [...metric.rows, ...(value.receivables?.separateRows ?? [])];
  const customers = new Set(rows.flatMap(row => row.receivable ? [row.receivable.counterpartyId] : []));
  const customer = filters.customer && customers.has(filters.customer) ? filters.customer : undefined;
  const category = filters.category;
  const filtered = rows.filter(row => (!customer || row.receivable?.counterpartyId === customer) && (!category || row.receivable?.category === category));
  const bills = new Map(filtered.flatMap(row => row.references.filter(ref => ref.kind === "statement").map(ref => [reportReferenceKey(ref), ref.id] as const)));
  const statement = filters.statement && bills.has(filters.statement) ? filters.statement : undefined;
  const selected = statement ? filtered.filter(row => row.references.some(ref => reportReferenceKey(ref) === statement)) : filtered;
  if (!rows.length) return <Alert type="info" title="当前范围没有可查阅的待收、预收或未确认费用明细" />;
  return <ListSection title="按客户和账单核对明细" controls={<>
    <ListFilterItem label="往来方" width="selectWide" active={Boolean(customer)}>
      <Select aria-label="按客户或往来方核对" allowClear showSearch={{ optionFilterProp: "label" }} placeholder="全部客户或往来方" value={customer}
        onChange={id => apply({ customer: id, category })} options={Array.from(customers, id => ({ value: id, label: id }))} />
    </ListFilterItem>
    <ListFilterItem label="类别" width="selectWide" active={Boolean(category)}>
      <Select aria-label="按收款类别核对" allowClear placeholder="全部类别" value={category}
        onChange={key => apply({ customer, category: key })} options={Object.entries(receivableCategories).map(([key, label]) => ({ value: key, label }))} />
    </ListFilterItem>
    {bills.size > 0 && <ListFilterItem label="原账单" width="selectWide" active={Boolean(statement)}>
      <Select aria-label="按原账单核对" allowClear showSearch={{ optionFilterProp: "label" }} placeholder="全部账单" value={statement}
        onChange={key => apply({ customer, category, statement: key })} options={Array.from(bills, ([key, label]) => ({ value: key, label }))} />
    </ListFilterItem>}
  </>}>
    <Table<ReportRow> rowKey={row => row.references[0].enterpriseId + ":" + row.key} dataSource={selected} pagination={{ pageSize: 10 }} columns={[
      { title: "原记录", dataIndex: "label", ...columnRole.primary(140) },
      { title: "客户或往来方", key: "party", ...columnRole.code(), render: (_, row) => {
        const partyId = row.receivable?.counterpartyId;
        const code = <ShortCode value={partyId} />;
        if (!partyId || !canOpenParty) return code;
        return <RowAction onClick={() => navigate("party-detail", { enterpriseId: row.references[0].enterpriseId, partyId })}>{code}</RowAction>;
      } },
      { title: "类别", key: "category", ...columnRole.status(), render: (_, row) => row.receivable ? receivableCategories[row.receivable.category] : "待核" },
      { title: "账面金额", key: "value", ...columnRole.money(), render: (_, row) => money(row.value) },
      { title: "核对依据", key: "facts", ...columnRole.text(220), render: (_, row) => {
        const time = row.receivable?.category === "advance" ? "核实" : row.receivable?.category === "draft" ? "登记" : "到期";
        const facts = row.facts.map(fact => fact.label + " " + (fact.value ?? "待核"));
        if (row.at) facts.unshift(time + " " + reportTime(row.at, value.query.timeZone));
        return facts.join("；");
      } },
      { title: "核对来源", ...columnRole.actions(160), render: (_, row) => <RowActions>{row.references.map(ref =>
        <RowAction key={reportReferenceKey(ref)} onClick={() => open(metric.id, ref)}>查看{sourceNames[ref.kind]}{["statement", "allocation"].includes(ref.kind) ? " " + ref.id.slice(0, 8) : ""}</RowAction>
      )}</RowActions> }
    ]} />
  </ListSection>;
}

function FinancialDetail({ value, metric }: { value: ReportOutput; metric: ReportMetric }) {
  const open = useOpenMetricSource();
  const [group, select] = useState<Group>();
  const groups = value.aggregates.filter(item => item.metricId === metric.id);
  const active = group && groups.includes(group) ? group : undefined;
  const rows = active ? groupRows(metric, active) : metric.rows;
  const share = metric.id === "revenue_share";
  const breakdown = metric.id === "receivables" ? value.receivables : undefined;
  const trend = metric.id === "revenue_trend";
  const grouping = share ? { customer: "客户", route: "线路", region: "归属地区" }[value.query.revenueShareBy ?? "customer"]
    : trend ? value.query.revenueInterval === "month" ? "业务月" : "业务日" : "地区";
  return <RecordDetailStack>
    <ListSection title={metric.label} extra={<MetricLinks value={value} />}>
      <RecordFacts items={[...basis(value, metric), { key: "basis", label: "核算口径", value: metric.timeBasis, wide: true }]} />
      {metric.missing.length > 0 && <Alert type="warning" title="核算提示" description={metric.missing.join("；")} />}
      {breakdown && breakdown.missing.length > 0 && <Alert type="warning" title="分列资料待核" description={breakdown.missing.join("；")} />}
      <ReportingChart metric={metric} aggregates={value.aggregates} query={value.query} />
      {groups.length > 0 && <Table<Group> rowKey="key" dataSource={groups} pagination={{ pageSize: 10 }} scroll={{ x: "max-content" }} columns={[
        { title: grouping, dataIndex: "label" },
        ...(share && groups.some(row => row.revenueNet !== undefined) ? [{ title: "未税收入", key: "net", render: (_: unknown, row: Group) => money(row.revenueNet ?? null) }] : []),
        { title: share ? "占比" : "未税收入", key: "amount", render: (_, row) => row.value === null ? "待核" : row.value + " " + row.unit },
        { title: "组成条数", dataIndex: "samples" },
        { title: "核对", key: "detail", render: (_, row) => row.references.length ? <Button onClick={() => select(row)}>查看该组明细</Button> : "仅汇总" }
      ]} />}
    </ListSection>
    {breakdown ? <ReceivableRows key={value.generatedAt} value={value} metric={metric} /> :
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
    </ListSection>}
  </RecordDetailStack>;
}

export function FinancialDashboard({ value }: { value: ReportOutput }) {
  const [selected, select] = useDashboardState<Indicator>(value, "financial-indicator", "revenue");
  const metrics = new Map(value.metrics.map(metric => [metric.id, metric]));
  const active = metrics.get(selected);
  return <RecordDetailStack>
    <div className={styles.overviewGrid} role="group" aria-label="财务指标">
      {indicators.map(id => {
        const metric = metrics.get(id);
        return <button type="button" key={id} className={styles.kpiCard} data-active={selected === id || undefined}
          aria-pressed={selected === id} disabled={!metric} onClick={() => select(id)}>
          <span className={styles.kpiLabel}>{metricLabels[id]}
            {metric && metric.status !== "ready" && (metric.value !== null || metric.status === "unavailable") &&
              <DataTableStatus variant="soft" tone="warning">{metric.status === "unavailable" ? "未接入" : "待核"}</DataTableStatus>}
          </span>
          <strong className={styles.kpiValue}>{metric ? metric.value ?? unavailableAmount(value, id) : "原报告未列"}
            {metric?.value != null && <span className={styles.kpiUnit}>{metric.unit === "CNY" ? "元" : metric.unit}</span>}
          </strong>
          <span className={styles.kpiMeta}>{id === "taxes" ? "销项票税净额 " + money(value.financial.invoiceTax) : metric?.timeBasis}</span>
        </button>;
      })}
    </div>
    <ContentTransition value={selected}>{active && <FinancialDetail key={selected} value={value} metric={active} />}</ContentTransition>
  </RecordDetailStack>;
}

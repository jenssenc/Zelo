/** 原报表页的订单九项视图；粒度切换交回原查询，不在浏览器合并合同或计算金额。 */
import { Alert, Button, Select } from "@rental-os/platform-admin/core";
import { ListSection, RecordDetailStack, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { BarChart } from "@rental-os/platform-admin/native-ui";
import { useState } from "react";
import type { OrderDashboardAggregate, OrderDashboardMetric, OrderDashboardOutput, OrderDashboardRow, OrderDashboardSelection } from "../../src/reporting/order-dashboard/contracts";

type Props = { value: OrderDashboardOutput; busy?: boolean;
  onSelection?: (value: OrderDashboardSelection) => void;
  onOpen?: (target: OrderDashboardRow["target"]) => void };
const displayTime = (value: string | null) => value ?? "原时间缺失";
function Chart({ metric, rows, value }: { metric: OrderDashboardMetric; rows: OrderDashboardAggregate[]; value: OrderDashboardOutput }) {
  if (!rows.length) return null;
  const scale = metric.unit === "小时" ? 100n : 1n;
  const values = rows.map(row => {
    if (row.value === null || !/^\d+(\.\d{1,2})?$/.test(row.value)) return null;
    const [whole, fraction = ""] = row.value.split("."), amount = BigInt(whole) * scale + (scale === 100n ? BigInt(fraction.padEnd(2, "0")) : 0n);
    return amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
  });
  if (values.some(value => value === null)) return <Alert type="info" title="部分分组待核" description="以下保留原分组值及组成记录，不把未知数量绘成零。" />;
  return <BarChart label={metric.label} period={`${value.query.from} 至 ${value.query.until} · ${value.query.timeZone}`}
    data={rows.map((row, index) => ({ key: row.key, label: row.label, axisLabel: row.label, value: values[index]! }))}
    unit={metric.unit} averageLabel="原时长均值" valueLabel="原分组值" categoryLabel={metric.id === "region_ranking" ? "起运地区" : "业务日期"} showAverage={false}
    formatValue={amount => { const integer = BigInt(Math.round(amount)); return scale === 1n ? String(integer) : `${integer / scale}.${String(integer % scale).padStart(2, "0")}`; }} />;
}
function Records({ rows, onOpen }: { rows: OrderDashboardRow[]; onOpen?: Props["onOpen"] }) {
  return <Table rowKey="key" dataSource={rows} pagination={{ pageSize: 20, showSizeChanger: true }} columns={[
    { title: "原单号", dataIndex: "label" }, { title: "原值", key: "value", render: (_, row) => row.value === null ? "待核" : `${row.value} ${row.unit}` },
    { title: "指标发生时间", dataIndex: "at", render: displayTime },
    { title: "原范围与状态", key: "facts", render: (_, row) => <RecordFacts items={row.facts.map((fact, index) => ({ key: String(index), label: fact.label, value: fact.value ?? "待核" }))} /> },
    { title: "来源更新时间", dataIndex: "sourceUpdatedAt", render: displayTime },
    { title: "原记录", key: "open", render: (_, row) => <Button disabled={!onOpen} onClick={() => onOpen?.(row.target)}>查看同粒度详情</Button> }
  ]} />;
}
function Metric({ metric, value, onOpen }: { metric: OrderDashboardMetric; value: OrderDashboardOutput; onOpen?: Props["onOpen"] }) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const aggregates = value.aggregates.filter(group => group.metricId === metric.id), selected = aggregates.find(group => group.key === selectedKey);
  return <ListSection title={metric.label}>
    <RecordFacts items={[{ key: "total", label: "原指标值", value: metric.value === null ? "待核或无可比样本" : `${metric.value} ${metric.unit}` },
      { key: "basis", label: "时间与统计口径", value: metric.timeBasis }]} />
    {metric.id === "order_map" && <Alert type="info" title="授权起讫地区" description="当前使用同范围地区列表；不推定全国行业数据或缺失坐标。" />}
    {(metric.id === "region_ranking" ? ["province", "city"] : ["time"]).map(dimension => {
      const groups = aggregates.filter(group => group.dimension === dimension);
      return groups.length > 0 && <ListSection key={dimension} title={dimension === "province" ? "起运省份" : dimension === "city" ? "起运城市" : "同粒度趋势"}>
        <Chart metric={metric} rows={groups} value={value} />
        <Table rowKey="key" pagination={{ pageSize: 20 }} dataSource={groups} columns={[{ title: "分组", dataIndex: "label" },
          { title: "原值", dataIndex: "value", render: amount => amount ?? "待核" }, { title: "已知组成样本", dataIndex: "samples" },
          { title: "组成记录", key: "records", render: (_, group) => <Button onClick={() => setSelectedKey(group.key)}>查看该组明细</Button> }]} />
      </ListSection>;
    })}
    <ListSection title={selected ? `组成记录：${selected.label}` : "组成记录"}
      extra={selected ? <Button onClick={() => setSelectedKey(null)}>显示全部明细</Button> : undefined}>
      <Records rows={selected ? metric.rows.filter(row => selected.recordKeys.includes(row.key)) : metric.rows} onOpen={onOpen} />
    </ListSection>
  </ListSection>;
}
export function OrderDashboardView({ value, busy = false, onSelection, onOpen }: Props) {
  const selection = value.query.orders;
  return <RecordDetailStack>
    <ListSection title="订单统计口径">
      <RecordFacts items={[{ key: "granularity", label: "当前快照粒度", value: selection.granularity === "project" ? "联运项目" : "合同订单" },
        { key: "window", label: "半开统计期间", value: `${value.query.from} 至 ${value.query.until}` }, { key: "zone", label: "业务时区", value: value.query.timeZone },
        { key: "cutoff", label: "原数据截止", value: value.query.cutoff }, { key: "scope", label: "获权企业数", value: value.enterpriseIds.length }]} />
      <Select aria-label="订单统计粒度" value={selection.granularity} disabled={busy || !onSelection}
        options={[{ value: "project", label: "联运项目" }, { value: "contract", label: "合同订单" }]}
        onChange={granularity => onSelection?.({ ...selection, granularity })} />
      <Select aria-label="订单趋势分组" value={selection.interval} disabled={busy || !onSelection}
        options={[{ value: "day", label: "按业务日" }, { value: "week", label: "按业务周（周一起）" }]}
        onChange={interval => onSelection?.({ ...selection, interval })} />
    </ListSection>
    {value.missing.length > 0 && <Alert type="warning" title="部分原事实待核" description={value.missing.join("；")} />}
    {value.metrics.map(metric => <Metric key={`${metric.id}:${JSON.stringify(value.query)}`} metric={metric} value={value} onOpen={onOpen} />)}
    <ListSection title="未纳入时长的对象"><Records rows={value.durationExclusions} onOpen={onOpen} /></ListSection>
  </RecordDetailStack>;
}

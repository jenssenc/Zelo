/** 图表只投影Core已汇总的原值；绘图使用安全整数，不补未知值，原金额和下钻仍读同一快照。 */
import { useState } from "react";
import { Alert, Button } from "@rental-os/platform-admin/core";
import { DonutChart, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { BarChart } from "@rental-os/platform-admin/native-ui";
import type { ReportOutput, ReportMetric } from "../../src/reporting/contracts";
import { useReportingNavigation } from "./shared";

type Aggregate = ReportOutput["aggregates"][number];
const scaleFor = (unit: string) => unit === "吨" ? 6 : unit === "单" ? 0 : 2;
function chartValue(value: string | null, scale: number) {
  if (value === null || !/^(0|[1-9]\d*)(\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > scale && /[1-9]/.test(fraction.slice(scale))) return null;
  const integer = BigInt(whole) * 10n ** BigInt(scale) + BigInt(fraction.slice(0, scale).padEnd(scale, "0") || "0");
  return integer <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(integer) : null;
}
const formatValue = (scale: number) => (value: number) => {
  // 公共图表动画会传入中间帧；仅格式化绘图值，绝不回写业务金额。
  const integer = BigInt(Math.round(value)), base = 10n ** BigInt(scale);
  return scale ? `${integer / base}.${(integer % base).toString().padStart(scale, "0")}` : integer.toString();
};
function Distribution({ metric, rows, scale }: { metric: ReportMetric; rows: Aggregate[]; scale: number }) {
  const { navigate, params } = useReportingNavigation(), [active, setActive] = useState<string | null>(null);
  const selected = rows.find(row => row.key === active);
  return <RecordDetailStack>
    <DonutChart label={metric.status === "ready" ? metric.label : `${metric.label}（已列组成）`} data={rows.map(row => ({ key: row.key, label: row.label, value: chartValue(row.value, scale)! }))}
      unit={metric.unit} totalLabel="已列组成合计" otherLabel="其他组成" emptyLabel="已列组成均为零"
      formatValue={formatValue(scale)} legendAction="select" activeKey={active} onActiveChange={setActive} />
    {selected && <RecordDetailStack><RecordFacts items={[{ key: "selected", label: "选中组成", value: selected.label },
      { key: "amount", label: "已列组成汇总", value: `${selected.value} ${selected.unit}` }]} />
      {selected.references.map(reference => <Button key={`${reference.enterpriseId}:${reference.kind}:${reference.id}:${reference.version}`}
        onClick={() => navigate(params.recordId ? "reporting-report-source" : "reporting-reference", { ...(params.recordId ? { reportId: params.recordId, reportEnterpriseId: params.enterpriseId } : {}), enterpriseId: reference.enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version })}>查看原记录</Button>)}
    </RecordDetailStack>}
    {active === "__other" && <Alert type="info" title="其他组成" description="完整分组和每项原记录见下方汇总表。" />}
  </RecordDetailStack>;
}
export function ReportingChart({ metric, aggregates, query }: { metric: ReportMetric; aggregates: Aggregate[]; query: ReportOutput["query"] }) {
  const trend = ["duration_trend", "orders_trend", "revenue_trend"].includes(metric.id);
  if (!trend && !["region_ranking", "regional_weight", "regional_revenue", "revenue_share"].includes(metric.id)) return null;
  const rows = aggregates.filter(row => row.metricId === metric.id), scale = scaleFor(metric.unit);
  if (!rows.length) return null;
  const values = rows.map(row => chartValue(row.value, scale));
  if (values.some(value => value === null)) return <Alert type="info" title="按原值查看组成明细" description="部分组成未知、含负值或超出当前图表精度，已保留下方原值及来源。" />;
  if (values.reduce((total, value) => total + BigInt(value!), 0n) > BigInt(Number.MAX_SAFE_INTEGER)) return <Alert type="info" title="汇总超出图表安全精度" description="请查看下方精确原值与来源。" />;
  return trend ? <BarChart label={metric.status === "ready" ? metric.label : `${metric.label}（已列组成）`} period={`${query.from} 至 ${query.until} · ${query.timeZone}`}
    data={rows.map((row, index) => ({ key: row.key, label: row.label, axisLabel: row.label, value: values[index]! }))}
    unit={metric.unit} averageLabel="已列日期均值" valueLabel="已列日期汇总" categoryLabel="业务日期" showAverage={false} formatValue={formatValue(scale)} />
    : <Distribution key={`${metric.id}:${query.cutoff}:${JSON.stringify(query.filter)}`} metric={metric} rows={rows} scale={scale} />;
}

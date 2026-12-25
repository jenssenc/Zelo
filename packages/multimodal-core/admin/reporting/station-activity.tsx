/** 分段与站场共用原报告。筛选只对已获权的行生效，不重算原任务量和整组工时。 */
import { useState } from "react";
import { Alert, ListSection, Select, Table } from "@rental-os/platform-admin/core";
import { ListFilterItem } from "@rental-os/platform-admin/ui";
import type { ReportOutput, ReportReference, ReportRow } from "../../src/reporting/contracts";
import { columnRole, RowAction, RowActions, ShortCode } from "../list-ui";
import { modeLabels } from "../transport-resources/shared";
import { reportTime, sourceNames, useReportingNavigation } from "./shared";

function referenceLabel(reference: ReportReference, row: ReportRow) {
  if (reference.kind !== "transfer") return "查看" + sourceNames[reference.kind];
  if (reference.id.startsWith("stay:")) return "查看储位";
  if (reference.id.startsWith("handover:")) return "查看交接";
  if (!reference.id.startsWith("task:")) return "查看中转";
  if (row.references.length === 1) return "查看作业";
  return reference === row.references[0] ? "期初作业" : "期末作业";
}

function stationKey(station: NonNullable<ReportRow["station"]>) {
  return station.id + ":" + station.revision;
}

export function StationActivity({ report }: { report: ReportOutput }) {
  const { navigate, params } = useReportingNavigation();
  const [selected, setSelected] = useState<string>();
  const stations = new Map<string, string>();
  for (const { station } of report.transferRows) {
    if (station) stations.set(stationKey(station), station.title + " · 版本 " + station.revision + " · " + station.id.slice(-6));
  }
  const matches = ({ station }: Pick<ReportRow, "station">) => !selected || Boolean(station && stationKey(station) === selected);
  const rows = selected ? report.transferRows.filter(matches) : [...report.modeRows, ...report.transferRows];
  const groups = report.stationGroups?.filter(matches) ?? [];
  const time = (stamp: string) => reportTime(stamp, report.query.timeZone);
  const open = (reference: ReportReference) => navigate(params.recordId ? "reporting-report-source" : "reporting-reference", {
    ...(params.recordId ? { reportId: params.recordId, reportEnterpriseId: params.enterpriseId } : {}),
    enterpriseId: reference.enterpriseId, kind: reference.kind, recordId: reference.id, version: reference.version
  });
  if (!rows.length && report.scope.supervision && !stations.size) return <Alert type="info" title="当前范围没有可查阅的分段与中转明细" />;
  return <>
    <ListSection title="分段与中转明细" controls={stations.size > 0 && <ListFilterItem label="场站" width="selectWide" active={Boolean(selected)}>
      <Select aria-label="按场站版本筛选" showSearch={{ optionFilterProp: "label" }} allowClear placeholder="全部分段与场站" value={selected}
        onChange={setSelected} options={Array.from(stations, ([value, label]) => ({ value, label }))} />
    </ListFilterItem>}>
      <Table rowKey="key" dataSource={rows} pagination={{ pageSize: 10 }} columns={[
        { title: "原任务", key: "task", ...columnRole.primary(), render: (_, row) => row.station ? row.label + " · 版本 " + row.station.revision
          : row.label.replace(/^(road|rail|water|air)(?=分段实际运输)/, mode => modeLabels[mode as keyof typeof modeLabels]) },
        { title: "本期数量或时长", key: "quantity", ...columnRole.money(), render: (_, row) => row.value === null ? "待核" : row.value + " " + row.unit },
        { title: "实际时点", key: "time", ...columnRole.dateTime(), render: (_, row) => row.at ? time(row.at) : "—" },
        { title: "时效、容量及消耗", key: "facts", ...columnRole.text(280), render: (_, row) => row.facts.map(item =>
          item.label + " " + (item.value && item.label.endsWith("时间") ? time(item.value) : item.value ?? "待核")).join("；") },
        { title: "原记录", ...columnRole.actions(144), render: (_, row) => <RowActions>{row.references.map(reference =>
          <RowAction key={[reference.enterpriseId, reference.kind, reference.id, reference.version].join(":")} onClick={() => open(reference)}>
            {referenceLabel(reference, row)}
          </RowAction>)}</RowActions> }
      ]} />
    </ListSection>
    {groups.length > 0 && <ListSection title="场站作业绩效">
      <Alert type="info" title="按场站版本、工序和单位分别统计" description="计划按开始时间计数，完成与取消按实际发生时间计数。期末待办包含前期未结任务。作业工时扣除暂停，处理量只合计本期已登记的增量。" />
      <Table rowKey={group => [stationKey(group.station), group.process, group.unit].join(":")} dataSource={groups} pagination={{ pageSize: 10 }} columns={[
        { title: "场站", key: "station", ...columnRole.primary(), render: (_, group) => <>{group.station.title} · 版本 {group.station.revision} <ShortCode value={group.station.id} /></> },
        { title: "工序", dataIndex: "process", ...columnRole.compact() },
        { title: "每小时能力", key: "capacity", ...columnRole.money(), render: (_, group) => group.perHour + " " + group.unit },
        { title: "已登记处理量", key: "quantity", ...columnRole.money(), render: (_, group) => group.handled === null ? "待核" : group.handled + " " + group.unit },
        { title: "未报量任务", dataIndex: "unreported", ...columnRole.compact() },
        { title: "工时（小时）", dataIndex: "workingHours", ...columnRole.money() },
        { title: "计划", dataIndex: "planned", ...columnRole.compact() },
        { title: "已完成", dataIndex: "finished", ...columnRole.compact() },
        { title: "期末待办", dataIndex: "pending", ...columnRole.compact() },
        { title: "已取消", dataIndex: "cancelled", ...columnRole.compact() },
        { title: "超窗", dataIndex: "overruns", ...columnRole.compact() }
      ]} />
    </ListSection>}
  </>;
}

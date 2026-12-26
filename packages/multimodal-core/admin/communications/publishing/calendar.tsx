/** 网格只展开服务端核定的计划与原投递。浏览器仅做上海自然日的排版和前后翻页。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CoreList, useCoreRequest } from "@rental-os/platform-admin/core";
import { Button, DataTableText, ListSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { effectiveReportSubscriptionFilter, parseReportVersionPage, ReportVersionQuery, reportFilterText, type ReportCalendarEntry,
  type ReportCalendarSlot, type ReportSubscription } from "../../../src/communications/publishing/contracts";
import { RowAction, RowActions, StatusPill, columnRole, shortAt, shortDate } from "../../list-ui";
import { periods, reportKinds, usePublishingNavigation } from "./shared";

export type ReportView = "list" | "week" | "month";
export const todayInShanghai = () => shortDate(new Date().toISOString());
const day = 86_400_000;
const isoDate = (time: number) => new Date(time).toISOString().slice(0, 10);
const midnight = (date: string) => new Date(date + "T00:00:00+08:00").toISOString();
const monday = (time: number) => time - (new Date(time).getUTCDay() + 6) % 7 * day;

export function reportGrid(view: ReportView, focus: string) {
  if (view === "list") return;
  const selected = Date.parse(focus), current = new Date(selected);
  const month = (offset: number) => Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + offset, 1);
  const start = monday(view === "month" ? month(0) : selected);
  const end = view === "month" ? monday(month(1) - day) + 7 * day : start + 7 * day;
  const dates = Array.from({ length: (end - start) / day }, (_, i) => isoDate(start + i * day));
  return { view, dates, params: { from: midnight(dates[0]), until: midnight(isoDate(end)) },
    move: (delta: number) => isoDate(view === "month" ? month(delta) : selected + delta * 7 * day) };
}

type DayEntry = { subscription: ReportCalendarEntry; slot: ReportCalendarSlot };
export function ReportDates({ grid, rows, focus, select, names }: {
  grid: NonNullable<ReturnType<typeof reportGrid>>; rows: ReportCalendarEntry[]; focus: string;
  select: (date: string) => void; names: Map<string, string>;
}) {
  const { can, navigate } = usePublishingNavigation();
  const days = new Map<string, DayEntry[]>();
  for (const subscription of rows) {
    for (const slot of subscription.slots ?? []) {
      const date = shortDate(slot.cutoff);
      const events = days.get(date) ?? [];
      events.push({ subscription, slot });
      days.set(date, events);
    }
  }
  const entries = days.get(focus) ?? [], unit = grid.view === "month" ? "月" : "周";
  const today = todayInShanghai();
  return <>
    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <Button size="small" onClick={() => select(grid.move(-1))}>上{unit}</Button>
      <Button size="small" onClick={() => select(today)}>今天</Button>
      <Button size="small" onClick={() => select(grid.move(1))}>下{unit}</Button>
      <strong>{grid.dates[0]} 至 {grid.dates[grid.dates.length - 1]}</strong>
      <span>按数据截止日 · 上海时间</span>
    </div>
    <div aria-label="报告截止日历" role="group" style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 4, textAlign: "center" }}>
      {Array.from("一二三四五六日", label => <span key={label}>周{label}</span>)}
      {grid.dates.map(date => {
        const count = days.get(date)?.length ?? 0;
        const label = date.endsWith("-01") ? Number(date.slice(5, 7)) + "/1" : Number(date.slice(-2));
        return <Button key={date} type={date === focus ? "primary" : count ? "default" : "text"}
          aria-label={date + "，" + count + " 项"} aria-pressed={date === focus} aria-current={date === today ? "date" : undefined}
          onClick={() => select(date)}>{label}{count > 0 && <strong> · {count}</strong>}</Button>;
      })}
    </div>
    <ListSection title={focus + " · " + entries.length + " 项"}>
      <Table<DayEntry> dataSource={entries} caption="当日计划与原投递" rowKey={item => item.subscription.id + item.slot.cutoff}
        pagination={{ pageSize: 10 }} columns={[
          { title: "报告", key: "report", ...columnRole.primary(118), render: (_, { subscription, slot }) => <DataTableText
            primary={reportKinds[(slot.delivery?.criteria ?? subscription.criteria).kind]}
            secondary={"第 " + (slot.delivery?.subscriptionRevision ?? subscription.revision) + " 版"} /> },
          { title: "范围", key: "scope", ...columnRole.primary(168), render: (_, { subscription, slot }) => {
            const criteria = slot.delivery?.criteria ?? subscription.criteria;
            return <DataTableText primary={names.get(criteria.enterpriseId) ?? criteria.enterpriseId} secondary={reportFilterText(effectiveReportSubscriptionFilter(criteria))} />;
          } },
          { title: "统计粒度", key: "period", ...columnRole.compact(), render: (_, { subscription, slot }) => periods[(slot.delivery?.criteria ?? subscription.criteria).period] },
          { title: "截止", key: "cutoff", ...columnRole.dateTime(), render: (_, { slot }) => shortAt(slot.cutoff) },
          { title: "站内投递", key: "delivery", ...columnRole.status(), render: (_, { slot }) => <StatusPill tone={slot.delivery ? "success" : slot.due ? "warning" : "neutral"}>
            {slot.delivery ? "已送达" : slot.due ? "到期待核" : "计划中"}</StatusPill> },
          { title: "操作", ...columnRole.actions(160), render: (_, { subscription, slot }) => <RowActions>
            <RowAction onClick={() => navigate("report-subscription-detail", { recordId: subscription.id })}>查看订阅</RowAction>
            {slot.delivery && can("reporting:read") && <RowAction onClick={() => navigate("reporting-report", {
              enterpriseId: subscription.criteria.enterpriseId, recordId: slot.delivery!.reportId })}>打开原报告</RowAction>}
          </RowActions> }
        ]} />
    </ListSection>
  </>;
}

export function ReportVersionHistory({ subscription, disabled }: { subscription: ReportSubscription; disabled: boolean }) {
  const { request, queryKey } = useCoreRequest();
  const [opened, setOpened] = useState(false), [offset, setOffset] = useState(0), [limit, setLimit] = useState(10);
  const [selected, setSelected] = useState<number>();
  const key = [...queryKey, "report-versions", subscription.id, subscription.revision, offset, limit];
  const query = useQuery({ queryKey: key, enabled: opened && !disabled, gcTime: 0, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const params = ReportVersionQuery.parse({ currentRevision: subscription.revision, offset, limit });
      const page = await request('/report-subscriptions/' + subscription.id + '/versions', { params, signal });
      return parseReportVersionPage(subscription, page, params);
    } });
  const page = disabled || query.isPlaceholderData || query.isFetching || query.isError ? undefined : query.data;
  const original = page?.rows.find(row => row.revision === selected);
  const states = { draft: "保存草稿", active: "确认启用", paused: "暂停订阅" };
  return <ListSection title="历次订阅设置" extra={<Button disabled={disabled} onClick={() => setOpened(!opened)}>{opened ? "收起版本" : "查看订阅版本"}</Button>}>
    {opened && !disabled && <CoreList<ReportSubscription> query={{ ...query, data: page, isPending: query.isPending || query.isFetching }} queryKey={key} rowKey="revision"
      pagination={{ offset, limit, onChange: (start, size) => { setOffset(start); setLimit(size); setSelected(undefined); } }} columns={[
        { title: "版本", key: "version", render: (_, row) => "第 " + row.revision + " 版" },
        { title: "报告", key: "kind", render: (_, row) => <DataTableText primary={reportKinds[row.criteria.kind]} secondary={periods[row.criteria.period]} /> },
        { title: "原操作", key: "state", render: (_, row) => states[row.state] },
        { title: "记录时间", key: "at", render: (_, row) => shortAt(row.updatedAt) },
        { title: "操作", key: "view", render: (_, row) => <Button onClick={() => setSelected(row.revision)}>查看设置</Button> }
      ]} />}
    {opened && original && <RecordFacts items={[
      { key: "version", label: "当时版本", value: "第 " + original.revision + " 版" },
      { key: "filter", label: "原筛选", value: reportFilterText(effectiveReportSubscriptionFilter(original.criteria)) },
      { key: "period", label: "计划周期", value: periods[original.criteria.period] + " · " + original.criteria.timeZone },
      { key: "job", label: "关联规则版本", value: original.job?.revision ?? "尚未发布" },
      { key: "op", label: "原操作号", value: original.operationId }
    ]} />}
  </ListSection>;
}

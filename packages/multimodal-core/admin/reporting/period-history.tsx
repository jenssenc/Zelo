/** 已确认期间按独立编号串联。关联报告只查看原快照，版本差异只比较已保存的两份资料。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { Alert, Button, ListSection, Pagination, QueryState, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { PeriodDataSchema, PeriodPage, ReportPage, sameReportReference, type PeriodData, type ReportReference } from "../../src/reporting/contracts";
import { assertReportSnapshotScope, reportSnapshotReferences } from "../../src/reporting/receipts";
import { columnRole, shortAt, ShortCode } from "../list-ui";
import { periodCategoryLabels, reportPath, reportTime, useReportingNavigation } from "./shared";

const readPolicy = { gcTime: 0, retry: false, refetchOnMount: "always", refetchOnWindowFocus: false, meta: { liveRefresh: false } } as const;

export function usePeriodHistory(period?: PeriodData) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const anchor = period?.state === "confirmed" ? period.id : period?.replacesId;
  return useQuery({ ...readPolicy, enabled: !!anchor,
    queryKey: [...queryKey, "period-history", period?.enterpriseId, period?.id, period?.revision],
    queryFn: async ({ signal }) => {
      if (!period || !anchor) throw new Error("请先读取原期间资料");
      const { enterpriseId, tenantId, replacesId } = period;
      const previous = replacesId ? PeriodDataSchema.parse(await request(reportPath(enterpriseId, "periods/" + replacesId), { signal })) : undefined;
      if (previous && (previous.id !== replacesId || previous.id === period.id || previous.enterpriseId !== enterpriseId || previous.tenantId !== tenantId
        || previous.state !== "confirmed" || !previous.confirmedAt)) throw new Error("无法核实被替代的原确认版本");
      const next = PeriodPage.parse(await request(reportPath(enterpriseId, "periods"), {
        params: { state: "confirmed", replacesId: anchor, offset: 0, limit: 1 }, signal
      }));
      const successor = next.rows[0];
      if (!session.isCurrent("multimodal") || session.data?.tenantId !== tenantId || next.total !== next.rows.length || next.total > 1
        || successor && (successor.tenantId !== tenantId || successor.enterpriseId !== enterpriseId || successor.replacesId !== anchor
          || successor.id === anchor || successor.state !== "confirmed" || !successor.confirmedAt))
        throw new Error("期间更正关系已变化，请重新核对");
      return { previous, successor };
    } });
}

type Item = PeriodData["items"][number];
function changes(previous: PeriodData, saved: PeriodData) {
  const before = new Map(previous.items.map(item => [item.sourceReference, item]));
  const after = new Map(saved.items.map(item => [item.sourceReference, item]));
  const rows = [];
  for (const source of new Set([...before.keys(), ...after.keys()])) {
    const left = before.get(source), right = after.get(source);
    if (!left || !right || left.category !== right.category || left.amount !== right.amount
      || left.coreExclusionConfirmed !== right.coreExclusionConfirmed || left.evidence !== right.evidence)
      rows.push({ source, left, right });
  }
  return rows;
}

function itemText(item?: Item) {
  if (!item) return "无此项";
  const amount = item.amount === null ? "金额未知" : item.amount + " 元";
  return [periodCategoryLabels[item.category], amount, item.coreExclusionConfirmed ? "已排重" : "待排重", item.evidence].join(" · ");
}

function PeriodReports({ period }: { period: PeriodData }) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { navigate } = useReportingNavigation();
  const [current, setCurrent] = useState(1), limit = 5;
  const { enterpriseId, tenantId, id, revision } = period;
  const query = useQuery({ ...readPolicy, queryKey: [...queryKey, "period-reports", enterpriseId, id, revision, current],
    queryFn: async ({ signal }) => {
      const page = ReportPage.parse(await request(reportPath(enterpriseId, "reports"), { params: { periodId: id, offset: (current - 1) * limit, limit }, signal }));
      if (!session.isCurrent("multimodal") || session.data?.tenantId !== tenantId) throw new Error("请重新核实企业范围");
      const reference: ReportReference = { enterpriseId, id, kind: "period", version: String(revision) };
      for (const report of page.rows) {
        assertReportSnapshotScope(report, tenantId, enterpriseId);
        if (!reportSnapshotReferences(report).some(ref => sameReportReference(ref, reference))) throw new Error("报告未引用该期间版本");
      }
      return page;
    } });
  const page = query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined;
  return <ListSection title={"引用期间 " + id.slice(0, 8) + " 第 " + revision + " 版的报告"}>
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {page && <Table rowKey="id" dataSource={page.rows} pagination={false} locale={{ emptyText: "当前范围暂无引用该版本的周期报告" }} columns={[
        { title: "报告名称", dataIndex: "title", ...columnRole.primary(200) },
        { title: "报告版本", ...columnRole.compact(98), render: (_, row) => "第 " + row.revision + " 版" },
        { title: "数据截止", ...columnRole.dateTime(166), render: (_, row) => reportTime(row.query.cutoff, row.query.timeZone) },
        { title: "生成时间", ...columnRole.dateTime(166), render: (_, row) => shortAt(row.output.generatedAt) },
        { title: "操作", ...columnRole.actions(108), render: (_, row) => <Button onClick={() => navigate("reporting-report", { enterpriseId, recordId: row.id })}>查看原报告</Button> }
      ]} />}
      {page && (current > 1 || page.total > limit) && <Pagination current={current} pageSize={limit} total={page.total} showSizeChanger={false} onChange={setCurrent} />}
    </QueryState>
  </ListSection>;
}

export function PeriodHistory({ period, history }: { period: PeriodData; history: ReturnType<typeof usePeriodHistory> }) {
  const { navigate } = useReportingNavigation(), [selected, setSelected] = useState<string>();
  const ready = history.isSuccess && history.isFetchedAfterMount && history.fetchStatus === "idle" && !history.isPlaceholderData;
  const { previous, successor } = ready ? history.data : {};
  const open = (row: PeriodData) => navigate("reporting-period", { enterpriseId: row.enterpriseId, recordId: row.id });
  const source = [period, previous].find(row => row?.id === selected && row?.state === "confirmed");
  const reportAction = (row: PeriodData, label: string) => <Button onClick={() => setSelected(selected === row.id ? undefined : row.id)}>
    {selected === row.id ? "收起关联报告" : label}</Button>;
  if (period.state === "draft" && !period.replacesId) return null;
  return <QueryState loading={history.isPending || history.isFetching} error={history.error} onRetry={() => history.refetch({ throwOnError: true })}>
    {ready && <>
      <ListSection title="期间版本与关联报告"><RecordFacts items={[
        { key: "current", label: "当前资料", value: <ShortCode value={period.id} /> },
        { key: "revision", label: "保存版本", value: "第 " + period.revision + " 版" },
        ...(period.state === "confirmed" ? [{ key: "reports", label: "引用本版", value: reportAction(period, "查看本版报告") }] : []),
        ...(previous ? [
          { key: "previous", label: "被替代的原件", value: <Button onClick={() => open(previous)}>查看原期间 {previous.id.slice(0, 8)}</Button> },
          { key: "impact", label: "引用原件", value: reportAction(previous, "查看原期间报告") }
        ] : []),
        ...(successor ? [{ key: "successor", label: "已确认的更正", value: <Button onClick={() => open(successor)}>查看后续期间 {successor.id.slice(0, 8)}</Button> }] : [])
      ]} /></ListSection>
      {successor && <Alert type="info" title="原期间已被替代，后续更正请从已确认的新版本办理" />}
      {source && <PeriodReports key={source.id} period={source} />}
      {previous && <ListSection title="已保存的来源差异"><Table rowKey="source" dataSource={changes(previous, period)} pagination={{ pageSize: 5 }}
        locale={{ emptyText: "两版补充明细一致" }} columns={[
          { title: "来源凭据", dataIndex: "source", ...columnRole.primary(156) },
          { title: "原确认版", ...columnRole.text(248), render: (_, row) => itemText(row.left) },
          { title: period.state === "draft" ? "当前草稿" : "更正确认版", ...columnRole.text(248), render: (_, row) => itemText(row.right) }
        ]} /></ListSection>}
    </>}
  </QueryState>;
}

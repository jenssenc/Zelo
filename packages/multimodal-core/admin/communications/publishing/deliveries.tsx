/** 本人订阅回查原报告与站内投递；期间、筛选和摘要沿原结果，不重新生成报告或另存消息。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Dayjs } from "dayjs";
import { CoreList, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, Button, DataTableStatus, DataTableText, DatePicker, ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { parseReportDeliveryPage, parseReportDeliveryQuery, reportFilterText, reportSummaryText, type PublishingReceipt, type ReportDeliverySubscription } from "../../../src/communications/publishing/contracts";
import { at, usePublishingNavigation } from "./shared";

export function ReportSubscriptionDeliveries({ subscription, disabled = false, onBusyChange }: {
  subscription: ReportDeliverySubscription; disabled?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = usePublishingNavigation();
  const [opened, setOpened] = useState(false), [offset, setOffset] = useState(0), [limit, setLimit] = useState(10);
  const [from, setFrom] = useState<Dayjs>(), [until, setUntil] = useState<Dayjs>(), [selectedOperation, setSelectedOperation] = useState<string>();
  const key = [...queryKey, "report-subscription-deliveries", subscription.id, subscription.revision, offset, limit, from?.toISOString(), until?.toISOString()];
  const query = useQuery({ queryKey: key, enabled: opened && !disabled, refetchOnWindowFocus: false, queryFn: async ({ signal }) => {
    const params = parseReportDeliveryQuery({ subscriptionRevision: subscription.revision, offset, limit, from: from?.toISOString(), until: until?.toISOString() });
    return parseReportDeliveryPage(subscription, await request(`/report-subscriptions/${subscription.id}/deliveries`, { params, signal }), params);
  } });
  useEffect(() => { onBusyChange?.(query.isFetching); }, [onBusyChange, query.isFetching]);
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);
  const reload = async () => {
    if (disabled) throw new Error("订阅或原操作正在办理，请稍后读取原投递");
    setOpened(true);
    const result = await query.refetch({ throwOnError: true });
    if (!result.data) throw new Error("尚未取得原报告投递结果");
    return result.data;
  };
  const page = !disabled && !query.error && !query.isFetching ? query.data : undefined;
  const selected = page?.rows.find(value => value.operationId === selectedOperation), report = selected?.communications.report;
  return <ListSection title="已生成报告与原投递" extra={<ActionButton key={JSON.stringify(key)} label={opened ? "重新读取原投递" : "查看已生成报告"}
    successLabel="已读取原投递结果" variant="secondary" intent="refresh" disabled={disabled} pending={query.isFetching} onAction={reload} />}>
    {opened && !disabled && <CoreList<PublishingReceipt> query={{ ...query, data: page, isPending: query.isPending || query.isFetching && !page }} queryKey={key} rowKey="operationId"
      controls={<><DatePicker showTime value={from} placeholder="报告截止起点" onChange={value => { setFrom(value ?? undefined); setOffset(0); setSelectedOperation(undefined); }} />
        <DatePicker showTime value={until} placeholder="报告截止终点" onChange={value => { setUntil(value ?? undefined); setOffset(0); setSelectedOperation(undefined); }} /></>}
      pagination={{ offset, limit, onChange: (nextOffset, nextLimit) => { setOffset(nextOffset); setLimit(nextLimit); setSelectedOperation(undefined); } }}
      columns={[
        { title: "原报告", key: "report", render: (_, value) => <DataTableText primary={value.communications.report!.title}
          secondary={`${at(value.communications.report!.query.from)} 至 ${at(value.communications.report!.query.until)}`} /> },
        { title: "数据截止", key: "cutoff", render: (_, value) => at(value.communications.report!.query.cutoff) },
        { title: "实际状态", key: "state", render: () => <DataTableStatus variant="soft" tone="success">站内接收已记录</DataTableStatus> },
        { title: "操作", key: "view", render: (_, value) => <Button disabled={query.isFetching} onClick={() => setSelectedOperation(value.operationId)}>查看原结果</Button> }
      ]} />}
    {selected && report && <ListSection title="原报告与投递依据" extra={<Button disabled={!can("reporting:read")} onClick={() =>
      navigate("reporting-report", { enterpriseId: report.enterpriseId, recordId: report.source.id })}>打开原报告</Button>}><RecordFacts items={[
      { key: "title", label: "报告", value: report.title }, { key: "summary", label: "原摘要", value: reportSummaryText(report) },
      { key: "subscription", label: "生成时订阅版本", value: `第 ${selected.communications.revision} 版` },
      { key: "period", label: "报告期间", value: `${at(report.query.from)} 至 ${at(report.query.until)}（结束时点不含）` },
      { key: "cutoff", label: "数据截止", value: `${at(report.query.cutoff)} · ${report.query.timeZone}` },
      { key: "filter", label: "原查询筛选", value: reportFilterText(report.query.filter) },
      { key: "report", label: "原报告引用", value: `${report.source.id} · 版本 ${report.source.revision}` },
      { key: "source", label: "原来源版本", value: report.sourceVersion },
      { key: "operation", label: "原投递操作", value: selected.operationId },
      { key: "state", label: "实际接收", value: "本人站内接收记录已写入；外部渠道未接入" }
    ]} /></ListSection>}
  </ListSection>;
}

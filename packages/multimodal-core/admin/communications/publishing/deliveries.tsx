/** 本人订阅回查原报告与站内投递。重送复用原收件行，期间、筛选和摘要沿生成时的快照。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Dayjs } from "dayjs";
import { Alert, CoreList, QueryState, UnsavedChangesGuard, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, Button, ConfirmAction, DataTableStatus, DataTableText, DatePicker, ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { CommunicationReceipt, CommunicationReceiptLookup, ReportInbox, ReportRedeliveryQuery, parseReportRedeliveryPage, type ReportRedeliveryRow } from "../../../src/communications/contracts";
import { parseReportDeliveryPage, parseReportDeliveryQuery, reportFilterText, reportSummaryText, type PublishingReceipt, type ReportDeliverySubscription } from "../../../src/communications/publishing/contracts";
import { transportOperationFailure, useMultimodalOriginalOperation } from "../../transport-resources/operation";
import { at, usePublishingNavigation } from "./shared";

const inboxStates = { unread: "未读", read: "已读", archived: "已归档", cleared: "已个人清空" };

function ReportRedeliveryHistory({ inbox }: { inbox: ReportInbox }) {
  const { request, queryKey } = useCoreRequest();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(10);
  const key = [...queryKey, "report-redeliveries", inbox.deliveryOperationId, inbox.messageId, inbox.revision, offset, limit];
  const query = useQuery({ queryKey: key, gcTime: 0, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const params = ReportRedeliveryQuery.parse({ offset, limit, currentRevision: inbox.revision });
    const page = await request(`/report-deliveries/${inbox.deliveryOperationId}/redeliveries`, { params, signal });
    return parseReportRedeliveryPage(inbox, params, page);
  } });
  const data = query.isSuccess && !query.isFetching && !query.isPlaceholderData ? query.data : undefined;
  return <ListSection title="历次重送收据">
    <CoreList<ReportRedeliveryRow> query={{ ...query, data }} queryKey={key} rowKey="operationId"
      pagination={{ offset, limit, onChange: (nextOffset, nextLimit) => { setOffset(nextOffset); setLimit(nextLimit); } }} columns={[
        { title: "重送前接收时间", key: "before", render: (_, row) => at(row.previousReceivedAt) },
        { title: "重送后接收时间", key: "after", render: (_, row) => at(row.receivedAt) },
        { title: "收件版本", key: "revision", render: (_, row) => row.revision },
        { title: "重送操作号", key: "operation", render: (_, row) => <DataTableText primary={row.operationId} /> }
      ]} />
  </ListSection>;
}

function ReportInboxActions({ deliveryId, reportId, onPending }: {
  deliveryId: string; reportId: string; onPending: (value: boolean) => void;
}) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = usePublishingNavigation();
  const [showHistory, setShowHistory] = useState(false);
  const path = `/report-deliveries/${deliveryId}`;
  const query = useQuery({ queryKey: [...queryKey, "report-inbox", deliveryId, reportId], gcTime: 0, meta: { liveRefresh: false },
    refetchOnMount: "always", refetchOnWindowFocus: false, queryFn: async ({ signal }) => {
      const inbox = ReportInbox.parse(await request(`${path}/inbox`, { signal }));
      if (inbox.deliveryOperationId !== deliveryId || inbox.reportId !== reportId) throw new Error("收件记录与所选报告不符");
      return inbox;
    } });
  const current = query.isSuccess && !query.isPlaceholderData && !query.isFetching ? query.data : undefined;
  const operation = useMultimodalOriginalOperation<CommunicationReceipt>({ module: "report-redelivery", sharedPageScope: "report-deliveries",
    receipt(input) {
      const receipt = CommunicationReceipt.parse(input), value = receipt.communications;
      if (value.kind !== "messages" || value.action !== "report.redelivered" || value.actorAudience !== "operator"
        || value.redelivery?.reportId !== reportId || value.redelivery.deliveryOperationId !== deliveryId
        || value.targets.length !== 1 || value.targets[0].id !== value.id || value.targets[0].revision !== value.revision
        || current && value.id !== current.messageId) throw new Error("重送收据与所选原件不符，请按原号核对");
      return receipt;
    },
    lookup: input => CommunicationReceiptLookup.parse(input),
    identity: receipt => ({ id: receipt.communications.redelivery!.deliveryOperationId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId })
  }, deliveryId, null);
  const pending = operation.unknown || operation.busy;
  useEffect(() => { onPending(pending); }, [onPending, pending]);
  useEffect(() => () => onPending(false), [onPending]);
  const receipt = operation.receipt, result = receipt?.communications.redelivery;
  const refresh = async () => {
    const response = await query.refetch({ throwOnError: true });
    if (operation.ready && !pending) operation.prepareNext();
    return response;
  };
  const resend = async () => {
    if (!current) throw new Error("请先刷新接收状态");
    try {
      await operation.execute(`${path}/redeliver`, { reportId, messageId: current.messageId, expectedRevision: current.revision });
      setShowHistory(true);
    } finally {
      // 失败也须重核当前权限和收件修订。读取状态不能解除未决的原操作号。
      await query.refetch();
    }
  };
  return <ListSection title="本人站内消息" extra={<>
    <ActionButton label="刷新接收状态" variant="secondary" intent="refresh" disabled={pending} pending={query.isFetching} onAction={refresh} />
    {current && current.state !== "cleared" && <Button disabled={pending} onClick={() => navigate("message-detail", { recordId: current.messageId })}>查看原消息</Button>}
    {current && <Button disabled={pending} onClick={() => setShowHistory(!showHistory)}>{showHistory ? "收起重送记录" : "查看重送记录"}</Button>}
    {operation.unknown && <ActionButton label="核对原重送" pending={operation.busy} onAction={async () => {
      try { await operation.reconcile(); setShowHistory(true); }
      finally { await query.refetch(); }
    }} />}
    {current && can("messages:manage") && !operation.unknown && !receipt && <ConfirmAction key={current.revision} tone="neutral"
      label="重送原件" prompt="移回收件箱并标为未读？" doneLabel="已重送至本人站内消息"
      disabled={!operation.ready || operation.busy || Boolean(operation.failure)} onConfirm={resend} />}
  </>}>
    {pending && <UnsavedChangesGuard dirty busy={operation.busy} />}
    {operation.unknown && <Alert type="warning" title="重送结果待核对" description={`请按原操作 ${operation.operationId} 核对。`} />}
    {Boolean(operation.failure) && <Alert type="error" title="重送未核实" description={transportOperationFailure(operation.failure)} />}
    {current && receipt && result && <Alert type="success" title="原件已重送至本人站内消息" description={`${at(result.receivedAt)} · 操作号 ${receipt.operationId}`} />}
    <QueryState loading={query.isFetching} hasData={Boolean(current)} error={query.error} onRetry={refresh}>
      {current && <RecordFacts items={[
        { key: "state", label: "收件状态", value: inboxStates[current.state] },
        { key: "received", label: "最近接收", value: at(current.receivedAt) }
      ]} />}
    </QueryState>
    {current && showHistory && !pending && <ReportRedeliveryHistory key={current.revision} inbox={current} />}
  </ListSection>;
}

export function ReportSubscriptionDeliveries({ subscription, disabled = false, onBusyChange }: {
  subscription: ReportDeliverySubscription; disabled?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = usePublishingNavigation();
  const [opened, setOpened] = useState(false), [offset, setOffset] = useState(0), [limit, setLimit] = useState(10);
  const [redeliveryPending, setRedeliveryPending] = useState(false);
  const [from, setFrom] = useState<Dayjs>(), [until, setUntil] = useState<Dayjs>(), [selectedOperation, setSelectedOperation] = useState<string>();
  const key = [...queryKey, "report-subscription-deliveries", subscription.id, subscription.revision, offset, limit, from?.toISOString(), until?.toISOString()];
  const query = useQuery({ queryKey: key, enabled: opened && !disabled, meta: { liveRefresh: false }, gcTime: 0, refetchOnWindowFocus: false, queryFn: async ({ signal }) => {
    const params = parseReportDeliveryQuery({ subscriptionRevision: subscription.revision, offset, limit, from: from?.toISOString(), until: until?.toISOString() });
    return parseReportDeliveryPage(subscription, await request(`/report-subscriptions/${subscription.id}/deliveries`, { params, signal }), params);
  } });
  useEffect(() => { onBusyChange?.(query.isFetching || redeliveryPending); }, [onBusyChange, query.isFetching, redeliveryPending]);
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);
  const reload = async () => {
    if (disabled || redeliveryPending) throw new Error("订阅或原操作正在办理，请稍后读取原投递");
    setOpened(true);
    const result = await query.refetch({ throwOnError: true });
    if (!result.data) throw new Error("尚未取得原报告投递结果");
    return result.data;
  };
  const page = !disabled && !query.error && !query.isFetching && !query.isPlaceholderData ? query.data : undefined;
  const selected = page?.rows.find(value => value.operationId === selectedOperation), report = selected?.communications.report;
  return <ListSection title="已生成报告与原投递" extra={<ActionButton key={JSON.stringify(key)} label={opened ? "重新读取原投递" : "查看已生成报告"}
    successLabel="已读取原投递结果" variant="secondary" intent="refresh" disabled={disabled || redeliveryPending} pending={query.isFetching} onAction={reload} />}>
    {opened && !disabled && <div inert={redeliveryPending}><CoreList<PublishingReceipt> query={{ ...query, data: page, isPending: query.isPending || query.isFetching && !page }} queryKey={key} rowKey="operationId"
      controls={<><DatePicker showTime value={from} placeholder="报告截止起点" onChange={value => { setFrom(value ?? undefined); setOffset(0); setSelectedOperation(undefined); }} />
        <DatePicker showTime value={until} placeholder="报告截止终点" onChange={value => { setUntil(value ?? undefined); setOffset(0); setSelectedOperation(undefined); }} /></>}
      pagination={{ offset, limit, onChange: (nextOffset, nextLimit) => { setOffset(nextOffset); setLimit(nextLimit); setSelectedOperation(undefined); } }}
      columns={[
        { title: "原报告", key: "report", render: (_, value) => <DataTableText primary={value.communications.report!.title}
          secondary={`${at(value.communications.report!.query.from)} 至 ${at(value.communications.report!.query.until)}`} /> },
        { title: "数据截止", key: "cutoff", render: (_, value) => at(value.communications.report!.query.cutoff) },
        { title: "实际状态", key: "state", render: () => <DataTableStatus variant="soft" tone="success">站内接收已记录</DataTableStatus> },
        { title: "操作", key: "view", render: (_, value) => <Button disabled={query.isFetching} onClick={() => setSelectedOperation(value.operationId)}>查看原结果</Button> }
      ]} /></div>}
    {selected && report && <ListSection title="原报告与投递依据" extra={<Button disabled={redeliveryPending || !can("reporting:read")} onClick={() =>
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
    ]} />
      <ReportInboxActions key={selected.operationId} deliveryId={selected.operationId} reportId={report.source.id} onPending={setRedeliveryPending} />
    </ListSection>}
  </ListSection>;
}

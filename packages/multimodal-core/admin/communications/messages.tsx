import { useEffect, useRef, useState, type Key } from "react";
import dayjs from "dayjs";
import { AppliedListSearch, useMultimodalListState } from "../transport-resources/shared";
import { useQuery } from "@tanstack/react-query";
import { Button, CorePage, DataTableText, QueryState, Select, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, ListFilterItem, ActionButton, ListSection, RecordDetailLayout, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { ShortCode, columnRole, MultimodalList, RowAction, RowActions, shortAt, StatusPill, TabularText } from "../list-ui";
import { Message, MessagePage, MessageTopic } from "../../src/communications/contracts";
import { MessageSubscriptionsView } from "../../src/communications/http";
import { smsDeliveryAction } from "./delivery";
import { OriginalEventWorkItems } from "./work-items";
import { at, CommunicationFeedback, destination, options, permit, topicLabels, useCommunicationNavigation, useCommunicationOperation } from "./shared";
const isPeriodicReport = (message: Message) => message.source.kind === "report" && message.category === "periodic_report";
const messageCategory = (message: Message) => isPeriodicReport(message) ? "周期报告" : topicLabels[message.topic];

export function MessagesPage() {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = useCommunicationNavigation();
  const manage = can("messages:manage");
  const initial = { offset: 0, limit: 20, state: "inbox", topic: undefined as string | undefined, search: "",
    from: undefined as string | undefined, until: undefined as string | undefined };
  const [filters, setFilters] = useMultimodalListState(queryKey, "inbox", initial);
  const { offset, limit, state, topic, search, from, until } = filters;
  const [selected, setSelected] = useState<Key[]>([]);
  const [reset, setReset] = useState(0);
  const apply = (values: Partial<typeof initial>) => {
    setSelected([]); setFilters({ ...filters, offset: 0, ...values });
  };
  const key = [...queryKey, "messages", filters], operation = useCommunicationOperation();
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    MessagePage.parse(await request("/message-pages", { params: filters, signal })) });
  const disabled = !manage || !query.isSuccess || query.isPlaceholderData || query.isFetching || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const chosen = (query.data?.rows ?? []).filter(row => selected.includes(row.id));
  const change = async (action: string) => {
    const items = (query.data?.rows ?? []).filter(row => selected.includes(row.id)).map(row => ({ id: row.id, expectedRevision: row.revision }));
    if (!items.length || items.length !== selected.length || disabled) throw new Error("请重新选择当前页可办理消息");
    const changed = chosen.filter(row => action === "read" ? !row.readAt : action === "unread" ? !!row.readAt : true);
    if (!changed.length) throw new Error("所选消息状态已变化，请刷新");
    return operation.execute("/messages/state", { action, items: changed.map(row => ({ id: row.id, expectedRevision: row.revision })) });
  };
  const refresh = async () => { const result = await query.refetch({ throwOnError: true }); if (!operation.unknown) operation.prepareNext(); setSelected([]); return result; };
  const actions: CoreAdminPageAction<unknown>[] = [
    { id: "subscriptions", kind: "navigate", label: "订阅设置", to: destination("message-subscriptions"), slot: "tools" },
    { id: "refresh", kind: "command", label: "刷新", intent: "refresh", slot: "tools", execute: refresh }
  ];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", execute: operation.reconcile });
  if (manage && selected.length) for (const [action, label] of Object.entries({
    ...(chosen.some(row => !row.readAt) ? { read: "标为已读" } : {}),
    ...(chosen.some(row => row.readAt) ? { unread: "标为未读" } : {}),
    ...(state === "archived" ? { restore: "移回收件箱" } : { archive: "归档" }), clear: "个人清空"
  }))
    actions.push({ id: action, kind: "command", label, permissions: permit("messages:manage"), disabled, execute: () => change(action),
      ...(action === "clear" ? { confirmation: "清空所选消息？这只改变你的消息可见状态，原业务记录仍保留。" } : {}) });
  return <CorePage actions={actions}><CommunicationFeedback operation={operation} /><MultimodalList<Message> query={query} queryKey={key} rowKey="id" caption="业务消息"
    pagination={{ offset, limit, onChange: (next, size) => apply({offset: next, limit: size}) }}
    rowSelection={manage ? { selectedRowKeys: selected, onChange: keys => setSelected(keys), getCheckboxProps: () => ({ disabled }) } : undefined}
    controls={<><AppliedListSearch key={reset} label="搜索消息标题" placeholder="搜索消息标题" value={search} onApply={value => apply({search: value})} />
      <ListFilterItem label="消息状态" active={state !== "inbox"}><Select value={state} aria-label="消息状态" options={options({ inbox: "收件箱", unread: "未读", archived: "已归档" })} onChange={value => apply({state:value})} /></ListFilterItem>
      <ListFilterItem label="业务类型" active={!!topic}><Select value={topic} aria-label="业务类型" allowClear placeholder="全部类别" options={options(topicLabels)} onChange={value => apply({topic:value})} /></ListFilterItem>
      <ListFilterItem label="接收日期" active={!!from}><DatePicker.RangePicker placeholder={["接收开始日期","接收截止日期"]}
        value={from && until ? [dayjs(from),dayjs(until)] : null} onChange={dates => apply({from:dates?.[0]?.startOf("day").toISOString(),until:dates?.[1]?.endOf("day").toISOString()})} /></ListFilterItem>
      {!!(search || topic || state !== "inbox" || from) && <Button type="text" data-list-filter-reset onClick={() => { setReset(n=>n+1); apply({...initial,limit}); }}>清除筛选</Button>}</>}
    columns={[{ title: "消息", key: "title", ...columnRole.primary(260), render: (_, row) => <DataTableText primary={row.title} secondary={row.text ? (row.text.length > 64 ? `${row.text.slice(0, 64)}…` : row.text) : undefined} /> },
      { title: "业务类型", key: "topic", ...columnRole.compact(112), render: (_, row) => messageCategory(row) },
      { title: "原业务编号", key: "source", ...columnRole.code(160), render: (_, row) => <ShortCode value={row.source.id} /> },
      { title: "接收时间", dataIndex: "receivedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
      { title: "阅读状态", key: "state", ...columnRole.status(92), render: (_, row) => <StatusPill tone={row.readAt ? "neutral" : "info"}>{row.readAt ? "已读" : "未读"}</StatusPill> },
      { title: "发生时间", dataIndex: "occurredAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
      { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("message-detail", { recordId: row.id })}>查看消息</RowAction></RowActions> }]} /></CorePage>;
}
export function MessageDetailPage() {
  const { params, navigate, can } = useCommunicationNavigation(), { request, queryKey } = useCoreRequest(), operation = useCommunicationOperation(params.recordId);
  const attempted = useRef<string | undefined>(undefined), key = JSON.stringify([queryKey, params.recordId]);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "message-detail", params.recordId], gcTime: 0, refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const message = Message.parse(await request(`/messages/${params.recordId}`, { signal }));
      if (message.id !== params.recordId) throw new Error("消息与所选收件记录不符，请重新读取");
      return message;
    } });
  const value = query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined;
  const markRead = async () => {
    if (!value || value.readAt) return;
    await operation.execute("/messages/state", { action: "read", items: [{ id: value.id, expectedRevision: value.revision }] });
    await query.refetch({ throwOnError: true });
  };
  useEffect(() => {
    if (!value || value.readAt || !can("messages:manage") || !operation.ready || operation.busy || operation.unknown || operation.receipt || operation.failure || attempted.current === key) return;
    attempted.current = key;
    // 只在第一次成功读取后标记；失败由原操作反馈，unknown保留原键，不自动重发。
    void markRead().catch(() => undefined);
  }, [value, key, operation.ready, operation.busy, operation.unknown, operation.receipt, operation.failure]);
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回消息", slot: "navigation", to: destination("messages") },
    { id: "refresh", kind: "command", label: "刷新", intent: "refresh", execute: () => query.refetch({ throwOnError: true }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", execute: async () => { await operation.reconcile(); await query.refetch({ throwOnError: true }); } });
  else if (value && !value.readAt && operation.failure && !operation.receipt) actions.push({ id: "read", kind: "command", label: "标为已读", permissions: permit("messages:manage"), disabled: operation.busy, execute: markRead });
  if (can("support:read") && value?.source.kind === "support") actions.push({ id: "source", kind: "navigate", label: "查看原工单", to: destination("support-detail", { recordId: value.source.id }) });
  if (value?.source.kind === "invoice_request_split" && value.enterpriseId) actions.push({
      id: "invoice-split-source", kind: "navigate", label: "原开票申请与子申请", permissions: permit("invoices:read"),
      to: destination("invoice-request-splits", { enterpriseId: value.enterpriseId, requestId: value.source.id })
    });
  if (value?.source.kind === "supervision_case" && value.enterpriseId && can("reporting:read")) {
    actions.push({ id: "supervision-case", kind: "navigate", label: "查看原监管事项", permissions: permit("reporting:read"),
      to: destination("reporting-governance", { enterpriseId: value.enterpriseId, kind: "supervision-cases", recordId: value.source.id }) });
  }
  if (value && isPeriodicReport(value)) {
    if (value.state === "available" && value.enterpriseId && can("reporting:read")) {
      actions.push({ id: "report", kind: "navigate", label: "打开原报告", permissions: permit("reporting:read"),
        to: destination("reporting-report", { enterpriseId: value.enterpriseId, recordId: value.source.id }) });
    }
  } else if (value && value.topic !== "supervision") actions.push(smsDeliveryAction(value.eventId));
  return <RecordDetailLayout title={value?.title ?? "消息详情"} onBack={() => navigate("messages")} header={<CorePage actions={actions}>{null}</CorePage>}>
    <CommunicationFeedback operation={operation} /><QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {value && <RecordFacts items={[{ key: "topic", label: "类别", value: messageCategory(value) }, { key: "occurred", label: "业务发生", value: at(value.occurredAt) },
        { key: "received", label: "接收时间", value: at(value.receivedAt) }, { key: "read", label: "阅读状态", value: value.readAt ? `已读 · ${at(value.readAt)}` : "未读" },
        ...(value.state ? [{ key: "publication", label: "内容状态", value: { available: "当前有效", withdrawn: "已撤回", expired: "已到期" }[value.state] }] : []),
        ...(value.text ? [{ key: "text", label: "通知内容", value: value.text }] : []),
        ...(value.importance ? [{ key: "importance", label: "重要程度", value: value.importance === "important" ? "重要" : "普通" }] : []),
        { key: "source", label: "原业务编号", value: value.source.id }, { key: "revision", label: "原业务版本", value: value.source.revision }]} />}
    </QueryState>
    {value && !query.isFetching && <OriginalEventWorkItems origin={{ kind: "message", recordId: value.id, revision: value.revision }}
      disabled={operation.busy || operation.unknown} />}
  </RecordDetailLayout>;
}
export function SubscriptionsPage() {
  const { can } = useCommunicationNavigation();
  const manage = can("messages:manage");
  const { request, queryKey } = useCoreRequest(), operation = useCommunicationOperation();
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "message-subscriptions"], queryFn: async ({ signal }) => MessageSubscriptionsView.parse(await request("/message-subscriptions", { signal })) });
  const rows = MessageTopic.options.map(topic => ({ topic, value: query.data?.rows.find(value => value.topic === topic) }));
  const refresh = async () => { await query.refetch({ throwOnError: true }); if (!operation.unknown) operation.prepareNext(); };
  return <CorePage actions={[{ id: "back", kind: "navigate", label: "返回消息", to: destination("messages"), slot: "navigation" },
    { id: "refresh", kind: "command", label: "刷新", intent: "refresh", execute: refresh },
    ...(operation.unknown ? [{ id: "reconcile", kind: "command" as const, label: "核对原提交", execute: operation.reconcile }] : [])]}>
    <CommunicationFeedback operation={operation} />
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}><ListSection title="站内事件订阅"><Table rowKey="topic" dataSource={rows} pagination={false} columns={[
      { title: "事件", dataIndex: "topic", ...columnRole.primary(200), render: value => topicLabels[value as MessageTopic] },
      { title: "订阅状态", key: "state", ...columnRole.status(148), render: (_, row) => {
        const enabled = row.value ? row.value.enabled : row.topic !== "news";
        const label = row.value ? (row.value.enabled ? "已订阅" : "已停用") : (row.topic === "news" ? "未订阅" : "默认接收");
        return <StatusPill tone={enabled ? "success" : "neutral"}>{label}</StatusPill>;
      } },
      { title: "最近调整", key: "updated", ...columnRole.dateTime(148), render: (_, row) => row.value ? shortAt(row.value.updatedAt) : "—" },
      ...(manage ? [{ title: "操作", ...columnRole.actions(104), render: (_: unknown, row: typeof rows[number]) => <ActionButton variant="secondary" label={row.value ? row.value.enabled ? "停用" : "订阅" : row.topic === "news" ? "订阅" : "停用"}
        disabled={!query.data || query.isFetching || Boolean(query.error) || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt)}
        onAction={async () => { const enabled = row.value ? !row.value.enabled : row.topic === "news"; return operation.execute("/message-subscriptions", { topic: row.topic, expectedRevision: row.value?.revision ?? 0, enabled, channels: enabled ? ["in_app"] : [] }); }} /> }] : [])
    ]} /></ListSection></QueryState>
    <ListSection title="通知渠道"><Table rowKey="id" dataSource={query.data?.channels ?? []} pagination={false} columns={[
      { title: "渠道", dataIndex: "id", ...columnRole.primary(200), render: value => ({ in_app: "站内", sms: "短信", email: "邮件", app_push: "App推送" })[value as string] },
      { title: "状态", dataIndex: "status", ...columnRole.status(112), render: value => <StatusPill tone={value === "available" ? "success" : "neutral"}>{value === "available" ? "可用" : "未接入"}</StatusPill> }
    ]} /></ListSection>
  </CorePage>;
}

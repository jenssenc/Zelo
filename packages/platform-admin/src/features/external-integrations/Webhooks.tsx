/** Webhook配置、运输和业务回执分别呈现；unknown只提供原结果查询，不给重复业务执行按钮。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, GitBranch, Plus } from "lucide-react";
import { WebhookConnectionDefinitionSchema, webhookEventSource, type WebhookConnectionDefinition, type WebhookSubscription } from "@rental-os/core-contracts/external-webhooks";
import type { WebhookOverview, WebhookDeliverySummary, WebhookReceiptSummary } from "@rental-os/platform-contracts/external-webhooks";
import { ActionButton, Alert, Button, ConfirmAction, DataTableStatus, DataTableText, Drawer, EmptyScene, Form, FormSection, Input, RecordFacts, SaveButton, Segmented, Select, Table, useCompactList, type DataTableStatusTone } from "../../components/ui";
import { QueryState } from "../../shell";
import { useAdminRuntime } from "../../runtime";
import { UnsavedChangesGuard } from "../../components/UnsavedChangesGuard";
import { type WebhookRow, useExternalIntegrationsApi } from "./client";
import { CommandError, EditorBack, NumericField, OnceSecret, Pager, useExternalCommand, useExternalText } from "./shared";
import styles from "./ExternalIntegrations.module.css";

type HookForm = Omit<WebhookConnectionDefinition, "connectorId" | "connectorVersion" | "subscriptions"> & {
  connector: string; subscriptions: { event: string; fields: string[] }[] };
const eventKey = (event: WebhookSubscription) => `${webhookEventSource(event)}:${event.type}:${event.version}`;
function WebhookEditor({ row, overview, onSaved, onClose }: { row?: WebhookRow; overview: WebhookOverview<WebhookConnectionDefinition>;
  onSaved(secret: { id: string; value: string }): Promise<void>; onClose(): void }) {
  const text = useExternalText(), api = useExternalIntegrationsApi(), command = useExternalCommand();
  const [form] = Form.useForm<HookForm>(), [dirty, setDirty] = useState(false);
  const direction = Form.useWatch("direction", form) ?? row?.definition.direction ?? "outbound", selected = Form.useWatch("connector", form);
  const connector = overview.connectors.find(value => `${value.id}:${value.version}` === selected), events = connector?.events ?? [];
  const d = row?.definition;
  const initial: Partial<HookForm> = { ...d, connector: d ? `${d.connectorId}:${d.connectorVersion}` : undefined,
    direction: d?.direction ?? "outbound", maxAttempts: d?.maxAttempts ?? 3, backoffSeconds: d?.backoffSeconds ?? 30,
    lifetimeSeconds: d?.lifetimeSeconds ?? 86400, subscriptions: d?.subscriptions.map(event => ({ event: eventKey(event), fields: event.fields })) ?? [] };
  const save = (values: HookForm) => command.run(() => {
    const selectedConnector = overview.connectors.find(value => `${value.id}:${value.version}` === values.connector);
    const definition = WebhookConnectionDefinitionSchema.parse({ name: values.name, serviceId: values.serviceId,
      connectorId: selectedConnector?.id, connectorVersion: selectedConnector?.version, direction: values.direction,
      target: values.direction === "outbound" ? values.target : null, sourceConnectionId: values.direction === "inbound" ? values.sourceConnectionId : null,
      sourceVersion: values.direction === "inbound" ? values.sourceVersion : null,
      maxAttempts: values.maxAttempts, backoffSeconds: values.backoffSeconds, lifetimeSeconds: values.lifetimeSeconds,
      subscriptions: values.direction === "inbound" ? [] : values.subscriptions.map(selection => {
        const event = selectedConnector?.events.find(value => eventKey(value) === selection.event);
        return { ...event, fields: selection.fields ?? [] };
      }) });
    return api.saveWebhook(definition, row);
  }, async result => { setDirty(false); await onSaved({ id: result.signingKey.id, value: result.signingKey.secret }); });
  return <div className={styles.stack}><UnsavedChangesGuard dirty={dirty} busy={command.busy} /><CommandError value={command.error} />
    <p className={styles.note}>{text("保存产生新版本并停用连接。旧积压保留原目标，启用前请完成接收方的密钥配置。", "Saving creates a disabled version. Existing backlog retains its original target. Configure the recipient's signing key before enabling.")}</p>
    <Form name="external-webhook" form={form} layout="vertical" initialValues={initial} disabled={command.locked}
      onValuesChange={() => setDirty(true)} onFinish={values => { void save(values).catch(() => undefined); }} scrollToFirstError>
      <div className={styles.grid}><Form.Item name="name" label={text("连接名称", "Connection name")} rules={[{ required: true }]}><Input maxLength={100} /></Form.Item>
        <Form.Item name="direction" label={text("方向", "Direction")}><Select disabled={Boolean(row)} options={[{ value: "outbound", label: text("发送事件", "Send events") }, { value: "inbound", label: text("接收事件", "Receive events") }]}
          onChange={() => form.setFieldsValue({ connector: undefined, subscriptions: [] })} /></Form.Item>
        <Form.Item name="serviceId" label={text("服务身份编号", "Service identity ID")} rules={[{ required: true }]}
          extra={text("须是本租户有效服务身份，其范围仍由Core逐次核验。", "Use an active tenant service identity. The Core rechecks its scope for each operation.")}><Input maxLength={36} /></Form.Item>
        <Form.Item name="connector" label={text("已装配连接器", "Installed connector")} rules={[{ required: true }]}><Select
          options={overview.connectors.filter(value => value[direction]).map(value => ({ value: `${value.id}:${value.version}`, label: `${value.id} v${value.version}` }))}
          onChange={() => form.setFieldValue("subscriptions", [])} /></Form.Item></div>
      {direction === "outbound" ? <><Form.Item name="target" label={text("受控接收地址", "Trusted receiver URL")} rules={[{ required: true, type: "url" }]}
        extra={text("默认仅公开HTTPS，拒绝跳转、URL凭据和查询参数。", "Public HTTPS only by default. Redirects, URL credentials and query parameters are rejected.")}><Input type="url" /></Form.Item>
        <FormSection title={text("订阅事件与字段", "Subscribed events and fields")}><Form.List name="subscriptions" rules={[{ validator: async (_, value) => {
          if (!value?.length || value.length > 20) throw new Error(text("请选择1至20项事件", "Select 1–20 events"));
        } }]}>{(fields, { add, remove }, meta) => <>{fields.map(field => <section key={field.key} className={styles.scope}>
          <Form.Item name={[field.name, "event"]} label={text("来源事件", "Source event")} rules={[{ required: true }]}><Select
            options={events.map(event => ({ value: eventKey(event), label: `${webhookEventSource(event)} · ${event.type} v${event.version}` }))}
            onChange={() => form.setFieldValue(["subscriptions", field.name, "fields"], [])} /></Form.Item>
          <Form.Item noStyle shouldUpdate>{() => <Form.Item name={[field.name, "fields"]} label={text("发送字段", "Fields to send")}><Select mode="multiple"
            options={(events.find(event => eventKey(event) === form.getFieldValue(["subscriptions", field.name, "event"]))?.fields ?? []).map(value => ({ value, label: value }))} /></Form.Item>}</Form.Item>
          <Button onClick={() => { remove(field.name); setDirty(true); }}>{text("移除事件", "Remove event")}</Button>
        </section>)}<Form.ErrorList errors={meta.errors} /><Button disabled={!events.length || fields.length >= 20} onClick={() => { add({ fields: [] }); setDirty(true); }}>{text("添加事件", "Add event")}</Button></>}</Form.List></FormSection></>
        : <div className={styles.grid}><Form.Item name="sourceConnectionId" label={text("发送方连接编号", "Sender connection ID")} rules={[{ required: true }]}><Input maxLength={36} /></Form.Item>
          <NumericField name="sourceVersion" label={text("发送方目标版本", "Sender target version")} min={1} max={1000} /></div>}
      <FormSection title={text("投递边界", "Delivery limits")}><div className={styles.grid}>
        <NumericField name="maxAttempts" label={text("确定未发送时最多尝试", "Maximum attempts when proven unsent")} min={1} max={5} />
        <NumericField name="backoffSeconds" label={text("初始退避（秒）", "Initial backoff (seconds)")} min={1} max={3600} />
        <NumericField name="lifetimeSeconds" label={text("事件接收时效（秒）", "Event acceptance window (seconds)")} min={60} max={604800} />
      </div></FormSection><div className={styles.actions}><SaveButton form={form} label={text("保存连接", "Save connection")} pending={command.busy} disabled={command.uncertain} onSave={save} />
        <EditorBack dirty={dirty} busy={command.busy} onClose={onClose} /></div>
    </Form></div>;
}
function KeyEditor({ row, onSaved, onClose }: { row: WebhookRow; onSaved(secret?: { id: string; value: string }): Promise<void>; onClose(): void }) {
  const api = useExternalIntegrationsApi(), text = useExternalText(), command = useExternalCommand();
  const [form] = Form.useForm<{ overlapSeconds: number; id: string; secret: string }>(), inbound = row.definition.direction === "inbound";
  const [dirty, setDirty] = useState(false);
  const save = (values: { overlapSeconds: number; id: string; secret: string }) => inbound
    ? command.run(() => api.importWebhookKey(row, values.overlapSeconds, { id: values.id, secret: values.secret }), async () => {
      setDirty(false); form.resetFields(); await onSaved();
    })
    : command.run(() => api.rotateWebhook(row, values.overlapSeconds), async result => {
      setDirty(false); await onSaved({ id: result.key.id, value: result.key.secret });
    });
  return <div className={styles.stack}><UnsavedChangesGuard dirty={dirty} busy={command.busy} /><CommandError value={command.error} /><p>{row.definition.name}</p>
    <Form name="external-webhook-key" form={form} layout="vertical" initialValues={{ overlapSeconds: 0 }} disabled={command.locked}
      onValuesChange={() => setDirty(true)}
      onFinish={values => { void save(values).catch(() => undefined); }}>
      <NumericField name="overlapSeconds" label={text("旧密钥过渡（秒）", "Old signing key overlap (seconds)")} min={0} max={600} />
      {inbound && <><Form.Item name="id" label={text("发送方密钥编号", "Sender signing key ID")} rules={[{ required: true, len: 36 }]}><Input /></Form.Item>
        <Form.Item name="secret" label={text("发送方签名密钥", "Sender signing secret")} rules={[{ required: true, len: 43 }]}><Input.Password autoComplete="new-password" /></Form.Item></>}
      <div className={styles.actions}><SaveButton form={form} label={text(inbound ? "导入签名密钥" : "轮换签名密钥", inbound ? "Import signing key" : "Rotate signing key")}
        pending={command.busy} disabled={command.uncertain} onSave={save} /><EditorBack dirty={dirty} busy={command.busy} onClose={onClose} /></div>
    </Form></div>;
}
export function Webhooks() {
  const text = useExternalText(), api = useExternalIntegrationsApi(), runtime = useAdminRuntime(), command = useExternalCommand();
  const narrow = useCompactList();
  const [view, setView] = useState("connections"), [editor, setEditor] = useState<WebhookRow | "new">(), [keyEditor, setKeyEditor] = useState<WebhookRow>();
  const [selectedDelivery, setSelectedDelivery] = useState<WebhookDeliverySummary | null>(null);
  const [secret, setSecret] = useState<{ id: string; value: string }>(), [cursors, setCursors] = useState<Record<string, string[]>>({});
  const cursor = cursors[view]?.at(-1), epoch = runtime.currentSessionEpoch();
  const overview = useQuery({ queryKey: ["external", epoch, "webhooks"], queryFn: ({ signal }) => api.webhooks(signal), refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const deliveries = useQuery({ queryKey: ["external", epoch, "deliveries", cursor], queryFn: ({ signal }) => api.deliveries(signal, cursor), enabled: view === "deliveries", refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const receipts = useQuery({ queryKey: ["external", epoch, "receipts", cursor], queryFn: ({ signal }) => api.receipts(signal, cursor), enabled: view === "receipts", refetchOnWindowFocus: false, meta: { liveRefresh: false } });
  const refresh = async () => { await overview.refetch({ throwOnError: true }); if (view === "deliveries") await deliveries.refetch({ throwOnError: true }); if (view === "receipts") await receipts.refetch({ throwOnError: true }); };
  const saved = async (issued?: { id: string; value: string }) => { setEditor(undefined); setKeyEditor(undefined); setSecret(issued); await refresh(); };
  if (editor && overview.data) return <WebhookEditor row={editor === "new" ? undefined : editor} overview={overview.data} onSaved={saved} onClose={() => setEditor(undefined)} />;
  if (keyEditor) return <KeyEditor row={keyEditor} onSaved={saved} onClose={() => setKeyEditor(undefined)} />;
  const list = view === "deliveries" ? deliveries : receipts;
  const state = (value: string) => text(({ queued: "待投递", sending: "发送中", retry_wait: "等待有限重试", accepted: "已持久接收", rejected: "已拒绝", unknown: "结果待核",
    denied: "权限拒绝", expired: "已过期", manual: "待人工核对", pending: "业务待处理", succeeded: "业务成功", failed: "业务失败", not_observed: "业务未检查" } as Record<string, string>)[value] ?? value, value.replaceAll("_", " "));
  const stateTone = (value: string): DataTableStatusTone => {
    if (["accepted", "succeeded"].includes(value)) return "success";
    if (["sending", "queued", "pending"].includes(value)) return "info";
    if (["retry_wait", "unknown", "manual"].includes(value)) return "warning";
    if (["rejected", "denied", "expired", "failed"].includes(value)) return "error";
    return "neutral";
  };
  const recoveryLabel = (value: WebhookDeliverySummary["recovery"]) => {
    if (value === "read_original_result") return text("仅查询原结果", "Read original result only");
    if (value === "bounded_transport_retry") return text("有限运输重试", "Bounded transport retry");
    return text("无需重试", "No retry");
  };
  const activeDelivery = selectedDelivery
    ? deliveries.data?.items.find(item => item.id === selectedDelivery.id) ?? selectedDelivery
    : null;
  return <div className={styles.stack}><CommandError value={command.error} />{secret && <OnceSecret {...secret} onClose={() => setSecret(undefined)} />}
    <div className={styles.sectionBar}>
      <Segmented aria-label="Webhook" value={view} onChange={value => { setSecret(undefined); setView(String(value)); }}
        options={[
          { value: "connections", label: text("连接配置", "Connections") },
          { value: "deliveries", label: text("出站投递", "Outbound deliveries") },
          { value: "receipts", label: text("入站回执", "Inbound receipts") },
        ]} />
      <div className={styles.actions}>
        <ActionButton variant="secondary" label={text("刷新原记录", "Refresh original records")} onAction={refresh} />
        {view === "deliveries" && <ConfirmAction tone="neutral" label={text("推进一轮投递", "Advance one delivery cycle")} disabled={command.locked} onConfirm={() => command.run(api.advanceWebhooks, refresh)} />}
        {view === "connections" && <Button type="primary" icon={<Plus size={15} />} disabled={!overview.data?.connectors.length} onClick={() => { setSecret(undefined); setEditor("new"); }}>{text("新建连接", "New connection")}</Button>}
      </div>
    </div>
    {view === "connections" ? <QueryState loading={overview.isPending} error={overview.error} onRetry={refresh}>
      {!overview.data?.connectors.length && <Alert type="info" title={text("当前宿主未装配Webhook连接器", "No Webhook connector is installed")} />}
      <Table<WebhookRow> rowKey="id" dataSource={overview.data?.items ?? []} pagination={false}
        onRefresh={() => refresh()} refreshing={overview.isFetching}
        locale={{ emptyText: <EmptyScene compact scene="empty" title={text("还没有 Webhook 连接", "No Webhook connections")} /> }}
        columns={[
          {
            title: text("连接", "Connection"),
            render: (_, row) => {
              const inbound = row.definition.direction === "inbound";
              return <div className={styles.identityCell}>
                <span className="uxd-symbol" data-tone={row.enabled ? (inbound ? "jade" : undefined) : "violet"} aria-hidden="true">
                  {inbound ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                </span>
                <DataTableText primary={row.definition.name} secondary={`${row.id} · v${row.version}`} />
              </div>;
            }
          },
          { title: text("方向", "Direction"), render: (_, row) => text(row.definition.direction === "inbound" ? "入站" : "出站", row.definition.direction) },
          { title: text("状态", "Status"), render: (_, row) => <DataTableStatus variant="soft" tone={row.enabled ? "success" : "neutral"}>{text(row.enabled ? "已启用" : "已停用", row.enabled ? "Enabled" : "Disabled")}</DataTableStatus> },
          { title: text("操作", "Actions"), render: (_, row) => <div className={styles.actions}><Button type="link" style={{ paddingInline: 4 }} onClick={() => { setSecret(undefined); setEditor(row); }}>{text("查看与编辑", "View and edit")}</Button>
            <Button type="link" style={{ paddingInline: 4 }} onClick={() => { setSecret(undefined); setKeyEditor(row); }}>{text("签名密钥", "Signing key")}</Button>
            <ConfirmAction tone={row.enabled ? "danger" : "neutral"} disabled={command.locked} label={text(row.enabled ? "停用" : "启用", row.enabled ? "Disable" : "Enable")}
              onConfirm={() => command.run(() => api.enableWebhook(row, !row.enabled), refresh)} /></div> }]} />
      <section className={styles.policyCard} aria-label={text("编辑连接会产生新版本并停用连接", "Editing creates a new disabled version")}>
        <div className={styles.policyCardHead}>
          <GitBranch size={16} aria-hidden="true" />
          <span>{text("编辑连接会产生新版本并停用连接", "Editing creates a new disabled version")}</span>
        </div>
        <p>{text("旧积压仍指向原来版本的目标。启用前，请先完成接收方密钥配置。", "Existing backlog keeps its original target. Configure the recipient signing key before enabling.")}</p>
      </section>
      <div>
        <button type="button" className={styles.inlineLink} onClick={() => { setSecret(undefined); setView("deliveries"); }}>
          <span>{text("查看出站投递", "View outbound deliveries")}</span>
          <ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </div>
    </QueryState> : <QueryState loading={list.isPending} error={list.error} onRetry={refresh}>
      <p className={styles.note}>{text("已接收表示报文已持久保存，业务完成以原结果为准。结果待核时只查询原键。", "Accepted means durable receipt. Business completion comes from the original result. Unknown outcomes are queried by their original key.")}</p>
      {view === "deliveries" ? <Table<WebhookDeliverySummary> rowKey="id" dataSource={deliveries.data?.items ?? []} pagination={false} columns={[
        { title: text("投递编号", "Delivery ID"), dataIndex: "id" }, { title: text("目标版本", "Target version"), dataIndex: "targetVersion" },
        { title: text("运输状态", "Transport"), render: (_, row) => <DataTableStatus variant="soft" tone={stateTone(row.state)}>{state(row.state)}</DataTableStatus> },
        { title: text("业务结果", "Business result"), render: (_, row) => <DataTableStatus variant="soft" tone={stateTone(row.business)}>{state(row.business)}</DataTableStatus> },
        { title: text("尝试", "Attempts"), dataIndex: "attempt" },
        {
          title: text("操作", "Actions"),
          render: (_, row) => <div className={styles.actions}>
            <Button type="link" size="small" style={{ paddingInline: 4 }} onClick={() => setSelectedDelivery(row)}>{text("查看详情", "Details")}</Button>
            {row.recovery === "read_original_result" && <ActionButton variant="secondary"
              label={text("查询原结果", "Read original result")} disabled={command.locked} onAction={() => command.run(() => api.reconcileWebhook(row.id), refresh)} />}
          </div>,
        }
      ]} /> : <Table<WebhookReceiptSummary> rowKey="id" dataSource={receipts.data?.items ?? []} pagination={false} columns={[
        { title: text("回执编号", "Receipt ID"), dataIndex: "id" },
        { title: text("业务状态", "Business state"), render: (_, row) => <DataTableStatus variant="soft" tone={stateTone(row.state)}>{state(row.state)}</DataTableStatus> },
        { title: text("接收时间", "Received"), dataIndex: "receivedAt" }, { title: text("操作", "Actions"), render: (_, row) => ["accepted", "unknown"].includes(row.state)
          && <ConfirmAction tone="neutral" disabled={command.locked} label={text(row.recovery === "read_original_result" ? "核对原结果" : "处理已接收报文", row.recovery === "read_original_result" ? "Read original result" : "Process received message")}
            onConfirm={() => command.run(() => api.processWebhook(row.id), refresh)} /> }
      ]} />}
      <Pager next={list.data?.nextCursor} previous={Boolean(cursor)} onPrevious={() => setCursors(value => ({ ...value, [view]: value[view]?.slice(0, -1) ?? [] }))}
        onNext={() => { if (list.data?.nextCursor) setCursors(value => ({ ...value, [view]: [...(value[view] ?? []), list.data!.nextCursor!] })); }} />
    </QueryState>}
    <Drawer open={Boolean(activeDelivery)} onClose={() => setSelectedDelivery(null)} destroyOnHidden
      placement={narrow ? "bottom" : "right"} size={narrow ? "85vh" : 520}
      title={text("出站投递详情", "Outbound delivery details")}
      footer={activeDelivery?.recovery === "read_original_result"
        ? <ActionButton variant="secondary" label={text("查询原结果", "Read original result")} disabled={command.locked}
            onAction={() => command.run(() => api.reconcileWebhook(activeDelivery.id), refresh)} />
        : undefined}>
      {activeDelivery && <div className={styles.stack}>
        <RecordFacts layout="rows" items={[
          { key: "id", label: "投递编号", value: activeDelivery.id },
          { key: "connectionId", label: "连接编号", value: activeDelivery.connectionId },
          { key: "eventId", label: "事件编号", value: activeDelivery.eventId },
          { key: "targetVersion", label: "目标版本", value: `v${activeDelivery.targetVersion}` },
          { key: "state", label: "运输状态", value: <DataTableStatus variant="soft" tone={stateTone(activeDelivery.state)}>{state(activeDelivery.state)}</DataTableStatus> },
          { key: "business", label: "业务结果", value: <DataTableStatus variant="soft" tone={stateTone(activeDelivery.business)}>{state(activeDelivery.business)}</DataTableStatus> },
          { key: "attempt", label: "尝试次数", value: activeDelivery.attempt },
          { key: "lastStatus", label: "最近状态码", value: activeDelivery.lastStatus ?? "—" },
          { key: "recovery", label: "恢复方式", value: recoveryLabel(activeDelivery.recovery) },
          { key: "originalReceiptId", label: "原回执编号", value: activeDelivery.originalReceiptId ?? "—" },
          { key: "nextAttemptAt", label: "下次尝试", value: activeDelivery.nextAttemptAt ?? "—" },
          { key: "expiresAt", label: "接收时效截止", value: activeDelivery.expiresAt },
          { key: "reason", label: "状态说明", value: activeDelivery.reason || "—", wide: true },
        ]} />
      </div>}
    </Drawer>
  </div>;
}

/** 复用箱档、原已接受授权与场站选择。现场结果不明时只查此次操作号。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { ContainerPage, ContainerRecordSchema } from "../../src/handovers/containers/contracts";
import { HandoversPage } from "../../src/handovers/contracts";
import { ContainerUsagePage, ContainerUsageReceipt, ContainerUsageReceiptLookup, ContainerUsageSchema, type ContainerUsage } from "../../src/handovers/container-usage/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { dateField, noteField, textField } from "../transport-resources/fields";
import { at, destination, options, permit, useTransportNavigation } from "../transport-resources/shared";

const states = { in_use: "用箱中", awaiting_receipt: "已呈交，待场站确认", return_rejected: "场站已拒收，待处理", returned: "实际归还已确认" };
const conditions = { intact: "完好", damaged: "有箱损", needs_review: "箱况待核" };
const base = (id: string) => `/enterprises/${id}/container-usage`;
const listPage = (enterpriseId: string, containerId?: string) => containerId
  ? destination("container-usage-box", { enterpriseId, containerId }) : destination("container-usage-list", { enterpriseId });
export function containerUsageAction(enterpriseId: string, containerId?: string): CoreAdminPageAction<unknown> {
  return { kind: "navigate", id: "container-usage", label: "用箱与归还", to: listPage(enterpriseId, containerId), permissions: permit("handovers:read") };
}
function ListPage() {
  const { params } = useTransportNavigation(); return <UsageList key={`${params.enterpriseId}:${params.containerId ?? ""}`} />;
}
function UsageList() {
  const { request, queryKey } = useCoreRequest(), { params: { enterpriseId, containerId }, navigate } = useTransportNavigation(),
    [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), key = [...queryKey, "container-usage", enterpriseId, containerId, offset, limit];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => ContainerUsagePage.parse(await request(base(enterpriseId), { params: { containerId, offset, limit }, signal })) });
  return <CorePage title="用箱与归还" summary="实际归还由原指定场站接收确认。" actions={containerId ? [
    { id: "back", kind: "navigate", label: "原箱详情", slot: "navigation", to: destination("containers-detail", { enterpriseId, kind: "container", recordId: containerId }) },
    { id: "issue", kind: "navigate", label: "登记实际提用", permissions: permit("handovers:manage"), to: destination("container-usage-issue", { enterpriseId, containerId }) },
  ] : [{ id: "back", kind: "navigate", label: "企业箱货", slot: "navigation", to: destination("containers-enterprise", { enterpriseId }) }]}>
    <CoreList<ContainerUsage> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "原箱", key: "container", render: (_, row) => <DataTableText primary={`${row.container.registry} ${row.container.identifier}`} secondary={row.container.containerType} /> },
      { title: "用箱状态", key: "state", render: (_, row) => states[row.state] },
      { title: "指定归还场站", key: "destination", render: (_, row) => row.destination.title },
      { title: "归还期限", key: "due", render: (_, row) => at(row.dueAt) },
      { title: "操作", key: "actions", render: (_, row) => <Button onClick={() => navigate("container-usage-detail", { enterpriseId, usageId: row.id })}>查看办理</Button> },
    ]} />
  </CorePage>;
}

type Reference = { id: string; version: number };
function UsageReference({ enterpriseId, containerId, label, station, value, onChange, disabled }: { enterpriseId: string; containerId?: string;
  label: string; station?: boolean; value?: Reference | null; onChange?: (value: Reference | null) => void; disabled?: boolean }) {
  const { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0);
  const query = useQuery({ queryKey: [...queryKey, "usage-reference", enterpriseId, containerId, station, offset], queryFn: async ({ signal }) => {
    if (station) {
      const page = HandoversPage.parse(await request(`/enterprises/${enterpriseId}/handovers`, { params: { kind: "station", state: "active", offset, limit: 20 }, signal }));
      return { total: page.total, choices: page.rows.flatMap(row => row.kind === "station" && row.value.state === "active" ?
        [{ value: `${row.value.id}:${row.value.revision}`, label: row.value.title }] : []) };
    }
    const page = ContainerPage.parse(await request(`/enterprises/${enterpriseId}/containers/records`, { params: { kind: "grant", containerId, offset, limit: 20 }, signal }));
    return { total: page.total, choices: page.rows.flatMap(row => row.kind === "grant" && row.value.state === "accepted" ?
      [{ value: `${row.value.id}:${row.value.revision}`, label: `${row.value.evidence.slice(0, 72)} · 至 ${at(row.value.until)}` }] : []) };
  } });
  const key = value ? `${value.id}:${value.version}` : undefined, choices = query.error ? [] : [...query.data?.choices ?? []];
  if (key && !choices.some(row => row.value === key)) choices.push({ value: key, label: `原已选${label}` });
  return <><Select aria-label={label} options={choices} value={key} allowClear disabled={disabled || Boolean(query.error)} onChange={(next: string | undefined) => {
    if (!next) { onChange?.(null); return; } const [id, version] = next.split(":"); onChange?.({ id, version: Number(version) });
  }} /><Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页</Button>
    <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页</Button>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}

function IssuePage() {
  const { params: { enterpriseId, containerId } } = useTransportNavigation(), { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "usage-box", enterpriseId, containerId], queryFn: async ({ signal }) => {
    const record = ContainerRecordSchema.parse(await request(`/enterprises/${enterpriseId}/containers/records/container/${containerId}`, { signal }));
    if (record.kind !== "container" || record.value.id !== containerId || record.value.enterpriseId !== enterpriseId) throw new Error("原箱不属于当前管理方");
    return record.value;
  } });
  return <CorePage title="登记实际提用" actions={[{ id: "back", kind: "navigate", label: "本箱用箱记录", slot: "navigation", to: listPage(enterpriseId, containerId) }]}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{query.data?.state === "active"
      ? <UsageEditor key={`${enterpriseId}:${containerId}`} enterpriseId={enterpriseId} container={{ id: query.data.id, version: query.data.revision }} />
      : <Alert type="info" title="原箱尚不具备提用条件" />}</QueryState>
  </CorePage>;
}

function DetailPage() {
  const { params: { enterpriseId, usageId } } = useTransportNavigation(), { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "usage-detail", enterpriseId, usageId], queryFn: async ({ signal }) =>
    ContainerUsageSchema.parse(await request(`${base(enterpriseId)}/records/${usageId}`, { signal })) });
  return <CorePage title="用箱办理" actions={[{ id: "back", kind: "navigate", label: "用箱记录", slot: "navigation", to: listPage(enterpriseId) }]}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{query.data && query.data.id === usageId && <>
      <UsageFacts row={query.data} />
      <UsageEditor key={`${enterpriseId}:${usageId}`} enterpriseId={enterpriseId} row={query.data} refresh={async () => { await query.refetch({ throwOnError: true }); }} />
    </>}</QueryState>
  </CorePage>;
}
function UsageFacts({ row }: { row: ContainerUsage }) {
  return <FormSection title={`${row.container.registry} ${row.container.identifier} · ${states[row.state]}`}>
    <p>箱管理方：{row.managerLegalName}；用箱责任方：{row.responsibleLegalName}</p>
    <p>实际提用：{at(row.issue.occurredAt)} · {row.pickup.title} · {conditions[row.issue.condition]}</p><p>{row.issue.evidence}</p>
    <p>指定归还场站：{row.destination.title}；归还期限：{at(row.dueAt)}</p>
    <p>原约定：{row.agreement.reference}（{row.agreement.version}）；免用期截止：{at(row.agreement.freeUntil)}</p><p>{row.agreement.evidence}</p>
    {row.presentation && <p>责任方呈交：{at(row.presentation.occurredAt)} · {conditions[row.presentation.condition]} · {row.presentation.evidence}</p>}
    {row.decision && <p>{row.decision.decision === "receive" ? "场站接收" : "场站拒收"}：{at(row.decision.occurredAt)} · {conditions[row.decision.condition]} · {row.decision.evidence}</p>}
    {row.decision?.decision === "receive" && row.decision.condition !== "intact" && <Alert type="warning" title="已收到实物，箱况仍待核" />}
  </FormSection>;
}

type Fields = { pickupStation: Reference; returnStation: Reference; grant?: Reference | null; dueAt: string;
  agreement: { reference: string; version: string; evidence: string; freeUntil?: string | null };
  occurredAt: string; condition: string; evidence: string; decision: "receive" | "reject" };
function UsageEditor({ enterpriseId, container, row, refresh }: { enterpriseId: string; container?: Reference; row?: ContainerUsage; refresh?: () => Promise<void> }) {
  const [form] = Form.useForm<Fields>(), session = useCoreSession(), { can, navigate } = useTransportNavigation();
  const operation = useMultimodalOriginalOperation({ module: "container-usage", receipt: ContainerUsageReceipt.parse, lookup: ContainerUsageReceiptLookup.parse,
    identity: receipt => ({ id: receipt.record.id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }),
    recovery: { lookup: (request, id) => request(`${base(enterpriseId)}/operations/${id}`) } }, row?.id, enterpriseId);
  const present = row && (row.state === "in_use" || row.state === "return_rejected") && row.responsibleEnterpriseId === enterpriseId;
  const decide = row?.state === "awaiting_receipt" && row.destination.enterpriseId === enterpriseId && row.presentation?.by !== session.data?.subjectId;
  const allowed = can("handovers:manage") && Boolean(container || present || decide), blocked = !allowed || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("handovers:manage"), disabled: blocked, onSave: async fields => {
    const observation = { occurredAt: fields.occurredAt, condition: fields.condition, evidence: fields.evidence };
    if (container) await operation.execute(`${base(enterpriseId)}/issue`, { container, grant: fields.grant ?? null, pickupStation: fields.pickupStation,
      returnStation: fields.returnStation, issue: observation, dueAt: fields.dueAt, agreement: { ...fields.agreement, freeUntil: fields.agreement.freeUntil ?? null } });
    else if (row && (present || decide)) await operation.execute(`${base(enterpriseId)}/records/${row.id}/${present ? "present-return" : "decide-return"}`,
      { ...observation, expectedRevision: row.revision, station: row.destination.station, ...(decide ? { decision: fields.decision } : {}) });
  } });
  const complete = operation.receipt;
  if (!allowed && !operation.unknown && !complete) return null;
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={!complete && (editor.dirty || operation.unknown)} busy={operation.busy || editor.busy} />
    {operation.unknown && <Alert type="warning" title="原结果待核" description={`保留原操作号 ${operation.operationId}，核清前不可重办。`}
      action={<Button disabled={operation.busy} onClick={() => void operation.reconcile().catch(() => undefined)}>查原收据</Button>} />}
    {Boolean(operation.failure || editor.error) && <Alert type="error" title={operation.unknown ? "暂不能核清原收据" : "本次办理未完成"}
      description={transportOperationFailure(operation.failure || editor.error)} />}
    {complete && <Alert type="success" title="已记录原操作" action={<Button onClick={() => {
      if (container) navigate("container-usage-detail", { enterpriseId, usageId: complete.record.id });
      else if (refresh) void refresh().then(() => { form.resetFields(); operation.prepareNext(); }).catch(() => undefined);
    }}>{container ? "查看用箱记录" : "读取最新状态"}</Button>} />}
    {allowed && !complete && <FormSection title={container ? "实际提用与约定" : present ? "呈交归还凭证" : "登记场站接收结果"}>
      {container ? <>
        <Form.Item name="pickupStation" label="实际提用场站" rules={[{ required: true }]}><UsageReference label="提用场站" enterpriseId={enterpriseId} station disabled={blocked} /></Form.Item>
        <Form.Item name="returnStation" label="约定归还场站" rules={[{ required: true }]}><UsageReference label="归还场站" enterpriseId={enterpriseId} station disabled={blocked} /></Form.Item>
        <Form.Item name="grant" label="借用依据（自用时留空）"><UsageReference label="已接受用箱授权" enterpriseId={enterpriseId} containerId={container.id} disabled={blocked} /></Form.Item>
        {dateField(["dueAt"], "约定归还期限", blocked)}{textField(["agreement", "reference"], "原用箱约定编号", 160, blocked)}
        {textField(["agreement", "version"], "原约定版本", 160, blocked)}{dateField(["agreement", "freeUntil"], "约定免用期截止（无则留空）", blocked, false)}
        {noteField(["agreement", "evidence"], "原约定凭据", blocked)}
      </> : <p>原约定场站：{row?.destination.title}</p>}
      {decide && <Form.Item name="decision" label="实际结果" rules={[{ required: true }]}><Select options={options({ receive: "实际接收", reject: "拒收" })} disabled={blocked} /></Form.Item>}
      {dateField(["occurredAt"], "实际发生时间", blocked)}
      <Form.Item name="condition" label="现场箱况" rules={[{ required: true }]}><Select options={options(conditions)} disabled={blocked} /></Form.Item>
      {noteField(["evidence"], "现场凭据", blocked)}
      <Button disabled={blocked || editor.busy} onClick={() => form.submit()}>{container ? "保存实际提用" : present ? "呈交待验" : "提交实际结果"}</Button>
    </FormSection>}
  </Form>;
}

export function containerUsagePages(): CoreAdminContribution<ComponentType>["pages"] {
  const prefix = "/containers/enterprises/:enterpriseId/usage";
  return [
    { id: "container-usage-list", path: prefix, title: "用箱与归还", parent: "containers-enterprise", permissions: permit("handovers:read"), component: ListPage },
    { id: "container-usage-box", path: `${prefix}/boxes/:containerId`, title: "本箱用箱记录", parent: "container-usage-list", permissions: permit("handovers:read"), component: ListPage },
    { id: "container-usage-detail", path: `${prefix}/records/:usageId`, title: "用箱办理", parent: "container-usage-list", permissions: permit("handovers:read"), component: DetailPage },
    { id: "container-usage-issue", path: `${prefix}/boxes/:containerId/issue`, title: "实际提用", parent: "container-usage-box", permissions: permit("handovers:manage"), component: IssuePage },
  ];
}

/** 本人物流材料的普通办理；保存不推进运输，正式提交须明确人工确认，unknown只观察原命令。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, ListSection, QueryState, Select, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableStatus, ListFilterBar, ListFilterItem, RecordDetailLayout } from "@rental-os/platform-admin/ui";
import { SaveTransportEventDraft, SubmitTransportEventDraft, TransportEventDraft, TransportEventDraftPage, TransportEventSource,
  TransportEventSubmissionPreview, WithdrawTransportEventDraft } from "../../src/waybills/event-drafts/contracts";
import { WaybillsPage } from "../../src/waybills/contracts";
import { at, dateField, destination, noteField, OccurrenceFields, options, permit, textField, useWaybillsNavigation, WaybillRecordChoice } from "./shared";
import { EventDraftFacts, EventOperationFeedback, EventSourceFacts, eventDraftStateLabels, eventKindLabels } from "./event-draft-facts";
import { useTransportEventDraftOperation, useTransportEventSubmissionOperation } from "./event-operations";
type Values = Record<string, unknown>;
const fixedRead = { meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

export function TransportEventDraftsPage() {
  const { params, navigate } = useWaybillsNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest();
  const [state, setState] = useState<TransportEventDraft["state"]>(), [waybillId, setWaybillId] = useState<string>(), [search, setSearch] = useState("");
  const [selected, setSelected] = useState<{ value: string; label: string }>(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const bills = useQuery({ queryKey: [...queryKey, "event-draft-waybill-search", enterpriseId, search], queryFn: async ({ signal }) =>
    WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, { signal, params: { kind: "waybill", search, offset: 0, limit: 20 } })) });
  const choices = (bills.error ? [] : bills.data?.rows ?? []).flatMap(record => record.kind === "waybill" && record.value.operatorEnterpriseId === enterpriseId
    && record.value.tripId && !["cancelled", "deleted"].includes(record.value.state) ? [{ value: record.value.id, label: record.value.number }] : []);
  if (selected && !choices.some(value => value.value === selected.value)) choices.push(selected);
  const key = [...queryKey, "transport-event-drafts", enterpriseId, state, waybillId, offset, limit];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => TransportEventDraftPage.parse(await request(`/enterprises/${enterpriseId}/transport-event-drafts`,
    { signal, params: { state, waybillId, offset, limit } })) });
  return <CorePage summary="只显示本人当前有权读取的材料；实际发到仍须核对整趟后明确提交。" actions={[
    { id: "back", kind: "navigate", label: "运单与调度", slot: "navigation", to: destination("waybills-enterprise", { enterpriseId }) },
    { id: "create", kind: "navigate", label: "准备物流材料", permissions: permit("waybills:execute"), to: destination("transport-event-draft-create", { enterpriseId, waybillId: waybillId ?? "choose", eventKind: "depart" }) }
  ]}><QueryState loading={false} error={bills.error} onRetry={() => bills.refetch({ throwOnError: true })}>{null}</QueryState>
    <CoreList<TransportEventDraft> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      controls={<ListFilterBar><ListFilterItem label="状态"><Select allowClear value={state} options={options(eventDraftStateLabels)} onChange={next => { setState(next); setOffset(0); }} /></ListFilterItem>
        <ListFilterItem label="原运单" width="selectWide"><Select showSearch filterOption={false} allowClear value={waybillId} options={choices} loading={bills.isFetching}
          placeholder="按运单编号查找" onSearch={setSearch} onChange={next => { setWaybillId(next); setSelected(choices.find(value => value.value === next)); setOffset(0); }} /></ListFilterItem></ListFilterBar>}
      columns={[{ title: "物流材料", key: "draft", render: (_, value) => <DataTableText primary={`${eventKindLabels[value.kind]} · ${value.source.trip.number}`}
        secondary={value.source.affected.find(bill => bill.id === value.source.selectedWaybillId)?.number} /> },
        { title: "状态", key: "state", render: (_, value) => <DataTableStatus variant="soft" tone={value.state === "submitted" ? "success" : "neutral"}>{eventDraftStateLabels[value.state]}</DataTableStatus> },
        { title: "整趟影响", key: "scope", render: (_, value) => `${value.source.affected.length} 张运单` },
        { title: "发生时间", key: "occurred", render: (_, value) => at(value.occurrence.occurredAt) },
        { title: "保存时间", dataIndex: "updatedAt", render: at },
        { title: "操作", key: "actions", render: (_, value) => <Button onClick={() => navigate("transport-event-draft-detail", { enterpriseId, draftId: value.id })}>核对材料</Button> }]} />
  </CorePage>;
}
function useEventDraft() {
  const { params } = useWaybillsNavigation(), { enterpriseId, draftId } = params, { request, queryKey } = useCoreRequest();
  return useQuery({ ...fixedRead, queryKey: [...queryKey, "transport-event-draft", enterpriseId, draftId], enabled: Boolean(draftId), queryFn: async ({ signal }) => {
    const value = TransportEventDraft.parse(await request(`/enterprises/${enterpriseId}/transport-event-drafts/${draftId}`, { signal }));
    if (value.id !== draftId || value.enterpriseId !== enterpriseId) throw new Error("原物流材料与本次定位不符"); return value;
  } });
}
export function TransportEventDraftEditorPage() {
  const { params } = useWaybillsNavigation(), query = useEventDraft();
  if (params.draftId) return <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data && <EventDraftEditor key={`${params.enterpriseId}:${query.data.id}:${query.data.revision}`} previous={query.data} />}</QueryState>;
  return <EventDraftEditor key={`${params.enterpriseId}:${params.waybillId}:${params.eventKind}`} />;
}
function EventDraftEditor({ previous }: { previous?: TransportEventDraft }) {
  const { params } = useWaybillsNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const initialWaybill = previous?.source.selectedWaybillId ?? (params.waybillId === "choose" ? undefined : params.waybillId);
  const initialKind = previous?.kind ?? (params.eventKind === "arrive" ? "arrive" : "depart"), selected = Form.useWatch("waybillId", form) as string | undefined;
  const kind = (Form.useWatch("kind", form) ?? initialKind) as TransportEventDraft["kind"], waybillId = previous?.source.selectedWaybillId ?? selected ?? initialWaybill;
  const operation = useTransportEventDraftOperation(enterpriseId, previous?.id);
  const source = useQuery({ ...fixedRead, queryKey: [...queryKey, "transport-event-source", enterpriseId, waybillId], enabled: Boolean(waybillId), queryFn: async ({ signal }) => {
    const value = TransportEventSource.parse(await request(`/enterprises/${enterpriseId}/transport-event-sources/${waybillId}`, { signal }));
    if (value.enterpriseId !== enterpriseId || value.selectedWaybillId !== waybillId) throw new Error("原运单整趟来源不符"); return value;
  } });
  const locked = !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt) || Boolean(previous && previous.state !== "draft");
  const blocked = locked || !source.data || Boolean(source.error) || source.isFetching;
  const editor = useCoreForm({ form, permissions: permit("waybills:execute"), disabled: blocked, onSave: values => {
    if (blocked || !source.data || !waybillId) throw new Error("请重读本方整趟来源后保存材料");
    const selectedSource = source.data.affected.find(value => value.id === waybillId);
    if (!selectedSource) throw new Error("本次来源缺少选定运单");
    return operation.execute(`/enterprises/${enterpriseId}/transport-event-drafts`, SaveTransportEventDraft.parse({ operationId: crypto.randomUUID(),
      ...(previous ? { id: previous.id } : {}), expectedRevision: previous?.revision ?? 0, waybillId, kind: values.kind,
      expectedWaybillRevision: selectedSource.revision, expectedTripRevision: source.data.trip.revision,
      occurrence: values.occurrence, location: values.kind === "depart" ? source.data.trip.from : source.data.trip.to,
      locationDescription: values.locationDescription, note: values.note }));
  } });
  const disabled = blocked || editor.busy;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "本人物流材料", slot: "navigation", to: destination("transport-event-drafts", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原保存", intent: "review", pending: operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "核对已存材料", to: destination("transport-event-draft-detail", { enterpriseId, draftId: operation.receipt.records[0].id }) });
  else {
    if (waybillId) actions.push({ id: "source", kind: "command", label: "重读整趟来源", intent: "refresh", disabled: locked || editor.busy, execute: () => source.refetch({ throwOnError: true }) });
    actions.push({ id: "save", kind: "save", label: "保存待核材料", form, onSave: editor.submit, permissions: permit("waybills:execute"), disabled, pending: editor.busy, emphasis: "primary" });
  }
  return <Form form={form} name="transport-event-draft" layout="vertical" initialValues={{ waybillId: initialWaybill, kind: initialKind,
    ...(previous ? { occurrence: previous.occurrence, locationDescription: previous.locationDescription, note: previous.note } : {}) }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> summary="保存材料不表示已发运或到达；提交前须核对整趟货物及实际发生依据。" actions={actions}>
      <EventOperationFeedback operation={operation} title="待核材料已保存" error={editor.error} />
      <ListSection title="原运单与事件"><Form.Item name="waybillId" label="本方原运单" rules={[{ required: true }]}>
        <WaybillRecordChoice enterpriseId={enterpriseId} kind="waybill" disabled={Boolean(previous) || locked || editor.busy}
          selectable={record => record.kind === "waybill" && record.value.operatorEnterpriseId === enterpriseId
            && Boolean(record.value.tripId) && !["cancelled", "deleted"].includes(record.value.state)} /></Form.Item>
        <Form.Item name="kind" label="事件类型" rules={[{ required: true }]}><Select options={options(eventKindLabels)} disabled={Boolean(previous) || locked || editor.busy} /></Form.Item>
      </ListSection>
      {waybillId && <QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>
        {source.data && <EventSourceFacts source={source.data} title="本次保存的整趟来源" />}</QueryState>}
      <ListSection title="真实发生材料"><OccurrenceFields disabled={disabled} />{dateField(["occurrence", "occurredAt"], "实际发生时间", disabled)}
        {textField(["locationDescription"], kind === "depart" ? "原发运节点的实际地点说明" : "原到达节点的实际地点说明", 500, disabled)}
        {noteField(["occurrence", "evidence"], "原发生凭证与依据", disabled)}{noteField(["note"], "待核说明", disabled)}</ListSection>
      {previous && previous.state !== "draft" && <Alert type="info" title="这份材料已办理，不能再次编辑或提交" />}
    </CorePage>
  </Form>;
}

export function TransportEventDraftDetailPage() {
  const { params } = useWaybillsNavigation(), query = useEventDraft();
  return <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data && <EventDraftDetail key={`${params.enterpriseId}:${query.data.id}:${query.data.revision}`} value={query.data} refresh={() => query.refetch({ throwOnError: true })} />}</QueryState>;
}
function EventDraftDetail({ value, refresh }: { value: TransportEventDraft; refresh(): Promise<unknown> }) {
  const { navigate } = useWaybillsNavigation(), { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const [mode, setMode] = useState<"submit" | "withdraw">("submit"), withdrawal = useTransportEventDraftOperation(value.enterpriseId, value.id), submission = useTransportEventSubmissionOperation(value);
  const preview = useQuery({ ...fixedRead, queryKey: [...queryKey, "transport-event-preview", value.enterpriseId, value.id, value.revision], enabled: value.state === "draft", queryFn: async ({ signal }) => {
    const result = TransportEventSubmissionPreview.parse(await request(`/enterprises/${value.enterpriseId}/transport-event-drafts/${value.id}/preview`, { signal }));
    if (result.draft.id !== value.id || result.draft.revision !== value.revision || result.draft.enterpriseId !== value.enterpriseId) throw new Error("本次预览与原材料修订不符"); return result;
  } });
  const unknown = withdrawal.unknown || submission.unknown, busy = withdrawal.busy || submission.busy, receipt = withdrawal.receipt || submission.receipt;
  const locked = value.state !== "draft" || !withdrawal.ready || !submission.ready || unknown || busy || Boolean(receipt);
  const blocked = locked || mode === "submit" && (!preview.data || Boolean(preview.error) || preview.isFetching);
  const editor = useCoreForm({ form, permissions: permit("waybills:execute"), disabled: blocked, onSave: fields => {
    if (blocked) throw new Error("请先核清原材料、整趟来源与未决办理");
    const command = { operationId: crypto.randomUUID(), expectedRevision: value.revision, evidence: fields.evidence };
    return mode === "submit" ? submission.execute(`/enterprises/${value.enterpriseId}/transport-event-drafts/${value.id}/submit`,
      SubmitTransportEventDraft.parse({ ...command, previewHash: preview.data!.previewHash }))
      : withdrawal.execute(`/enterprises/${value.enterpriseId}/transport-event-drafts/${value.id}/withdraw`, WithdrawTransportEventDraft.parse(command));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "本人物流材料", slot: "navigation", to: destination("transport-event-drafts", { enterpriseId: value.enterpriseId }) }];
  if (unknown) actions.push({ id: "recover", kind: "command", label: "核对原办理", intent: "review", pending: busy, execute: () => submission.unknown ? submission.reconcile() : withdrawal.reconcile() });
  else if (receipt) actions.push({ id: "result", kind: "command", label: "读取当前结果", intent: "refresh", execute: refresh });
  else if (value.state === "draft") actions.push(
    { id: "edit", kind: "navigate", label: "编辑并核对来源", disabled: busy || editor.busy || editor.dirty, permissions: permit("waybills:execute"), to: destination("transport-event-draft-edit", { enterpriseId: value.enterpriseId, draftId: value.id }) },
    { id: "preview", kind: "command", label: "重读整趟核对", intent: "refresh", disabled: busy || editor.busy || editor.dirty, execute: () => preview.refetch({ throwOnError: true }) },
    { id: "confirm", kind: "command", label: mode === "submit" ? `确认整趟${eventKindLabels[value.kind]}` : "撤回待核材料", intent: "confirm", disabled: blocked || editor.busy,
      pending: editor.busy, permissions: permit("waybills:execute"), emphasis: "primary", confirmation: mode === "submit"
        ? `确认所示整趟全部运单、货物数量、时间、地点及原凭证，登记${eventKindLabels[value.kind]}？到达仍须后续交接和收货确认。`
        : "仅撤回这份未提交材料；不会撤销已记录的物流事实。", execute: async () => editor.submit(await form.validateFields()) }
  );
  // 正式事实仅从公共确认动作进入；Form回车不调用onFinish，避免绕过人工确认面板。
  return <Form form={form} name="transport-event-confirmation" layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || unknown} busy={editor.busy || busy} />
    <RecordDetailLayout title={`${eventKindLabels[value.kind]}材料`} status={eventDraftStateLabels[value.state]} onBack={() => navigate("transport-event-drafts", { enterpriseId: value.enterpriseId })}
      header={<CorePage<Values> actions={actions}>{null}</CorePage>}>
      <EventOperationFeedback operation={withdrawal} title="待核材料已撤回" />
      <EventOperationFeedback operation={submission} title={`整趟${eventKindLabels[value.kind]}已记录`} error={editor.error} />
      <EventDraftFacts value={value} /><EventSourceFacts source={preview.data && !preview.error ? preview.data.current : value.source}
        title={preview.data && !preview.error ? "本次已核的整趟范围" : "材料保存时的整趟范围"} />
      {value.state === "draft" && <ListSection title="本次确认"><QueryState loading={preview.isPending} error={preview.error} onRetry={() => preview.refetch({ throwOnError: true })}>{null}</QueryState>
        <Select aria-label="物流材料办理" value={mode} disabled={locked || editor.busy || editor.dirty} options={[{ value: "submit", label: "核对并提交整趟事实" }, { value: "withdraw", label: "撤回待核材料" }]} onChange={setMode} />
        {noteField(["evidence"], mode === "submit" ? "人工核定的真实依据" : "撤回依据", blocked || editor.busy)}
        <Alert type="info" title="保存材料尚未登记物流事实" description="核对完整整趟范围后，由当前执行人员明确确认。到达不代替双边交接或客户签收。" />
      </ListSection>}
      {value.submission && <Button onClick={() => navigate("waybills-detail", { enterpriseId: value.enterpriseId, kind: "trip", recordId: value.source.trip.id })}>查看原趟次结果</Button>}
    </RecordDetailLayout>
  </Form>;
}

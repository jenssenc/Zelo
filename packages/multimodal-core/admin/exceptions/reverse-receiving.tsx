/** 逆向中转的普通接收与草稿入口；原存储预留、实际卸货、交接提交和双签仍各自办理。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, ListSection, QueryState, Table, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { HandoverRecordSchema, HandoversPage, SaveHandover, type HandoverRecord } from "../../src/handovers/contracts";
import { SaveStationStay } from "../../src/handovers/station-contracts";
import { ReverseExecutionReference } from "../../src/transport-plans/reverse-execution-contracts";
import { Id } from "../../src/enterprise-contracts";
import { HandoverChoice } from "../handovers/choices";
import { CapacityFields, CargoFields, SourceRevisionChoice, dateField, noteField, textField } from "../handovers/fields";
import { HandoverFeedback, recordPath, states } from "../handovers/shared";
import { useReverseDraftOperation } from "./reverse-transfer-operation";
import { assertReceivingUnchanged, readReverseReceiving, readReverseReceivingWaybill, reverseStayMatches, sameReverseExecution, type ReceivingSource } from "./reverse-transfer-source";
import { at, destination, permit, useExceptionsNavigation } from "./shared";

type Values = Record<string, unknown>;
const receivingRoute = (id: string, commissionId?: string) => commissionId ? id.replace("exceptions-reverse-", "exceptions-reverse-commission-") : id;
function SourceFacts({ source }: { source: ReceivingSource }) {
  return <ListSection title="原同批逆向来源"><RecordFacts items={[
    { key: "waybill", label: "上段运单", value: source.waybill.number }, { key: "revision", label: "运单版本", value: source.waybill.waybillRevision },
    { key: "sender", label: "交出企业", value: source.waybill.sourceLegalName }, { key: "arrived", label: "实际到达", value: at(source.waybill.arrivedAt) },
    { key: "pickup", label: "原实际接回", value: source.options.receiverExecution.pickupId }, { key: "plan", label: "逆向计划版本", value: source.options.receiverExecution.planVersion },
    { key: "flow", label: "本次接收段", value: source.options.receiverExecution.flowId }, { key: "node", label: "原中转节点", value: `${source.options.node.id} · 版本 ${source.options.node.version}` }
  ]} /></ListSection>;
}
export function ReverseReceivingPage() {
  const { params } = useExceptionsNavigation(), { queryKey } = useCoreRequest();
  return <ReceivingList key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} planId={Id.parse(params.planId)} flowId={Id.parse(params.flowId)} />;
}
function ReceivingList({ enterpriseId, planId, flowId }: { enterpriseId: string; planId: string; flowId: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate, params } = useExceptionsNavigation(), receiverCommissionId = params.receiverCommissionId, [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "reverse-receiving", enterpriseId, planId, flowId, receiverCommissionId, offset, limit], query = useQuery({ queryKey: key,
    enabled: can("handovers:read"), meta: { liveRefresh: false }, queryFn: ({ signal }) => readReverseReceiving(request, enterpriseId, planId, flowId, { offset, limit, receiverCommissionId }, signal) });
  return <CorePage title="逆向中转接收" summary="先预留存储并完成实际卸货，再由不同办理人确认实收。" actions={[
    { id: "back", kind: "navigate", label: "原逆向计划", slot: "navigation", permissions: permit("plans:read"), to: receiverCommissionId ? destination("transport-plans-received", { enterpriseId, recordId: receiverCommissionId }) : destination("transport-reverse-plan-detail", { enterpriseId, recordId: planId }) }
  ]}><ListSection title="本接收段原上段运单"><CoreList query={query} queryKey={key} rowKey="waybillId"
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "原运单", key: "waybill", render: (_, row) => <DataTableText primary={row.number} secondary={`${row.sourceLegalName} · 版本 ${row.waybillRevision}`} /> },
      { title: "实际到达", key: "arrived", render: (_, row) => at(row.arrivedAt) },
      { title: "原货物", key: "cargo", render: (_, row) => row.cargo.map(line => `${line.title} ${line.quantity} ${line.unit}`).join("；") },
      { title: "办理", key: "action", render: (_, row) => <Button disabled={query.isFetching || Boolean(query.error)} onClick={() => navigate(receivingRoute("exceptions-reverse-receiving-waybill", receiverCommissionId), {
        enterpriseId, planId, flowId, ...(receiverCommissionId ? { receiverCommissionId } : {}), waybillId: row.waybillId })}>存储与交接</Button> }
    ]} /></ListSection></CorePage>;
}
export function ReverseReceivingWaybillPage() {
  const { params } = useExceptionsNavigation(), { queryKey } = useCoreRequest();
  return <ReceivingWaybillWorkspace key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} planId={Id.parse(params.planId)}
    flowId={Id.parse(params.flowId)} waybillId={Id.parse(params.waybillId)} />;
}
function ReceivingWaybillWorkspace({ enterpriseId, planId, flowId, waybillId }: { enterpriseId: string; planId: string; flowId: string; waybillId: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate, params } = useExceptionsNavigation(), receiverCommissionId = params.receiverCommissionId, [stayOffset, setStayOffset] = useState(0), [handoverOffset, setHandoverOffset] = useState(0);
  const sourceQuery = useQuery({ queryKey: [...queryKey, "reverse-receiving-waybill", enterpriseId, planId, flowId, waybillId, receiverCommissionId], enabled: can("handovers:read"),
    meta: { liveRefresh: false }, queryFn: ({ signal }) => readReverseReceivingWaybill(request, enterpriseId, planId, flowId, waybillId, signal, receiverCommissionId) });
  const source = sourceQuery.error || sourceQuery.isFetching ? undefined : sourceQuery.data, base = { enterpriseId, planId, flowId, waybillId, ...(receiverCommissionId ? { receiverCommissionId } : {}) };
  const stayKey = [...queryKey, "reverse-waybill-stays", enterpriseId, waybillId, stayOffset], stays = useQuery({ queryKey: stayKey, enabled: Boolean(source),
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = HandoversPage.parse(await request(`/enterprises/${enterpriseId}/handovers`, { signal, params: { kind: "stay", waybillId, offset: stayOffset, limit: 20 } }));
      if (value.rows.some(row => row.kind !== "stay" || row.value.waybillId !== waybillId)) throw new Error("原存储列表不属于本上段运单"); return value;
    } });
  const handoverKey = [...queryKey, "reverse-waybill-handovers", enterpriseId, waybillId, handoverOffset], handovers = useQuery({ queryKey: handoverKey, enabled: Boolean(source),
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = HandoversPage.parse(await request(`/enterprises/${enterpriseId}/handovers`, { signal, params: { kind: "handover", waybillId, offset: handoverOffset, limit: 20 } }));
      if (value.rows.some(row => row.kind !== "handover" || row.value.waybillId !== waybillId)) throw new Error("原交接列表不属于本上段运单"); return value;
    } });
  return <CorePage title="逆向存储与交接" summary="存储预留、实际作业和双签结果分别沿原记录核对。" actions={[
    { id: "back", kind: "navigate", label: "本段接收运单", slot: "navigation", to: destination(receivingRoute("exceptions-reverse-receiving", receiverCommissionId), { enterpriseId, planId, flowId, ...(receiverCommissionId ? { receiverCommissionId } : {}) }) },
    { id: "stay", kind: "navigate", label: "准备存储草稿", permissions: permit("handovers:manage"), disabled: !source,
      to: destination(receivingRoute("exceptions-reverse-transfer-edit", receiverCommissionId), { ...base, kind: "stay", recordId: "new" }) },
    { id: "handover", kind: "navigate", label: "准备交出草稿", permissions: permit("handovers:manage"), disabled: !source || source.waybill.state !== "arrived" || source.waybill.sourceEnterpriseId !== enterpriseId,
      to: destination(receivingRoute("exceptions-reverse-transfer-edit", receiverCommissionId), { ...base, kind: "handover", recordId: "new" }) }
  ]}><QueryState loading={sourceQuery.isPending || sourceQuery.isFetching} error={sourceQuery.error} onRetry={() => sourceQuery.refetch({ throwOnError: true })}>
    {source && <><SourceFacts source={source} /><ListSection title="本运单原存储"><CoreList<HandoverRecord> query={stays} queryKey={stayKey} rowKey={row => row.value.id}
      pagination={{ offset: stayOffset, limit: 20, onChange: setStayOffset }} columns={[
        { title: "存储区域", key: "location", render: (_, row) => row.kind === "stay" ? row.value.locationCode : "原对象类型待核" },
        { title: "状态", key: "state", render: (_, row) => states[row.value.state] ?? row.value.state },
        { title: "接收段", key: "scope", render: (_, row) => row.kind === "stay" ? row.value.reverseTransfer?.receiver.flowId ?? "其他原接收依据" : "待核" },
        { title: "办理", key: "action", render: (_, row) => {
          const matches = row.kind === "stay" && reverseStayMatches(row.value, source, enterpriseId);
          return <><Button onClick={() => navigate("handovers-detail", { enterpriseId, kind: "stay", recordId: row.value.id })}>原预留与实收</Button>
            {matches && row.value.state === "draft" && <Button disabled={!can("handovers:manage")} onClick={() => navigate(receivingRoute("exceptions-reverse-transfer-edit", receiverCommissionId), { ...base, kind: "stay", recordId: row.value.id })}>修改草稿</Button>}
            {matches && ["reserved", "received"].includes(row.value.state) && <Button onClick={() => navigate("exceptions-reverse-station-task", {
              enterpriseId, stayId: row.value.id, process: row.value.state === "reserved" ? "unload" : "load", recordId: "new" })}>{row.value.state === "reserved" ? "卸货作业" : "下段装车作业"}</Button>}</>;
        } }
      ]} /></ListSection><ListSection title="本运单原交接"><CoreList<HandoverRecord> query={handovers} queryKey={handoverKey} rowKey={row => row.value.id}
        pagination={{ offset: handoverOffset, limit: 20, onChange: setHandoverOffset }} columns={[
          { title: "原交接", key: "handover", render: (_, row) => <DataTableText primary={row.value.id} secondary={`修订 ${row.value.revision}`} /> },
          { title: "状态", key: "state", render: (_, row) => states[row.value.state] ?? row.value.state },
          { title: "办理", key: "action", render: (_, row) => <><Button onClick={() => navigate("handovers-detail", { enterpriseId, kind: "handover", recordId: row.value.id })}>提交与双签</Button>
            {row.kind === "handover" && row.value.state === "draft" && row.value.reverseTransfer && sameReverseExecution(row.value.reverseTransfer.receiver, source.options.receiverExecution)
              && <Button disabled={!can("handovers:manage")} onClick={() => navigate(receivingRoute("exceptions-reverse-transfer-edit", receiverCommissionId), { ...base, kind: "handover", recordId: row.value.id })}>修改草稿</Button>}</> }
        ]} /></ListSection></>}
  </QueryState></CorePage>;
}
export function ReverseTransferEditorPage() {
  const { params } = useExceptionsNavigation(), { queryKey } = useCoreRequest();
  const kind = params.kind === "stay" ? "stay" : params.kind === "handover" ? "handover" : undefined;
  if (!kind) throw new Error("当前不是原逆向存储或交接草稿");
  return <TransferEditor key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} planId={Id.parse(params.planId)} flowId={Id.parse(params.flowId)}
    waybillId={Id.parse(params.waybillId)} kind={kind} id={params.recordId === "new" ? "new" : Id.parse(params.recordId)} />;
}
function TransferEditor({ enterpriseId, planId, flowId, waybillId, kind, id }: { enterpriseId: string; planId: string; flowId: string; waybillId: string; kind: "stay" | "handover"; id: string }) {
  const { request, queryKey } = useCoreRequest(), { can, params } = useExceptionsNavigation(), receiverCommissionId = params.receiverCommissionId, [form] = Form.useForm<Values>(), initialized = useRef(false), [basisRevision, setBasisRevision] = useState<number>();
  const isNew = id === "new", operation = useReverseDraftOperation({ enterpriseId, kind, planId, flowId, waybillId, receiverCommissionId, recordId: isNew ? undefined : id });
  const body = kind === "stay" ? SaveStationStay : SaveHandover;
  const query = useQuery({ queryKey: [...queryKey, "reverse-transfer-editor", enterpriseId, planId, flowId, waybillId, receiverCommissionId, kind, id],
    enabled: can("handovers:read") && operation.ready && !operation.unknown && !operation.receipt, meta: { liveRefresh: false }, staleTime: Infinity,
    refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const source = await readReverseReceivingWaybill(request, enterpriseId, planId, flowId, waybillId, signal, receiverCommissionId);
      const previous = isNew ? undefined : HandoverRecordSchema.parse(await request(recordPath(enterpriseId, kind, id), { signal }));
      if (previous && (previous.kind !== kind || previous.value.id !== id || previous.value.operatorEnterpriseId !== enterpriseId || previous.value.state !== "draft"
        || !("waybillId" in previous.value) || previous.value.waybillId !== waybillId
        || !("reverseTransfer" in previous.value) || !previous.value.reverseTransfer || !sameReverseExecution(previous.value.reverseTransfer.receiver, source.options.receiverExecution)
        || !sameReverseExecution(previous.value.reverseTransfer.source, source.waybill.sourceExecution))) throw new Error("原草稿不属于本逆向段、上段运单或办理企业");
      return { source, previous };
    } });
  const data = query.error ? undefined : query.data, source = data?.source, previous = data?.previous;
  const stationId = Form.useWatch("stationId", form) as string | undefined, stationStayId = Form.useWatch("stationStayId", form) as string | undefined;
  const selectedId = kind === "stay" ? stationId : stationStayId, selectedKind = kind === "stay" ? "station" : "stay";
  const selected = useQuery({ queryKey: [...queryKey, "reverse-transfer-station", enterpriseId, selectedKind, selectedId], enabled: can("handovers:read") && Boolean(selectedId) && !operation.unknown,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const record = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, selectedKind, selectedId!), { signal }));
      if (record.kind !== selectedKind || record.value.id !== selectedId || record.value.operatorEnterpriseId !== enterpriseId) throw new Error("原场站或存储不属于当前办理企业"); return record;
    } });
  const unavailable = !can("handovers:manage") || !source || query.isFetching || !isNew && (!previous || previous.value.revision !== basisRevision)
    || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("handovers:manage"), disabled: unavailable, onSave: async values => {
    if (unavailable || !source || !selectedId || selected.error || selected.isFetching) throw new Error("请核对当前原逆向来源及接收场站");
    const current = { ...form.getFieldsValue(true), ...values }, fresh = await readReverseReceivingWaybill(request, enterpriseId, planId, flowId, waybillId, undefined, receiverCommissionId);
    assertReceivingUnchanged(source, fresh);
    if (current.expectedWaybillRevision !== fresh.waybill.waybillRevision || !sameReverseExecution(ReverseExecutionReference.parse(current.receiverExecution), fresh.options.receiverExecution))
      throw new Error("请明确核对并采用当前原运单与接收版本");
    const record = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, selectedKind, selectedId)));
    const fields = Object.fromEntries(Object.keys(body.shape).filter(key => key in current).map(key => [key, current[key]]));
    const common = { operationId: crypto.randomUUID(), expectedRevision: isNew ? 0 : basisRevision, ...(isNew ? {} : { id }), waybillId,
      receiverCommissionId: fresh.options.receiverExecution.commission?.id ?? null, receiverExecution: current.receiverExecution };
    if (kind === "stay") {
      if (record.kind !== "station" || record.value.id !== selectedId || record.value.operatorEnterpriseId !== enterpriseId || record.value.state !== "active"
        || record.value.revision !== current.expectedStationRevision || record.value.node.id !== fresh.options.node.id || record.value.node.version !== fresh.options.node.version)
        throw new Error("请选择本中转节点的已启用场站并采用准确版本");
      return operation.execute(`/enterprises/${enterpriseId}/station-stays`, SaveStationStay.parse({ ...fields, ...common }));
    }
    if (fresh.waybill.state !== "arrived" || record.kind !== "stay" || record.value.id !== selectedId || record.value.state !== "reserved" || record.value.revision !== current.expectedStayRevision
      || !reverseStayMatches(record.value, fresh, enterpriseId)) throw new Error("须沿本段准确存储预留和实际到达运单准备交接");
    const command = SaveHandover.parse({ ...fields, ...common, receiverEnterpriseId: fresh.options.receiverEnterpriseId, expectedWaybillRevision: current.expectedWaybillRevision });
    if (command.lines.some(line => !fresh.waybill.positions.some(position => position.id === line.positionId && position.revision === line.expectedRevision)))
      throw new Error("所选原保管位置或版本已变化，请保留数量与计量依据后重新核对");
    return operation.execute(`/enterprises/${enterpriseId}/handovers`, command);
  } });
  const disabled = unavailable || editor.busy;
  const populate = (value: NonNullable<typeof data>) => {
    const previousValue = value.previous?.value as unknown as Values | undefined;
    form.setFieldsValue({ receiverCommissionId: null, reservedCapacity: [], lines: [], photos: [],
      ...Object.fromEntries(Object.keys(body.shape).filter(key => previousValue && key in previousValue).map(key => [key, previousValue![key]])),
      waybillId, receiverExecution: value.source.options.receiverExecution,
      expectedWaybillRevision: value.previous?.kind === "handover" ? value.previous.value.waybillRevision : value.source.waybill.waybillRevision,
      ...(value.previous?.kind === "stay" ? { expectedStationRevision: value.previous.value.stationRevision } : {}) });
    setBasisRevision(value.previous?.value.revision); initialized.current = true; editor.markClean();
  };
  useEffect(() => { if (!initialized.current && data && !operation.unknown) populate(data); }, [data, operation.unknown]);
  const adoptPosition = (index: number, revision: number) => { form.setFieldValue(["lines", index, "expectedRevision"], revision); editor.formProps.onValuesChange?.({}, form.getFieldsValue()); };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "原存储与交接", slot: "navigation",
    to: destination(receivingRoute("exceptions-reverse-receiving-waybill", receiverCommissionId), { enterpriseId, planId, flowId, waybillId, ...(receiverCommissionId ? { receiverCommissionId } : {}) }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原保存", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt) {
    actions.push({ id: "save", kind: "save", label: "保存草稿", form, onSave: editor.submit, permissions: permit("handovers:manage"), emphasis: "primary", disabled },
      { id: "refresh", kind: "command", label: "重读来源版本", disabled: operation.busy || editor.busy, execute: async () => {
        await query.refetch({ throwOnError: true }); if (selectedId) await selected.refetch({ throwOnError: true });
      } });
    if (!isNew) actions.push({ id: "reload", kind: "command", label: "重新读取草稿", disabled: operation.busy || editor.busy,
      confirmation: editor.dirty ? "放弃未保存输入并重新读取原草稿？" : undefined, execute: async () => {
        const result = await query.refetch({ throwOnError: true }); if (!result.data) throw new Error("未取得原草稿"); form.resetFields(); populate(result.data);
      } });
  }
  const positions = source?.waybill.positions.map(position => ({ ...position, title: source.waybill.cargo.find(line => line.lineId === position.lineId)!.title,
    unit: source.waybill.cargo.find(line => line.lineId === position.lineId)!.unit })) ?? [];
  return <Form form={form} layout="vertical" disabled={disabled} {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={`${isNew ? "准备" : "修改"}逆向${kind === "stay" ? "存储" : "交出"}草稿`} summary="保存后再分别办理预留、实际作业、提交和双签。" actions={actions}>
      <HandoverFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {source && <><SourceFacts source={source} /><FormSection title="原接收依据">
          <Form.Item name="expectedWaybillRevision" label="采用的原运单版本" rules={[{ required: true }]}><SourceRevisionChoice currentRevision={source.waybill.waybillRevision} disabled={disabled} /></Form.Item>
          {kind === "stay" ? <><Form.Item name="stationId" label="本节点已启用场站" rules={[{ required: true }]}><HandoverChoice enterpriseId={enterpriseId} kind="station" state="active" disabled={disabled || !isNew} /></Form.Item>
            <Form.Item name="expectedStationRevision" label="采用的场站版本" rules={[{ required: true }]}><SourceRevisionChoice currentRevision={selected.data?.kind === "station" && !selected.error ? selected.data.value.revision : undefined} disabled={disabled || selected.isFetching} /></Form.Item>
            {dateField(["from"], "预留开始", disabled)}{dateField(["until"], "预计离库", disabled)}{textField(["locationCode"], "存储区域或货位", 160, disabled)}
          </> : <><Form.Item name="stationStayId" label="本运单原存储预留" rules={[{ required: true }]}><HandoverChoice enterpriseId={enterpriseId} kind="stay" state="reserved" waybillId={waybillId} disabled={disabled || !isNew} /></Form.Item>
            <Form.Item name="expectedStayRevision" label="采用的存储版本" rules={[{ required: true }]}><SourceRevisionChoice currentRevision={selected.data?.kind === "stay" && !selected.error ? selected.data.value.revision : undefined} disabled={disabled || selected.isFetching} /></Form.Item>
            {dateField(["occurredAt"], "实际交出时间", disabled)}</>}
          {selectedId && <QueryState loading={selected.isPending || selected.isFetching} error={selected.error} onRetry={() => selected.refetch({ throwOnError: true })}>
            {selected.data?.kind === "stay" && source && !reverseStayMatches(selected.data.value, source, enterpriseId) && <Alert type="warning" title="所选存储属于其他原接收范围" description="请选择本逆向段、同次接回及本上段运单的原预留。" />}
          </QueryState>}
        </FormSection>
        {kind === "stay" ? <FormSection title="分维度预留存储"><CapacityFields name={["reservedCapacity"]} disabled={disabled} /></FormSection>
          : <><CargoFields measured disabled={disabled} positions={positions} positionLabel="本运单原实到保管位置" onPosition={adoptPosition} />
            <FormSection title="现场照片依据"><Form.List name="photos">{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`照片 ${item.name + 1}`}>
              {noteField([item.name], "原照片或影像凭据", disabled)}<Button disabled={disabled} onClick={() => remove(item.name)}>移除本项</Button></FormSection>)}
              <Button disabled={disabled || fields.length >= 30} onClick={() => add("")}>添加照片依据</Button></>}</Form.List></FormSection></>}
        <FormSection title="办理依据">{noteField(["evidence"], "真实依据与说明", disabled)}</FormSection></>}
      </QueryState>
    </CorePage></Form>;
}

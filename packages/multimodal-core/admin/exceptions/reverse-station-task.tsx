/** 原逆向存储的卸货/装车准备页；人员设备培训、排程和实际完成仍由原场站服务决定。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, ListSection, QueryState, Select, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { HandoverRecordSchema, HandoversPage, type HandoverRecord } from "../../src/handovers/contracts";
import { SaveStationTask } from "../../src/handovers/station-contracts";
import { Id } from "../../src/enterprise-contracts";
import { CargoFields, StaffingFields, dateField, noteField } from "../handovers/fields";
import { cargoUnitOptions, HandoverFeedback, processes, recordPath, states } from "../handovers/shared";
import { useReverseDraftOperation } from "./reverse-transfer-operation";
import { assertTaskPreparationUnchanged, readReverseTaskPreparation, sameReverseExecution, type TaskPreparation } from "./reverse-transfer-source";
import { destination, permit, useExceptionsNavigation } from "./shared";

type Values = Record<string, unknown>;
export function ReverseStationTaskPage() {
  const { params } = useExceptionsNavigation(), { queryKey } = useCoreRequest();
  const process = params.process === "unload" ? "unload" : params.process === "load" ? "load" : undefined;
  if (!process) throw new Error("当前不是原逆向卸货或下段装车入口");
  return <TaskEditor key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} stayId={Id.parse(params.stayId)} process={process}
    id={params.recordId === "new" ? "new" : Id.parse(params.recordId)} />;
}
function TaskEditor({ enterpriseId, stayId, process, id }: { enterpriseId: string; stayId: string; process: "unload" | "load"; id: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = useExceptionsNavigation(), [form] = Form.useForm<Values>(), initialized = useRef(false);
  const [basisRevision, setBasisRevision] = useState<number>(), [adopted, setAdopted] = useState<TaskPreparation>(), [offset, setOffset] = useState(0);
  const isNew = id === "new", operation = useReverseDraftOperation({ enterpriseId, kind: "task", stayId, process, recordId: isNew ? undefined : id });
  const selectedOutbound = Form.useWatch("outboundWaybillId", form) as string | null | undefined, outboundWaybillId = process === "load" && selectedOutbound ? selectedOutbound : undefined;
  const preparation = useQuery({ queryKey: [...queryKey, "reverse-station-task-source", enterpriseId, stayId, process, outboundWaybillId],
    enabled: can("handovers:read") && operation.ready && !operation.unknown && !operation.receipt, meta: { liveRefresh: false }, staleTime: Infinity,
    refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: ({ signal }) => readReverseTaskPreparation(request, enterpriseId, stayId, process, outboundWaybillId, signal) });
  const record = useQuery({ queryKey: [...queryKey, "reverse-station-task-draft", enterpriseId, stayId, process, id],
    enabled: !isNew && can("handovers:read") && operation.ready && !operation.unknown && !operation.receipt, meta: { liveRefresh: false }, staleTime: Infinity,
    refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const value = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, "task", id), { signal }));
      if (value.kind !== "task" || value.value.id !== id || value.value.stayId !== stayId || value.value.process !== process
        || value.value.operatorEnterpriseId !== enterpriseId || value.value.state !== "draft" || !value.value.reverseTransfer || value.value.projectTransfer)
        throw new Error("原作业草稿不属于本逆向存储、工序或办理企业");
      return value.value;
    } });
  const tasksKey = [...queryKey, "reverse-stay-tasks", enterpriseId, stayId, offset], tasks = useQuery({ queryKey: tasksKey, enabled: can("handovers:read"),
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = HandoversPage.parse(await request(`/enterprises/${enterpriseId}/handovers`, { signal, params: { kind: "task", stayId, offset, limit: 20 } }));
      if (value.rows.some(row => row.kind !== "task" || row.value.stayId !== stayId || !row.value.reverseTransfer || row.value.projectTransfer))
        throw new Error("原作业列表不属于本逆向存储"); return value;
    } });
  const current = preparation.error || preparation.isFetching ? undefined : preparation.data, previous = record.error ? undefined : record.data;
  const blocked = !can("handovers:manage") || !current || !isNew && (!previous || record.isFetching || previous.revision !== basisRevision)
    || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("handovers:manage"), disabled: blocked, onSave: async values => {
    if (blocked || !current || !adopted) throw new Error("请先核对并采用原存储、场站和货物来源");
    const fresh = await readReverseTaskPreparation(request, enterpriseId, stayId, process, outboundWaybillId);
    assertTaskPreparationUnchanged(adopted, fresh);
    if (previous?.reverseTransfer && (!sameReverseExecution(previous.reverseTransfer.source, fresh.sourceExecution)
      || !sameReverseExecution(previous.reverseTransfer.receiver, fresh.receiverExecution))) throw new Error("原作业草稿不能改用其他逆向执行版本");
    const fields = { ...form.getFieldsValue(true), ...values }, body = Object.fromEntries(Object.keys(SaveStationTask.shape).filter(key => key in fields).map(key => [key, fields[key]]));
    const command = SaveStationTask.parse({ ...body, operationId: crypto.randomUUID(), ...(isNew ? {} : { id }), expectedRevision: isNew ? 0 : basisRevision,
      stayId, process, outboundWaybillId: outboundWaybillId ?? null, qualityId: null });
    if (process === "load" && !fresh.outboundWaybillId || command.lines.some(line => !fresh.positions.some(position => position.id === line.positionId
      && position.revision === line.expectedRevision && position.unit === command.unit))) throw new Error("请核对本次原位置版本、货物单位和已预留下段运单");
    return operation.execute(`/enterprises/${enterpriseId}/station-tasks`, command);
  } });
  const disabled = blocked || editor.busy;
  const populate = (previous?: NonNullable<typeof record.data>) => {
    const value = previous as unknown as Values | undefined;
    form.setFieldsValue({ stayId, process, outboundWaybillId: null, qualityId: null, lines: [], priority: 3, assignedUserIds: [], equipment: [], training: [], predecessorIds: [],
      ...Object.fromEntries(Object.keys(SaveStationTask.shape).filter(key => value && key in value).map(key => [key, value![key]])) });
    setBasisRevision(previous?.revision); setAdopted(undefined); initialized.current = true; editor.markClean();
  };
  useEffect(() => { if (!initialized.current && (isNew || previous) && !operation.unknown) populate(previous); }, [previous, isNew, operation.unknown]);
  const adoptPosition = (index: number, revision: number) => { form.setFieldValue(["lines", index, "expectedRevision"], revision); editor.formProps.onValuesChange?.({}, form.getFieldsValue()); };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "原存储资料", slot: "navigation", to: destination("handovers-detail", { enterpriseId, kind: "stay", recordId: stayId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原保存", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt) {
    actions.push({ id: "save", kind: "save", label: "保存作业草稿", form, onSave: editor.submit, permissions: permit("handovers:manage"), emphasis: "primary",
      disabled: disabled || !adopted || process === "load" && !outboundWaybillId },
      { id: "refresh", kind: "command", label: "重读作业来源", disabled: operation.busy || editor.busy, execute: () => preparation.refetch({ throwOnError: true }) });
    if (!isNew) actions.push({ id: "reload", kind: "command", label: "重新读取草稿", disabled: operation.busy || editor.busy,
      confirmation: editor.dirty ? "放弃未保存输入并重新读取原作业草稿？" : undefined, execute: async () => {
        const result = await record.refetch({ throwOnError: true }); if (!result.data) throw new Error("未取得原作业草稿"); form.resetFields(); populate(result.data);
      } });
  }
  return <Form form={form} layout="vertical" disabled={disabled} {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={`${isNew ? "准备" : "修改"}逆向${processes[process]}作业`} summary="保存后再排程、接单和据实登记开始、进度及完成。" actions={actions}>
      <HandoverFeedback operation={operation} error={editor.error} />
      <QueryState loading={!isNew && (record.isPending || record.isFetching)} error={record.error} onRetry={() => record.refetch({ throwOnError: true })}>
        {process === "load" && <FormSection title="原下段装车运单"><Form.Item name="outboundWaybillId" label="本存储已获权的下段运单" rules={[{ required: true }]}>
          <Select disabled={operation.busy || operation.unknown || editor.busy || !can("handovers:manage") || Boolean(operation.receipt) || preparation.isFetching}
            options={preparation.error ? [] : preparation.data?.outboundWaybills.map(row => ({ value: row.id, label: `${row.number} · 版本 ${row.revision}` })) ?? []} /></Form.Item>
          <Alert type="info" title="先在原下段运单预留同批实收货物" description="本页只列原场站实收来源及双签后继的运单预留量。场站仍由本企业实际作业，完成后由运单承运方据实装载。" />
        </FormSection>}
        <QueryState loading={preparation.isPending || preparation.isFetching} error={preparation.error} onRetry={() => preparation.refetch({ throwOnError: true })}>
          {current && <><ListSection title="原存储和场站依据"><RecordFacts items={[
            { key: "stay", label: "原存储", value: current.stayId }, { key: "stayRevision", label: "存储版本", value: current.stayRevision },
            { key: "station", label: "原场站", value: current.stationId }, { key: "stationRevision", label: "场站版本", value: current.stationRevision },
            { key: "pickup", label: "原同批接回", value: current.receiverExecution.pickupId }, { key: "flow", label: "原接收段", value: current.receiverExecution.flowId }
          ]} /><Button disabled={disabled || process === "load" && !outboundWaybillId} onClick={() => {
            setAdopted(current); editor.formProps.onValuesChange?.({}, form.getFieldsValue());
          }}>核对并采用当前来源</Button>{adopted && <p>已采用存储版本 {adopted.stayRevision}、场站版本 {adopted.stationRevision}；原位置版本逐行核对。</p>}</ListSection>
          <FormSection title="原工序与安排"><Form.Item name="unit" label="原货物单位" rules={[{ required: true }]}><Select disabled={disabled} options={cargoUnitOptions} /></Form.Item>
            {dateField(["from"], "排程开始", disabled)}{dateField(["until"], "排程结束", disabled)}<Form.Item name="priority" label="优先级" rules={[{ required: true }]}>
              <Select disabled={disabled} options={[1, 2, 3, 4, 5].map(value => ({ value, label: String(value) }))} /></Form.Item>
          </FormSection><CargoFields disabled={disabled} positions={current.positions} positionLabel={process === "unload" ? "原上段实到位置" : "下段运单已预留位置"} onPosition={adoptPosition} />
          <StaffingFields enterpriseId={enterpriseId} disabled={disabled} /><FormSection title="同存储前序作业"><Form.List name="predecessorIds">{(fields, { add, remove }) => <>
            {fields.map(item => <FormSection key={item.key} title={`前序 ${item.name + 1}`}><Form.Item name={item.name} label="原同存储作业" rules={[{ required: true }]}>
              <Select disabled={disabled || tasks.isFetching || Boolean(tasks.error)} options={tasks.error ? [] : tasks.data?.rows.filter(row => row.kind === "task" && row.value.id !== id).map(row => ({
                value: row.value.id, label: row.kind === "task" ? `${processes[row.value.process]} · ${states[row.value.state]} · ${row.value.id}` : row.value.id })) ?? []} /></Form.Item>
              <Button disabled={disabled} onClick={() => remove(item.name)}>移除前序</Button></FormSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add(undefined)}>添加前序</Button>
          </>}</Form.List></FormSection><FormSection title="办理依据">{noteField(["evidence"], "真实作业安排依据", disabled)}</FormSection></>}
        </QueryState>
      </QueryState>
      <ListSection title="本存储原作业"><CoreList<HandoverRecord> query={tasks} queryKey={tasksKey} rowKey={row => row.value.id}
        pagination={{ offset, limit: 20, onChange: setOffset }} columns={[
          { title: "原作业", key: "task", render: (_, row) => <DataTableText primary={row.kind === "task" ? processes[row.value.process] : "原对象类型待核"} secondary={`修订 ${row.value.revision}`} /> },
          { title: "状态", key: "state", render: (_, row) => states[row.value.state] ?? row.value.state },
          { title: "办理", key: "action", render: (_, row) => <><Button onClick={() => navigate("handovers-detail", { enterpriseId, kind: "task", recordId: row.value.id })}>排程与实际作业</Button>
            {row.kind === "task" && row.value.state === "draft" && ["unload", "load"].includes(row.value.process) && <Button disabled={!can("handovers:manage") || editor.dirty || operation.unknown || operation.busy}
              onClick={() => navigate("exceptions-reverse-station-task", { enterpriseId, stayId, process: row.value.process, recordId: row.value.id })}>修改草稿</Button>}</> }
        ]} /></ListSection>
    </CorePage></Form>;
}

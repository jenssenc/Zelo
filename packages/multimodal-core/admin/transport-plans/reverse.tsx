/** 原实际接回的逆向组织页面；沿公共表单/详情和原操作持久化，未知结果锁定完整原命令。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, ListSection, QueryState, Table, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { ExceptionsPage, type ExceptionRecord } from "../../src/exceptions/contracts";
import { ConfirmTransportPlan, PlanRecordSchema, PlansPage, PlansReceiptLookup, PlansReceiptSchema, ReversePlanPreparation,
  SaveReverseTransportPlan, type ReversePlanSource } from "../../src/transport-plans/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { at, destination, noteField, permit, PlanFacts, PlanRecordFacts, PlansFeedback, planStates, usePlansNavigation } from "./shared";

type Values = Record<string, unknown>;
type SaveCommand = ReturnType<typeof SaveReverseTransportPlan.parse>;
type ConfirmCommand = ReturnType<typeof ConfirmTransportPlan.parse>;
export function useReversePlanOperation(enterpriseId: string, action: "save_reverse_plan" | "confirm_reverse_plan", recordId?: string, pickupId?: string, changeRequestId?: string) {
  const original = useRef<SaveCommand | ConfirmCommand | undefined>(undefined);
  return useMultimodalOriginalOperation({ module: `reverse-plan-${action}`, receipt: input => {
    const receipt = PlansReceiptSchema.parse(input), command = original.current, first = receipt.records[0];
    if (!command || receipt.action !== action || receipt.records.some(reference => reference.kind !== "reverse_plan")
      || first.revision !== command.expectedRevision + 1 || first.state !== (action === "save_reverse_plan" ? "draft" : "confirmed")
      || recordId && first.id !== recordId || action === "save_reverse_plan" && "pickupId" in command && command.pickupId !== pickupId)
      throw new Error("返回结果与完整原逆向计划命令不符");
    return receipt;
  }, lookup: PlansReceiptLookup.parse, identity: receipt => ({ id: receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }),
  recovery: { command: input => {
    if (action === "save_reverse_plan") {
      const command = SaveReverseTransportPlan.parse(input);
      if (command.pickupId !== pickupId || command.id !== recordId || command.changeRequestId !== changeRequestId) throw new Error("原逆向草稿命令的接回、变更或对象来源不符");
      original.current = command; return command;
    }
    const command = ConfirmTransportPlan.parse(input); original.current = command; return command;
  }, lookup: (request, operationId, input) => {
    const command = action === "save_reverse_plan" ? SaveReverseTransportPlan.parse(input) : ConfirmTransportPlan.parse(input);
    if (command.operationId !== operationId) throw new Error("原逆向命令与操作号不符");
    return request(`/enterprises/${enterpriseId}/reverse-transport-plans/observe`, { method: "post", retryAuthentication: false,
      data: action === "save_reverse_plan" ? { action, command } : { action, id: recordId, command } });
  } } }, recordId, enterpriseId);
}
function ReverseSourceFacts({ source }: { source: ReversePlanSource }) {
  const node = (id: string, version: number) => source.nodes.find(value => value.reference.id === id && value.reference.version === version)?.title ?? "原节点名称未提供";
  return <><ListSection title="已确认接回与最终接收"><RecordFacts items={[
    { key: "pickup", label: "实际接回时间", value: at(source.occurredAt) }, { key: "carrier", label: "承运人", value: source.carrier.legalName },
    { key: "from", label: "原接回地", value: node(source.pickupNode.id, source.pickupNode.version) },
    { key: "to", label: "最终接收地", value: node(source.receiver.node.id, source.receiver.node.version) }, { key: "receiver", label: "最终接收人", value: source.receiver.name },
    { key: "payer", label: "费用承担", value: source.fees.payer === "customer" ? "客户承担" : "原合同承运方承担" },
    { key: "fees", label: "双方费用依据", value: source.fees.basis, wide: true }, { key: "authority", label: "接收授权依据", value: source.receiver.authorityEvidence, wide: true }
  ]} /></ListSection><ListSection title="原同批接回货物"><Table rowKey="positionId" dataSource={source.origins} pagination={false} columns={[
    { title: "原货物行", dataIndex: "lineId" }, { title: "接回量", key: "quantity", render: (_, line) => `${line.quantity} ${line.unit}` },
    { title: "原签收分配", dataIndex: "deliveredPositionId" }
  ]} /></ListSection><PlanFacts plan={source} origin="原实际接回量，不计新首接" /></>;
}
export function ReversePlansPage() {
  const { params } = usePlansNavigation(); return <ReversePlansList key={`${params.enterpriseId}:${params.orderId}`} />;
}
function ReversePlansList() {
  const { params, can, navigate } = usePlansNavigation(), { enterpriseId, orderId } = params, { request, queryKey } = useCoreRequest();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [pickupOffset, setPickupOffset] = useState(0), [pickupLimit, setPickupLimit] = useState(20);
  const key = [...queryKey, "reverse-plans", enterpriseId, orderId, offset, limit], query = useQuery({ queryKey: key,
    queryFn: async ({ signal }) => PlansPage.parse(await request(`/enterprises/${enterpriseId}/transport-plans`, { signal, params: { kind: "reverse_plan", orderId, offset, limit } })) });
  const pickupsKey = [...queryKey, "reverse-plan-pickups", enterpriseId, orderId, pickupOffset, pickupLimit], pickups = useQuery({ queryKey: pickupsKey,
    enabled: can("exceptions:read"), queryFn: async ({ signal }) => ExceptionsPage.parse(await request(`/enterprises/${enterpriseId}/transport-exceptions`,
      { signal, params: { orderId, kind: "disposition", state: "executed", offset: pickupOffset, limit: pickupLimit } })) });
  return <CorePage title="原合同逆向运输" summary="接回量沿原货物账运输，最终接收后才记退回完成。" actions={[
    { id: "back", kind: "navigate", label: "合同运输", slot: "navigation", to: destination("transport-plans-order", { enterpriseId, orderId }) }
  ]}><ListSection title="本合同逆向计划"><CoreList query={query} queryKey={key} rowKey={record => record.value.id}
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "逆向计划", key: "plan", render: (_, record) => <DataTableText primary={record.kind === "reverse_plan" ? `逆向版本 ${record.value.version}` : "原对象类型待核"} secondary={`修订 ${record.value.revision}`} /> },
      { title: "状态", key: "state", render: (_, record) => planStates[record.value.state] }, { title: "更新时间", key: "at", render: (_, record) => at(record.value.updatedAt) },
      { title: "操作", key: "action", render: (_, record) => <Button disabled={record.kind !== "reverse_plan"} onClick={() => navigate("transport-reverse-plan-detail", { enterpriseId, recordId: record.value.id })}>查看办理</Button> }
    ]} /></ListSection>
    <ListSection title="原已执行处置">{can("exceptions:read") ? <CoreList<ExceptionRecord> query={pickups} queryKey={pickupsKey} rowKey={record => record.value.id}
      pagination={{ offset: pickupOffset, limit: pickupLimit, onChange: (next, size) => { setPickupOffset(next); setPickupLimit(size); } }} columns={[
        { title: "接回记录", key: "pickup", render: (_, record) => <DataTableText primary={record.kind === "disposition" ? record.value.reason : "原处置"} secondary={record.kind === "disposition" ? at(record.value.occurredAt) : undefined} /> },
        { title: "处置种类", key: "kind", render: (_, record) => record.kind === "disposition" && record.value.kind === "reverse_delivery" ? "实际接回" : "其他原数量处置" },
        { title: "操作", key: "action", render: (_, record) => <Button disabled={!can("plans:manage") || record.kind !== "disposition" || record.value.kind !== "reverse_delivery"} onClick={() => navigate("transport-reverse-plan-edit", {
          enterpriseId, orderId, pickupId: record.value.id, recordId: "new", mode: "new" })}>准备原同批计划</Button> }
      ]} /> : <Alert type="info" title="读取接回来源需要当前异常读取权限" />}</ListSection>
  </CorePage>;
}
export function ReversePlanEditorPage() {
  const { params } = usePlansNavigation(); return <ReversePlanEditor key={`${params.enterpriseId}:${params.orderId}:${params.pickupId}:${params.recordId}:${params.mode}`} />;
}
function ReversePlanEditor() {
  const { params, can, navigate } = usePlansNavigation(), { enterpriseId, orderId, pickupId, recordId, mode } = params,
    { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const editing = mode === "edit", originalId = editing ? recordId : undefined, operation = useReversePlanOperation(enterpriseId, "save_reverse_plan", originalId, pickupId);
  const query = useQuery({ queryKey: [...queryKey, "reverse-plan-editor", enterpriseId, orderId, pickupId, recordId, mode],
    enabled: operation.ready && !operation.unknown && !operation.receipt, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const prepared = ReversePlanPreparation.parse(await request(`/enterprises/${enterpriseId}/reverse-transport-plan-sources/${pickupId}`, { signal }));
      if (prepared.source.pickupId !== pickupId || prepared.source.orderId !== orderId || prepared.source.enterpriseId !== enterpriseId) throw new Error("原接回来源不属于本合同");
      const previous = recordId === "new" ? undefined : PlanRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-plans/reverse_plan/${recordId}`, { signal }));
      if (!["new", "edit", "successor"].includes(mode) || mode === "new" && recordId !== "new" || mode !== "new" && recordId === "new"
        || previous && (previous.kind !== "reverse_plan" || previous.value.enterpriseId !== enterpriseId || previous.value.orderId !== orderId
          || previous.value.source.pickupId !== pickupId || previous.value.state !== (editing ? "draft" : "confirmed"))) throw new Error("原逆向计划或版本关系不符");
      return { prepared, previous: previous?.kind === "reverse_plan" ? previous.value : undefined };
    } });
  const value = query.data, blocked = !can("plans:manage") || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt) || !value || Boolean(query.error) || query.isFetching;
  const editor = useCoreForm({ form, permissions: permit("plans:manage"), disabled: blocked, onSave: values => {
    if (blocked || !value) throw new Error("请先核对原同批接回和当前可用量");
    return operation.execute(`/enterprises/${enterpriseId}/reverse-transport-plans`, SaveReverseTransportPlan.omit({ operationId: true }).parse({
      ...(originalId ? { id: originalId } : {}), expectedRevision: editing ? value.previous!.revision : 0, pickupId, sourceHash: value.prepared.source.sourceHash,
      basePlanId: editing ? value.previous!.basePlanId : value.previous?.id ?? null, evidence: values.evidence }));
  } });
  useEffect(() => {
    if (!value || editor.dirty || operation.unknown || operation.receipt) return;
    form.setFieldsValue({ evidence: editing ? value.previous?.evidence : undefined }); editor.markClean();
  }, [value, editing, form, editor.markClean, operation.unknown, operation.receipt]);
  const refresh = () => {
    if (editor.dirty || editor.busy || operation.busy || operation.unknown) throw new Error("请先保留当前草稿或核对原结果");
    return query.refetch({ throwOnError: true });
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "逆向运输", slot: "navigation", to: destination("transport-reverse-plans", { enterpriseId, orderId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原保存结果", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "command", label: "查看原逆向计划", execute: async () => navigate("transport-reverse-plan-detail", { enterpriseId, recordId: operation.receipt!.records[0].id }) });
  else actions.push({ id: "refresh", kind: "command", label: "重读原接回量", intent: "refresh", disabled: blocked || editor.dirty || editor.busy, execute: refresh },
    { id: "save", kind: "command", label: "保存逆向计划草稿", permissions: permit("plans:manage"), disabled: blocked || editor.busy, pending: editor.busy,
      emphasis: "primary", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="准备原同批逆向计划" actions={actions}><PlansFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={refresh}>{value && <><ReverseSourceFacts source={value.prepared.source} />
        <ListSection title="当前原位置可用量"><Table rowKey="positionId" dataSource={value.prepared.availability.positions} pagination={false} columns={[
          { title: "原接回位置", dataIndex: "positionId" }, { title: "修订", dataIndex: "revision" }, { title: "当前位置量", dataIndex: "quantity" }, { title: "当前可用量", dataIndex: "available" }
        ]} /></ListSection><ListSection title="本次计划依据">{noteField(["evidence"], "逆向组织依据", blocked || editor.busy)}</ListSection>
      </>}</QueryState></CorePage>
  </Form>;
}
export function ReversePlanDetailPage() {
  const { params } = usePlansNavigation(); return <ReversePlanDetail key={`${params.enterpriseId}:${params.recordId}`} />;
}
function ReversePlanDetail() {
  const { params, can, navigate } = usePlansNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const operation = useReversePlanOperation(enterpriseId, "confirm_reverse_plan", recordId), query = useQuery({ queryKey: [...queryKey, "reverse-plan-detail", enterpriseId, recordId],
    enabled: operation.ready && !operation.unknown && !operation.receipt, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const record = PlanRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-plans/reverse_plan/${recordId}`, { signal }));
      if (record.kind !== "reverse_plan" || record.value.id !== recordId || record.value.enterpriseId !== enterpriseId) throw new Error("原逆向计划关系不符"); return record;
    } });
  const record = query.data, value = record?.value, blocked = !can("plans:confirm") || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt)
    || !value || value.state !== "draft" || Boolean(query.error) || query.isFetching;
  const editor = useCoreForm({ form, permissions: permit("plans:confirm"), disabled: blocked, onSave: values => {
    if (blocked || !value) throw new Error("原逆向草稿当前不可确认");
    return operation.execute(`/enterprises/${enterpriseId}/reverse-transport-plans/${recordId}/confirm`, ConfirmTransportPlan.omit({ operationId: true }).parse({ expectedRevision: value.revision, evidence: values.evidence }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: "逆向运输",
    to: value ? destination("transport-reverse-plans", { enterpriseId, orderId: value.orderId }) : destination("transport-plans-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原确认结果", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前原版本", execute: async () => {
    await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); editor.markClean();
  } });
  else if (value) {
    actions.push({ id: "pickup", kind: "navigate", label: "原接回处置", permissions: permit("exceptions:read"), to: destination("exceptions-detail", { enterpriseId, kind: "disposition", recordId: value.source.pickupId }) });
    if (value.state === "draft") actions.push({ id: "edit", kind: "navigate", label: "更新原草稿", permissions: permit("plans:manage"),
      to: value.continuation
        ? destination("transport-reverse-plan-change-edit", { enterpriseId, orderId: value.orderId, pickupId: value.source.pickupId,
          changeRequestId: value.continuation.requestId, recordId, mode: "edit" })
        : destination("transport-reverse-plan-edit", { enterpriseId, orderId: value.orderId, pickupId: value.source.pickupId, recordId, mode: "edit" }) });
    if (value.state === "confirmed" && can("exceptions:read") && can("exceptions:manage")) actions.push({ id: "proposal", kind: "navigate",
      label: "提出完整后继方案", permissions: [...permit("exceptions:read"), ...permit("exceptions:manage")],
      disabled: query.isFetching || Boolean(query.error) || query.isPlaceholderData || editor.dirty || editor.busy || operation.busy,
      to: destination("transport-reverse-plan-proposal", { enterpriseId, reversePlanId: recordId, recordId: "new", mode: "new" }) });
    if (value.state === "draft") actions.push({ id: "confirm", kind: "command", label: "确认逆向计划", permissions: permit("plans:confirm"), disabled: blocked || editor.busy,
      pending: editor.busy, emphasis: "primary", confirmation: "确认沿原同批接回、双方已确认路径和当前可用量安排运输？本次确认不代表已发运或退回完成。",
      execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  }
  const refresh = () => {
    if (editor.dirty || editor.busy || operation.busy || operation.unknown) throw new Error("请先保留当前确认依据或核对原结果"); return query.refetch({ throwOnError: true });
  };
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="原逆向运输计划" status={value ? planStates[value.state] : undefined}
      onBack={() => value ? navigate("transport-reverse-plans", { enterpriseId, orderId: value.orderId }) : navigate("transport-plans-enterprise", { enterpriseId })}
      header={<CorePage<Values> title="原逆向运输计划" actions={actions}>{null}</CorePage>}><PlansFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={refresh}>{record && <PlanRecordFacts record={record} />}</QueryState>
      {value?.state === "confirmed" && <ListSection title="原逆向计划运输段"><Table rowKey="id" dataSource={value.segments} pagination={false} columns={[
        { title: "运输段", dataIndex: "title" }, { title: "方式", dataIndex: "mode" }, { title: "计划到达", dataIndex: "arrivalUntil", render: at },
        { title: "操作", key: "action", render: (_, segment) => <Button disabled={!can("waybills:manage") || !can("waybills:read")} onClick={() => navigate("waybills-reverse-edit", {
          enterpriseId, reversePlanId: value.id, segmentId: segment.id })}>准备逆向运单</Button> }
      ]} /></ListSection>}
      {value?.state === "confirmed" && <ListSection title="原逆向批次委托"><Table rowKey="id" dataSource={value.flows} pagination={false} columns={[
        { title: "批次", dataIndex: "title" }, { title: "运输段", key: "segment", render: (_, flow) => value.segments.find(segment => segment.id === flow.segmentId)?.title },
        { title: "数量", key: "cargo", render: (_, flow) => flow.cargo.map(line => `${line.quantity} ${line.unit}`).join("、") },
        { title: "办理", key: "action", render: (_, flow) => <Button disabled={!can("plans:manage")} onClick={() => navigate("transport-reverse-commission-edit", {
          enterpriseId, orderId: value.orderId, reversePlanId: value.id, flowId: flow.id, recordId: "new", mode: "new" })}>准备本批次委托</Button> }
      ]} /></ListSection>}
      {value?.state === "confirmed" && value.flows.some(flow => flow.sources.length) && <ListSection title="原逆向中转接收"><Table rowKey="id" dataSource={value.flows.filter(flow => flow.sources.length)} pagination={false} columns={[
        { title: "接收运输段", key: "segment", render: (_, flow) => value.segments.find(segment => segment.id === flow.segmentId)?.title ?? "原运输段名称未提供" },
        { title: "原货物流", dataIndex: "id" }, { title: "原上段来源", key: "sources", render: (_, flow) => flow.sources.map(source => source.flowId).join("；") },
        { title: "办理", key: "action", render: (_, flow) => <Button disabled={!can("handovers:read")} onClick={() => navigate("exceptions-reverse-receiving", {
          enterpriseId, planId: value.id, flowId: flow.id })}>中转存储与交接</Button> }
      ]} /></ListSection>}
      {value?.state === "draft" && !operation.receipt && <ListSection title="本次确认依据">{noteField(["evidence"], "原同批计划确认依据", blocked || editor.busy)}</ListSection>}
    </RecordDetailLayout>
  </Form>;
}

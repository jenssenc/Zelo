/** 首接、拆合、预留、隔离和草稿单证共用模块办理页；只能选择原合同和当前实存对象。 */
import { planUnit } from "./shared";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { RepeaterAddButton, RepeaterFooter, RepeaterRemoveButton } from "../list-ui";
import { OrderDocumentSchema } from "../../src/orders/contracts";
import { CargoLedger, FreezeCargo, PlanRecordSchema, ReceiveCargo, ReserveCargo, RestructureCargo, SaveTransportDocumentDraft, type CargoLine } from "../../src/transport-plans/contracts";
import { CargoLinesEditor, dateField, destination, noteField, options, permit, PlanRecordChoice, PlansFeedback, quantityField, textField, usePlanOperation, usePlansNavigation } from "./shared";

type Values = Record<string, unknown>;
const labels = { receive: "登记首次接收", restructure: "同节点拆合批次", reserve: "预留出库货物", freeze: "隔离在库货物", document: "准备联运单证草稿" };
export function CargoActionPage() { const { params } = usePlansNavigation(); return <CargoAction key={`${params.enterpriseId}:${params.orderId}`} />; }
function CargoAction() {
  const { params } = usePlansNavigation(), { enterpriseId, orderId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const [action, setAction] = useState<keyof typeof labels>("receive"), operation = usePlanOperation(undefined, enterpriseId);
  const orderQuery = useQuery({ queryKey: [...queryKey, "plans-order", enterpriseId, orderId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = OrderDocumentSchema.parse(await request(`/enterprises/${enterpriseId}/orders/order/${orderId}`, { signal }));
    if (record.kind !== "order" || record.value.id !== orderId || record.value.enterpriseId !== enterpriseId || record.value.payload.kind !== "transport") throw new Error("原运输合同不符"); return record.value;
  } });
  const ledger = useQuery({ queryKey: [...queryKey, "plans-cargo", enterpriseId, orderId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => CargoLedger.parse(await request(`/enterprises/${enterpriseId}/transport-orders/${orderId}/cargo`, { signal })) });
  const planId = Form.useWatch("planId", form) as string | undefined, positionId = Form.useWatch("positionId", form) as string | undefined;
  const plan = useQuery({ queryKey: [...queryKey, "plans-selected", enterpriseId, planId], enabled: Boolean(planId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = PlanRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-plans/plan/${planId}`, { signal }));
    if (record.kind !== "plan" || record.value.orderId !== orderId || record.value.enterpriseId !== enterpriseId || record.value.state !== "confirmed") throw new Error("原确认计划不符"); return record.value;
  } });
  const unavailable = !orderQuery.data || !ledger.data || Boolean(orderQuery.error || ledger.error) || orderQuery.isFetching || ledger.isFetching || operation.unknown || !operation.ready || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("plans:manage"), disabled: unavailable, onSave: async () => {
    if (unavailable || !orderQuery.data || !ledger.data) throw new Error("当前原货物账不可办理");
    const values = form.getFieldsValue(true), base = { operationId: crypto.randomUUID(), orderId, evidence: values.evidence }, position = ledger.data.positions.find(value => value.id === values.positionId);
    if (["receive", "reserve", "document"].includes(action) && (!plan.data || plan.isFetching || plan.error)) throw new Error("请选择当前已确认计划");
    if (action === "receive") {
      const cargo = values.cargo as CargoLine[]; if (cargo.length !== 1) throw new Error("一次首接填写一条货物；各行分别关联真实计量凭证");
      return operation.execute(`/enterprises/${enterpriseId}/cargo/receive`, ReceiveCargo.parse({ ...base, planId, expectedOrderRevision: orderQuery.data.revision,
        node: plan.data!.segments.flatMap(value => [value.from]).find(value => value.id === values.nodeId), cargo: cargo[0], batchTitle: values.batchTitle, receivedAt: values.receivedAt,
        measurement: { gross: null, tare: null, net: null, volumeM3: null, ...values.measurement as object } }));
    }
    if (action === "restructure") return operation.execute(`/enterprises/${enterpriseId}/cargo/restructure`, RestructureCargo.parse({ ...base, targets: values.targets,
      sources: (values.sources as Array<{ positionId: string; quantity: string }>).map(source => ({ ...source, expectedRevision: ledger.data!.positions.find(value => value.id === source.positionId)?.revision })) }));
    if (!position && action !== "document") throw new Error("请选择原节点货物位置");
    if (action === "reserve") return operation.execute(`/enterprises/${enterpriseId}/cargo/reserve`, ReserveCargo.parse({ ...base, planId, segmentId: values.segmentId,
      positionId, expectedRevision: position!.revision, quantity: values.quantity }));
    if (action === "freeze") return operation.execute(`/enterprises/${enterpriseId}/cargo/freeze`, FreezeCargo.parse({ operationId: base.operationId, positionId,
      expectedRevision: position!.revision, quantity: values.quantity, releaseReservationIds: values.releaseReservationIds ?? [], reason: values.evidence }));
    return operation.execute(`/enterprises/${enterpriseId}/transport-document-drafts`, SaveTransportDocumentDraft.parse({ ...base, expectedRevision: 0, planId, proposedNumber: values.proposedNumber ?? "" }));
  } });
  const disabled = unavailable || editor.busy, positions = ledger.data?.positions.filter(value => value.location.kind === "node" && value.quantity !== "0") ?? [];
  const choices = positions.map(value => ({ value: value.id, label: `${orderQuery.data?.payload.kind === "transport" ? orderQuery.data.payload.cargo.find(line => line.lineId === value.lineId)?.title : value.lineId} · ${value.quantity} ${planUnit(value.unit)} · ${value.batchId}` }));
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "运输工作台", slot: "navigation", to: destination("transport-plans-order", { enterpriseId, orderId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前货物继续办理", execute: async () => { await ledger.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); editor.markClean(); } });
  else actions.push({ id: "save", kind: "command", label: labels[action], disabled, pending: editor.busy, permissions: permit("plans:manage"), emphasis: "primary",
    confirmation: `确认${labels[action]}？请核对实际数量、时间和原凭证。`, execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="货物与单证办理" actions={actions}>
      <QueryState loading={orderQuery.isPending || ledger.isPending} error={orderQuery.error || ledger.error} onRetry={async () => { await orderQuery.refetch({ throwOnError: true }); await ledger.refetch({ throwOnError: true }); }}>{null}</QueryState>
      <PlansFeedback operation={operation} error={editor.error} />
      <FormSection title="本次动作" description="保存单证草稿后还需签发。"><Form.Item label="货物办理事项"><Select aria-label="货物办理动作" value={action} options={options(labels)} disabled={disabled || editor.dirty} onChange={next => { setAction(next); form.resetFields(); editor.markClean(); }} /></Form.Item></FormSection>
      {["receive", "reserve", "document"].includes(action) && <FormSection title="原计划"><Form.Item name="planId" label="已确认计划" rules={[{ required: true }]}><PlanRecordChoice enterpriseId={enterpriseId} orderId={orderId} kind="plan" state="confirmed" disabled={disabled} /></Form.Item>
        {planId && <QueryState loading={plan.isPending} error={plan.error} onRetry={() => plan.refetch({ throwOnError: true })}>{null}</QueryState>}
      </FormSection>}
      {action === "receive" && <><FormSection title="首次接收"><Form.Item name="nodeId" label="实际首接节点" rules={[{ required: true }]}><Select disabled={disabled || !plan.data} options={[...new Map(plan.data?.flows.filter(value => !value.sources.length).map(flow => {
        const segment = plan.data!.segments.find(value => value.id === flow.segmentId)!; return [segment.from.id, { value: segment.from.id, label: `${segment.title} · 起点` }]; }) ?? []).values()]} /></Form.Item>
        <Form.Item name="cargo" label="本次货物与原单位" rules={[{ required: true }]}><CargoLinesEditor order={orderQuery.data} disabled={disabled} /></Form.Item>
        {textField(["batchTitle"], "实收批次名称", 160, disabled)}{dateField(["receivedAt"], "实际接收时间", disabled)}</FormSection>
        <FormSection title="计量原始凭证">{textField(["measurement", "source"], "计量来源", 160, disabled)}{textField(["measurement", "externalReference"], "磅单或原计量单号", 160, disabled)}
          {dateField(["measurement", "measuredAt"], "实际计量时间", disabled)}<Form.Item name={["measurement", "weightUnit"]} label="称重单位" rules={[{ required: true }]}><Select disabled={disabled} options={options({ kg: "千克", tonne: "吨" })} /></Form.Item>
          {quantityField(["measurement", "gross"], "实测毛重", disabled)}{quantityField(["measurement", "tare"], "实测皮重", disabled)}{quantityField(["measurement", "net"], "实测净重", disabled)}{quantityField(["measurement", "volumeM3"], "实测体积（立方米）", disabled)}
          {noteField(["measurement", "evidence"], "计量证据", disabled)}</FormSection></>}
      {action === "restructure" && <><FormSection title="原节点领用"><Form.List name="sources">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`领用 ${field.name + 1}`}>
        <Form.Item name={[field.name, "positionId"]} label="原货物位置" rules={[{ required: true }]}><Select options={choices} disabled={disabled} /></Form.Item>{quantityField([field.name, "quantity"], "本次领用量", disabled)}
        <RepeaterFooter><RepeaterRemoveButton disabled={disabled} onClick={() => remove(field.name)}>移除领用</RepeaterRemoveButton></RepeaterFooter>
      </FormSection>)}<RepeaterAddButton disabled={disabled || fields.length >= 100} onClick={() => add({ positionId: undefined, quantity: "" })}>添加来源位置</RepeaterAddButton></>}</Form.List></FormSection>
        <FormSection title="拆合去向"><Form.List name="targets">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`新批次 ${field.name + 1}`}>
          {textField([field.name, "title"], "新批次名称", 160, disabled)}{quantityField([field.name, "quantity"], "新批次数量", disabled)}
          <RepeaterFooter><RepeaterRemoveButton disabled={disabled} onClick={() => remove(field.name)}>移除去向</RepeaterRemoveButton></RepeaterFooter>
        </FormSection>)}<RepeaterAddButton disabled={disabled || fields.length >= 100} onClick={() => add({ title: "", quantity: "" })}>添加去向批次</RepeaterAddButton></>}</Form.List></FormSection></>}
      {["reserve", "freeze"].includes(action) && <FormSection title="节点在库量"><Form.Item name="positionId" label="原货物位置" rules={[{ required: true }]}><Select options={choices} disabled={disabled} /></Form.Item>{quantityField(["quantity"], "本次办理量", disabled)}
        {action === "reserve" && <Form.Item name="segmentId" label="目标运输段" rules={[{ required: true }]}><Select disabled={disabled || !plan.data} options={plan.data?.segments.map(value => ({ value: value.id, label: value.title }))} /></Form.Item>}
        {action === "freeze" && <Form.Item name="releaseReservationIds" label="明确解除重叠预留" extra="运单占用须经原运单取消，不能在此静默释放。"><Select mode="multiple" disabled={disabled} options={ledger.data?.reservations.filter(value => value.positionId === positionId && value.state === "reserved" && value.waybillId === null).map(value => ({ value: value.id, label: `${value.quantity} ${planUnit(value.unit)} · ${value.id}` }))} /></Form.Item>}
      </FormSection>}
      {action === "document" && <FormSection title="单证草稿">{textField(["proposedNumber"], "拟单证编号", 80, disabled, false)}</FormSection>}
      <FormSection title="办理依据">{noteField(["evidence"], "真实依据与办理说明", disabled)}</FormSection>
    </CorePage>
  </Form>;
}

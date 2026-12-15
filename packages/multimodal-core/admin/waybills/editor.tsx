/** 趟次、运单和承运原单共用模块表单；保存草稿不代替接受、装载或外部签发。 */
import { useDispatchAccess } from "./shared";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { decimal, compare, exact, fixed, subtract } from "../../src/billing/decimal";
import { TransportQuantity } from "../../src/transport-resources/contracts";
import { transportUnit } from "./shared";
import { WaybillsPage, RegisterCarrierDocument, SaveTrip, SaveWaybill, WaybillRecordSchema, WaybillExecutionTaskSchema } from "../../src/waybills/contracts";
import { SafetyReferenceSelect } from "../resource-safety/fields";
import { DirectorySelect } from "../transport-resources/fields";
import { dateField, destination, documentTypes, modeLabels, noteField, numericField, options, permit, quantityField, ReferenceSelect, textField, useWaybillOperation, useWaybillsNavigation, WaybillFeedback, WaybillRecordChoice } from "./shared";

type Values = Record<string, unknown>;
function TripFields({ enterpriseId, disabled }: { enterpriseId: string; disabled: boolean }) {
  const form = Form.useFormInstance(), mode = Form.useWatch(["assignment", "mode"], form);
  return <><FormSection title="趟次与区间">{textField(["number"], "本企业趟次编号", 160, disabled)}
    <Form.Item name={["assignment", "mode"]} label="运输方式" rules={[{ required: true }]}><Select disabled={disabled} options={options(modeLabels)} onChange={value => {
      form.setFieldValue("assignment", value === "road" ? { mode: value, vehicle: null, trailer: null, drivers: [{ resource: null, policy: null }] } : value === "rail" ? { mode: value, schedule: null, serviceType: undefined, wagons: [] }
        : value === "water" ? { mode: value, schedule: null, vessel: null, voyage: "" } : { mode: value, schedule: null, quota: null, airline: "", flight: "" });
    }} /></Form.Item>
    <Form.Item name="from" label="装货节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="装货节点" disabled={disabled} /></Form.Item>
    <Form.Item name="to" label="卸货节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="卸货节点" disabled={disabled} /></Form.Item>
    {dateField(["loadFrom"], "计划开始装货", disabled)}{dateField(["departureAt"], "计划发运", disabled)}{dateField(["arrivalAt"], "计划到达", disabled)}{dateField(["releaseUntil"], "计划资源使用结束", disabled)}
  </FormSection><FormSection title="实际承运与资源">
    <Form.Item name="actualCarrierPartyId" label="实际执行承运方（本企业执行可留空）"><DirectorySelect enterpriseId={enterpriseId} kind="carrier" disabled={disabled} /></Form.Item>
    {noteField(["carrierAuthorization"], "实际承运授权依据", disabled)}
    {mode === "road" && <><Form.Item name={["assignment", "vehicle"]} label="车辆" rules={[{ required: true }]}><ReferenceSelect kind="resource" enterpriseId={enterpriseId} label="公路车辆" resourceType="road_vehicle" disabled={disabled} /></Form.Item>
      <Form.Item name={["assignment", "trailer"]} label="挂车"><ReferenceSelect kind="resource" enterpriseId={enterpriseId} label="挂车" resourceType="road_trailer" disabled={disabled} /></Form.Item>
      <Form.List name={["assignment", "drivers"]}>{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`驾驶员 ${field.name + 1}`}>
        <Form.Item name={[field.name, "resource"]} label="驾驶员资源" rules={[{ required: true }]}><ReferenceSelect kind="resource" enterpriseId={enterpriseId} label="驾驶员" resourceType="road_driver" disabled={disabled} /></Form.Item>
        <Form.Item name={[field.name, "policy"]} label="原驾驶工时规则" rules={[{ required: true }]}><SafetyReferenceSelect kind="driver_policy" enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
        <Button disabled={disabled || fields.length === 1} onClick={() => remove(field.name)}>移除此驾驶员</Button>
      </FormSection>)}<Button disabled={disabled || fields.length >= 4} onClick={() => add({ resource: null, policy: null })}>添加驾驶员</Button></>}</Form.List></>}
    {mode && mode !== "road" && <Form.Item name={["assignment", "schedule"]} label="原已确认班期" rules={[{ required: true }]}><ReferenceSelect kind="schedule" enterpriseId={enterpriseId} label="班期" disabled={disabled} /></Form.Item>}
    {mode === "rail" && <><Form.Item name={["assignment", "serviceType"]} label="铁路服务" rules={[{ required: true }]}><Select disabled={disabled} options={options({ dedicated: "专列", express: "班列", mixed: "混编" })} /></Form.Item>
      <Form.Item name={["assignment", "wagons"]} label="车皮资源" rules={[{ required: true }]}><ReferenceSelect kind="resource" enterpriseId={enterpriseId} multiple label="车皮" resourceType="rail_wagon" disabled={disabled} /></Form.Item></>}
    {mode === "water" && <><Form.Item name={["assignment", "vessel"]} label="实际船舶" rules={[{ required: true }]}><ReferenceSelect kind="resource" enterpriseId={enterpriseId} label="船舶" resourceType="water_vessel" disabled={disabled} /></Form.Item>{textField(["assignment", "voyage"], "航次", 160, disabled)}</>}
    {mode === "air" && <><Form.Item name={["assignment", "quota"]} label="原航空配额" rules={[{ required: true }]}><ReferenceSelect kind="resource" enterpriseId={enterpriseId} label="航空配额" resourceType="air_quota" disabled={disabled} /></Form.Item>
      {textField(["assignment", "airline"], "航空公司", 160, disabled)}{textField(["assignment", "flight"], "航班", 160, disabled)}</>}
  </FormSection><FormSection title="来源凭证">{dateField(["observedAt"], "来源观察时间", disabled)}{noteField(["sourceEvidence"], "真实安排依据", disabled)}</FormSection></>;
}
// 沿原计划流向和货物行做拆单测算。草稿只为避免重复拟单而扣除，库存和运力由正式配载另核。
function splitSuggestion(total: string, maximum: string, unit: string) {
  if (!TransportQuantity.safeParse(maximum).success || !TransportQuantity.safeParse(total).success) return;
  const scale = Math.max(...[total, maximum].map(v => (v.split(".")[1] ?? "").replace(/0+$/, "").length));
  if (scale && ["container", "vehicle", "piece"].includes(unit)) return;
  const toUnits = (v: string) => BigInt(fixed(decimal(v), scale, "down").replace(".", ""));
  const amount = toUnits(total), cap = toUnits(maximum);
  if (!cap || !amount) return;
  const count = (amount + cap - 1n) / cap, low = amount / count, extra = amount % count;
  const print = (n: bigint) => fixed(exact(n, 10n ** BigInt(scale)), scale, "down");
  return { count: String(count), large: print(low + (extra ? 1n : 0n)), extra: String(extra), small: print(low), normal: String(count - extra) };
}

function SplitQuantity({ task, lineIndex, disabled, value, onChange, id }: {
  task: ReturnType<typeof WaybillExecutionTaskSchema.parse>; lineIndex: number; disabled: boolean;
  value?: string | null; onChange?: (next: string | null) => void; id?: string;
}) {
  const { request, queryKey } = useCoreRequest(), { params, can } = useWaybillsNavigation();
  const form = Form.useFormInstance(), selected = Form.useWatch("flowId", form);
  const cargo = Form.useWatch("cargo", { form, preserve: true })?.[lineIndex];
  const flow = task.flows.find(f => f.id === selected);
  const line = flow?.cargo.find(item => item.lineId === cargo?.lineId && item.unit === cargo?.unit);
  const source = task.cargo.find(item => item.lineId === cargo?.lineId && item.unit === cargo?.unit);
  const [open, toggle] = useState(false), [maximum, setMaximum] = useState("");
  const { enterpriseId, orderId, commissionId } = task;
  const eligible = Boolean(line && source && flow && !("reverseExecution" in flow) && params.enterpriseId === enterpriseId && can("waybills:read"));
  const list = useQuery({ queryKey: [...queryKey, "split-source", enterpriseId, orderId, commissionId, task.planId, task.segment.id],
    enabled: open && eligible && !disabled, gcTime: 0, retry: false, refetchOnMount: "always", meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const page = WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, {
        params: { kind: "waybill", orderId, ...(commissionId ? { commissionId } : {}), offset: 0, limit: 100 }, signal }));
      if (page.rows.length !== page.total || new Set(page.rows.map(r => r.value.id)).size !== page.total)
        throw new Error("运单未完整返回，请先核对本段原单");
      return page.rows.map(row => {
        if (row.kind !== "waybill" || row.value.tenantId !== task.tenantId || row.value.orderId !== orderId
          || row.value.enterpriseId !== task.ownerEnterpriseId || (commissionId && (row.value.commissionId !== commissionId || row.value.operatorEnterpriseId !== enterpriseId)))
          throw new Error("原运单范围不符");
        return row.value;
      });
    } });
  let reference: string | undefined, draft = false;
  if (open && eligible && flow && line && source && list.isSuccess && !list.isPlaceholderData && !list.isFetching) {
    let byFlow = decimal(line.quantity), byCommission = decimal(source.quantity);
    for (const bill of list.data) {
      if (["cancelled", "deleted"].includes(bill.state) || ("reverseExecution" in bill && bill.reverseExecution)) continue;
      for (const item of bill.cargo) {
        if (item.lineId !== line.lineId || item.unit !== line.unit) continue;
        if (bill.flowId === flow.id) byFlow = subtract(byFlow, decimal(item.quantity));
        if (commissionId) byCommission = subtract(byCommission, decimal(item.quantity));
        if (bill.state === "draft" && (commissionId || bill.flowId === flow.id)) draft = true;
      }
    }
    const left = commissionId && compare(byCommission, byFlow) < 0 ? byCommission : byFlow;
    reference = compare(left, exact(0n)) <= 0 ? "0" : fixed(left, 6, "down").replace(/\.?0+$/, "");
  }
  const unit = transportUnit(line?.unit ?? cargo?.unit ?? "");
  const suggestion = reference && line ? splitSuggestion(reference, maximum.trim(), line.unit) : undefined;
  return <>
    <Input id={id} disabled={disabled} inputMode="decimal" value={value ?? ""} placeholder="填写本单数量" onChange={e => onChange?.(e.target.value || null)} />
    {eligible && <Button htmlType="button" disabled={disabled} onClick={() => { toggle(!open); setMaximum(""); }}>{open ? "收起测算" : "按单张上限拆单"}</Button>}
    {eligible && open && <QueryState loading={list.isFetching} error={list.error} onRetry={() => list.refetch({ throwOnError: true })}>
      {reference !== undefined && <FormSection title={reference === "0" ? "已有运单覆盖本行，请核对原单" : `本流向待拟 ${reference} ${unit}`}
        description={draft ? "已扣除可见草稿。实收、预留和运力在配载时核对。" : "按可见运单测算，实收、预留和运力在配载时核对。"}>
        {reference !== "0" && <>
          <Input aria-label="单张运单数量上限" disabled={disabled} inputMode="decimal" placeholder={`单张上限（${unit}）`} value={maximum} onChange={e => setMaximum(e.target.value)} />
          {maximum && !suggestion && <Alert type="warning" title="请填写有效的正数，件、箱、车按整数分配" />}
          {suggestion && <><span>{suggestion.count} 张 · {suggestion.extra !== "0" && `${suggestion.extra} × ${suggestion.large} ＋ `}{suggestion.normal} × {suggestion.small} {unit}</span>
            <Button htmlType="button" disabled={disabled || !!value} onClick={() => onChange?.(suggestion.large)}>填入本单 {suggestion.large} {unit}</Button></>}
        </>}
      </FormSection>}
    </QueryState>}
  </>;
}

function BillFields({ fixedBatch, splitting, disabled, task }: { fixedBatch?: boolean; splitting: boolean; disabled: boolean; task?: ReturnType<typeof WaybillExecutionTaskSchema.parse> }) {
  return <><FormSection title="本次承运范围">{textField(["number"], "内部运单编号", 160, disabled)}
    <Form.Item name="flowId" label="计划流向" rules={[{ required: true }]}><Select disabled={disabled || fixedBatch} options={task?.flows.map(value => ({ value: value.id, label: `${value.title} · ${value.cargo.map(line => `${line.quantity} ${transportUnit(line.unit)}`).join("、")}` }))} /></Form.Item>
    <Form.List name="cargo">{(fields, { remove }) => <>{fields.map(field => <FormSection key={field.key} title={`货物 ${field.name + 1}`}>
      <Form.Item hidden name={[field.name, "lineId"]}><Input /></Form.Item><Form.Item hidden name={[field.name, "unit"]}><Input /></Form.Item>
      <Form.Item name={[field.name, "title"]} label="原货物"><Input disabled /></Form.Item>
      {splitting && task ? <Form.Item name={[field.name, "quantity"]} label="本运单承运量（原单位）"
        rules={[{ required: true, message: "请填写本单承运量" }, { validator: async (_, input) => {
          if (input && (!TransportQuantity.safeParse(input).success || compare(decimal(input), exact(0n)) <= 0)) throw new Error("填写正数，最多六位小数");
        } }]}>
        <SplitQuantity key={field.key} task={task} lineIndex={field.name} disabled={disabled} />
      </Form.Item> : quantityField([field.name, "quantity"], "本运单承运量（原单位）", disabled)}{textField([field.name, "packaging"], "包装", 160, disabled)}
      {quantityField([field.name, "weightTonnes"], "本次重量（吨）", disabled)}{quantityField([field.name, "volumeM3"], "本次体积（立方米）", disabled)}{numericField([field.name, "pieces"], "件数", disabled)}
      <Button disabled={disabled || fields.length === 1} onClick={() => remove(field.name)}>本单不承运此行</Button>
    </FormSection>)}</>}</Form.List>
    {task?.segment.mode === "air" && <>{quantityField(["airChargeableWeightKg"], "航空计费重量（千克）", disabled)}{noteField(["chargeableWeightEvidence"], "计费重依据", disabled)}</>}
  </FormSection>{["sender", "receiver"].map(key => <FormSection key={key} title={key === "sender" ? "装货联系人" : "卸货联系人"}>
    {textField([key, "region"], "地区", 160, disabled)}{textField([key, "address"], "实际地址", 500, disabled)}{textField([key, "contactName"], "联系人", 160, disabled)}{textField([key, "contactPhone"], "联系电话", 40, disabled)}
  </FormSection>)}<FormSection title="办理依据">{noteField(["evidence"], "原承运依据", disabled)}</FormSection></>;
}
function DocumentAllocation({ enterpriseId, index, disabled }: { enterpriseId: string; index: number; disabled: boolean }) {
  const form = Form.useFormInstance(), id = Form.useWatch(["allocations", index, "waybillId"], form) as string | undefined, { request, queryKey } = useCoreRequest();
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "waybill-document-allocation", enterpriseId, id], enabled: Boolean(id), queryFn: async ({ signal }) => {
    const record = WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/waybill/${id}`, { signal })); if (record.kind !== "waybill") throw new Error("原运单类型不符"); return record.value;
  } });
  return <><Form.Item name={[index, "waybillId"]} label="内部运单" rules={[{ required: true }]}><WaybillRecordChoice enterpriseId={enterpriseId} kind="waybill" disabled={disabled} onChange={() => form.setFieldValue(["allocations", index, "cargo"], [])} /></Form.Item>
    {id && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
    <Form.List name={[index, "cargo"]}>{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`原单货物分配 ${field.name + 1}`}>
      <Form.Item name={[field.name, "lineId"]} label="货物行" rules={[{ required: true }]}><Select disabled={disabled || !query.data || Boolean(query.error)} options={query.data?.cargo.map(line => ({ value: line.lineId, label: `${line.title} · ${line.quantity} ${line.unit}` }))}
        onChange={next => form.setFieldValue(["allocations", index, "cargo", field.name, "unit"], query.data?.cargo.find(value => value.lineId === next)?.unit)} /></Form.Item>
      <Form.Item hidden name={[field.name, "unit"]}><Input /></Form.Item>{quantityField([field.name, "quantity"], "原单分配数量", disabled)}<Button disabled={disabled} onClick={() => remove(field.name)}>移除此分配</Button>
    </FormSection>)}<Button disabled={disabled || !query.data || fields.length >= 100} onClick={() => add({ lineId: undefined, unit: undefined, quantity: null })}>添加原单货物行</Button></>}</Form.List></>;
}
function DocumentFields({ enterpriseId, disabled }: { enterpriseId: string; disabled: boolean }) {
  const form = Form.useFormInstance(), type = Form.useWatch("documentType", form);
  return <><FormSection title="真实原单"><Form.Item name="mode" label="运输方式" rules={[{ required: true }]}><Select disabled={disabled} options={options(modeLabels)} /></Form.Item>
    <Form.Item name="documentType" label="原单类型" rules={[{ required: true }]}><Select disabled={disabled} options={options(documentTypes)} onChange={() => form.setFieldValue("parentDocumentId", null)} /></Form.Item>
    {textField(["issuer"], "真实签发方", 160, disabled)}{textField(["number"], "外部原始单号", 160, disabled)}{dateField(["issuedAt"], "实际签发时间", disabled)}
    {type === "air_house" && <Form.Item name="parentDocumentId" label="原航空主单" rules={[{ required: true }]}><WaybillRecordChoice enterpriseId={enterpriseId} kind="document" mode="air" disabled={disabled} /></Form.Item>}
    {noteField(["evidence"], "签发及关联依据", disabled)}</FormSection><FormSection title="逐运单分配"><Form.List name="allocations">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`关联运单 ${field.name + 1}`}>
      <DocumentAllocation enterpriseId={enterpriseId} index={field.name} disabled={disabled} /><Button disabled={disabled || fields.length === 1} onClick={() => remove(field.name)}>移除此运单</Button>
    </FormSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add({ waybillId: undefined, cargo: [] })}>关联另一张运单</Button></>}</Form.List></FormSection></>;
}
export function WaybillEditorPage() { const { params } = useWaybillsNavigation();
  const access = useDispatchAccess(params.enterpriseId);
  if (!access.allowed) return <CorePage actions={[{ id: "back", kind: "navigate", label: "返回运单与调度", slot: "navigation",
    to: destination("waybills-enterprise", { enterpriseId: params.enterpriseId }) }]}>
    <QueryState loading={access.pending} error={access.error} onRetry={access.retry}>
      <Alert type="info" title="请由所属物流企业的调度、运输作业人员或企业管理员办理" />
    </QueryState>
  </CorePage>;
  return <WaybillEditor key={`${params.enterpriseId}:${params.kind}:${params.recordId}:${params.commissionId}:${params.orderId}:${params.planId}:${params.segmentId}:${params.projectId}:${params.sourceFlowId}:${params.sourceVersion}`} />; }
function WaybillEditor() {
  const { params, can } = useWaybillsNavigation(), { enterpriseId, commissionId } = params, kind = params.kind ?? "waybill", recordId = params.recordId ?? "new", { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), initialized = useRef(false);
  const editing = recordId !== "new", operation = useWaybillOperation(editing ? recordId : undefined, enterpriseId), permission = kind === "document" ? "waybills:execute" : "waybills:manage";
  const original = useQuery({ queryKey: [...queryKey, "waybill-edit", enterpriseId, kind, recordId], enabled: editing, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/${kind}/${recordId}`, { signal }));
    if (record.kind !== kind || record.value.id !== recordId || ("operatorEnterpriseId" in record.value ? record.value.operatorEnterpriseId : record.value.enterpriseId) !== enterpriseId) throw new Error("原编辑对象范围不符"); return record;
  } });
  const taskId = original.data?.kind === "waybill" ? original.data.value.commissionId : commissionId;
  const direct = original.data?.kind === "waybill" ? original.data.value.commissionId === null : Boolean(params.orderId),
    contractId = original.data?.kind === "waybill" ? original.data.value.orderId : params.orderId,
    planId = original.data?.kind === "waybill" ? original.data.value.planId : params.planId,
    segmentId = original.data?.kind === "waybill" ? original.data.value.segmentId : params.segmentId;
  const task = useQuery({ queryKey: [...queryKey, "waybill-edit-task", enterpriseId, taskId, direct, contractId, planId, segmentId],
    enabled: kind === "waybill" && (direct ? Boolean(contractId && planId && segmentId) : Boolean(taskId && taskId !== "none")), meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
      WaybillExecutionTaskSchema.parse(await request(direct ? `/enterprises/${enterpriseId}/transport-contract-tasks/${contractId}` : `/enterprises/${enterpriseId}/transport-tasks/${taskId}`,
        { signal, ...(direct ? { params: { planId, segmentId } } : {}) })) });
  // URL 只是定位。必须从本企业当前合同执行依据核实项目、版本、运输段和批次。
  const batch = params.sourceFlowId && direct && !editing && task.data && task.data.orderId === contractId
    && task.data.enterpriseId === enterpriseId && task.data.ownerEnterpriseId === enterpriseId && task.data.commissionId === null
    && task.data.planId === planId && task.data.segment.id === segmentId
    ? task.data.flows.find(flow => {
      const ref = "projectExecution" in flow ? flow.projectExecution : undefined;
      return flow.id === params.sourceFlowId && ref?.basis.kind === "direct_contract" && ref.orderId === contractId
        && ref.projectId === params.projectId && ref.flowId === flow.id && ref.planId === planId && String(ref.planVersion) === params.sourceVersion;
    }) : undefined;
  const batchMissing = Boolean(params.sourceFlowId && !batch);
  const unavailable = batchMissing || editing && (!original.data || Boolean(original.error) || original.isFetching) || kind === "waybill" && (!task.data || Boolean(task.error) || task.isFetching);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: unavailable || operation.unknown || operation.busy || !operation.ready || Boolean(operation.receipt), onSave: async () => {
    if (unavailable || editing && original.data?.value.state !== "draft") throw new Error("原对象不可编辑，请重新读取");
    const values = form.getFieldsValue(true);
    if (params.sourceFlowId && (!batch || values.flowId !== batch.id)) throw new Error("原计划批次已变化，请返回项目重新选择");
    const base = { operationId: crypto.randomUUID(), expectedRevision: original.data?.value.revision ?? 0, ...(editing ? { id: recordId } : {}) };
    if (kind === "trip") return operation.execute(`/enterprises/${enterpriseId}/trips`, SaveTrip.parse({ ...values, ...base }));
    if (kind === "waybill") {
      const flow = task.data?.flows.find(value => value.id === values.flowId);
      if (!flow) throw new Error("请选择当前执行依据中的原批次");
      return operation.execute(`/enterprises/${enterpriseId}/waybills`, SaveWaybill.parse({ ...values, ...base, orderId: task.data!.orderId, commissionId: task.data!.commissionId,
        ...(flow.projectExecution ? { projectExecution: flow.projectExecution } : {}) }));
    }
    if (kind === "document" && !editing) return operation.execute(`/enterprises/${enterpriseId}/carrier-documents`, RegisterCarrierDocument.parse({ ...values, operationId: base.operationId }));
    throw new Error("当前对象不可用此入口编辑");
  } });
  useEffect(() => {
    if (initialized.current || unavailable) return;
    const previous = original.data;
    if (kind === "trip") {
      const fields = SaveTrip.omit({ operationId: true, expectedRevision: true, id: true });
      form.setFieldsValue(previous?.kind === "trip" ? fields.parse(Object.fromEntries(Object.keys(fields.shape).map(key => [key, previous.value[key as keyof typeof previous.value]]))) : {
        actualCarrierPartyId: null, carrierAuthorization: "", sourceEvidence: "", assignment: { mode: "road", vehicle: null, trailer: null, drivers: [{ resource: null, policy: null }] }
      });
    }
    if (kind === "waybill") form.setFieldsValue(previous?.kind === "waybill" ? { flowId: previous.value.flowId, number: previous.value.number, cargo: previous.value.cargo, sender: previous.value.sender,
      receiver: previous.value.receiver, airChargeableWeightKg: previous.value.airChargeableWeightKg, chargeableWeightEvidence: previous.value.chargeableWeightEvidence, evidence: previous.value.evidence } : {
      number: "", flowId: batch?.id, cargo: task.data!.cargo.filter(line => !batch || batch.cargo.some(item => item.lineId === line.lineId && item.unit === line.unit)).map(line => ({ lineId: line.lineId, title: line.title, unit: line.unit, quantity: null, packaging: "", weightTonnes: null, volumeM3: null, pieces: null, containerIds: [], containerType: null })),
      sender: { region: "", address: "", contactName: "", contactPhone: "", node: task.data!.segment.from }, receiver: { region: "", address: "", contactName: "", contactPhone: "", node: task.data!.segment.to },
      airChargeableWeightKg: null, chargeableWeightEvidence: null, evidence: ""
    });
    if (kind === "document") form.setFieldsValue({ parentDocumentId: null, allocations: [{ waybillId: undefined, cargo: [] }] });
    initialized.current = true; editor.markClean();
  }, [unavailable, original.data, task.data]);
  const disabled = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready || !can(permission);
  const actions: CoreAdminPageAction<Values>[] = [params.sourceFlowId
    ? { id: "back", kind: "navigate", label: "返回项目调度", slot: "navigation", to: destination("transport-project-plans", { enterpriseId, projectId: params.projectId }) }
    : { id: "back", kind: "navigate", label: "返回运单与调度", slot: "navigation", to: destination("waybills-view", { enterpriseId, listView: kind === "waybill" && commissionId && commissionId !== "none" && recordId === "new" ? "tasks" : kind }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原保存", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看原结果", to: destination("waybills-detail", { enterpriseId, kind: operation.receipt.records[0].kind, recordId: operation.receipt.records[0].id }) });
  else if (kind === "document") actions.push({ id: "save", kind: "command", label: "登记真实原单", permissions: permit(permission), disabled, emphasis: "primary", confirmation: "确认按真实签发凭证登记原单及分配？登记后保留原始记录。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  else actions.push({ id: "save", kind: "save", label: "保存草稿", intent: "save", form, onSave: editor.submit, disabled, permissions: permit(permission), emphasis: "primary" });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={kind === "trip" ? "安排运输趟次" : kind === "waybill" ? "准备内部运单" : "登记承运原单"} actions={actions}>
      {batchMissing && task.data && !task.isFetching && <Alert type="warning" title="本合同当前可执行范围不含该计划批次，请返回项目调度核对" />}
      <QueryState loading={editing && original.isPending || kind === "waybill" && task.isPending} error={original.error || task.error} onRetry={async () => { if (editing) await original.refetch({ throwOnError: true }); if (kind === "waybill") await task.refetch({ throwOnError: true }); }}>{null}</QueryState>
      <WaybillFeedback operation={operation} error={editor.error} />
      {kind === "trip" && <TripFields enterpriseId={enterpriseId} disabled={disabled} />}{kind === "waybill" && <BillFields splitting={!editing} disabled={disabled} task={task.data} fixedBatch={!!params.sourceFlowId} />}
      {kind === "document" && <DocumentFields enterpriseId={enterpriseId} disabled={disabled} />}
      {kind === "waybill" && <Alert type="info" title="装箱运输须有原箱货记录" description="本入口先准备货物及装卸联系人；箱型容量和装箱记录接通后才能确认箱货装载。" />}
    </CorePage>
  </Form>;
}

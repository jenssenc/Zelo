/** 受托方从本企业真实运单准备申请；只消费原最小影响投影，不能加载整单销售合同或代客户改约。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { SaveTransportChange, SupplierChangeOptions, TRANSPORT_CHANGE_LABELS } from "../../src/exceptions/change-contracts";
import { WaybillsPage } from "../../src/waybills/contracts";
import { dateField, destination, ExceptionsFeedback, noteField, options, permit, quantityField, useExceptionOperation, useExceptionsNavigation } from "./shared";
type Values = Record<string, unknown>;
export function SupplierChangeEditor() {
  const { params, navigate, can } = useExceptionsNavigation(), { enterpriseId, orderId, side } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(),
    [offset, setOffset] = useState(0), [selected, setSelected] = useState<{ value: string; label: string }>(),
    kind = Form.useWatch("kind", form) as string | undefined, waybillId = Form.useWatch("waybillId", form) as string | undefined,
    operation = useExceptionOperation(orderId, enterpriseId, true);
  const bills = useQuery({ queryKey: [...queryKey, "supplier-change-waybills", enterpriseId, orderId, offset], enabled: can("waybills:read"), meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, { signal, params: { kind: "waybill", orderId, offset, limit: 20 } })) });
  const source = useQuery({ queryKey: [...queryKey, "supplier-change-options", enterpriseId, waybillId], enabled: Boolean(waybillId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const data = SupplierChangeOptions.parse(await request(`/enterprises/${enterpriseId}/transport-waybills/${waybillId}/change-options`, { signal }));
    if (data.enterpriseId !== enterpriseId || data.orderId !== orderId || data.waybillId !== waybillId) throw new Error("本方运单申请范围已变化"); return data;
  } });
  const unavailable = !source.data || Boolean(source.error) || source.isFetching || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("exceptions:manage"), disabled: unavailable, onSave: async values => {
    if (unavailable || !source.data) throw new Error("须读取本企业原运单范围后再提交");
    return operation.execute(`/enterprises/${enterpriseId}/transport-change-requests`, SaveTransportChange.parse({ operationId: crypto.randomUUID(), expectedRevision: 0,
      orderId, expectedOrderRevision: source.data.orderRevision, proposal: { kind: values.kind, waybillId: source.data.waybillId,
        lineIds: values.lineIds, targetNode: null, proposedCarrierEnterpriseId: null, requestedArrivalAt: values.kind === "delay" ? values.requestedArrivalAt : null,
        requestedCargo: values.kind === "cargo" ? values.requestedCargo : [], description: values.description, evidence: values.evidence } }));
  } });
  const locked = !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || editor.busy,
    disabled = locked || unavailable, choices = (bills.data?.rows ?? []).flatMap(record => record.kind === "waybill" && record.value.operatorEnterpriseId === enterpriseId
      ? [{ value: record.value.id, label: record.value.number }] : []);
  if (selected && !choices.some(value => value.value === selected.value)) choices.push(selected);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "签收与异常", slot: "navigation", to: destination("exceptions-order", { enterpriseId, orderId, side }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "command", label: "查看草稿与原影响", execute: async () => {
    const record = operation.receipt!.records[0]; navigate("exceptions-detail", { enterpriseId, recordId: record.id, kind: record.kind });
  } });
  else actions.push({ id: "save", kind: "command", label: "保存本方申请草稿", emphasis: "primary", permissions: permit("exceptions:manage"), disabled,
    confirmation: "先保存本方运单申请并核对影响，再提交给原合同责任企业；不代客户或其他企业改约。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="受托运输段变更申请" actions={actions}><ExceptionsFeedback operation={operation} error={editor.error} />
      <ListSection title="本企业原运单"><Form.Item name="waybillId" label="原执行运单" rules={[{ required: true }]}><Select disabled={locked || !can("waybills:read") || Boolean(bills.error)}
        options={choices} onChange={id => { setSelected(choices.find(value => value.value === id)); form.setFieldsValue({ lineIds: [], requestedCargo: [] }); }} /></Form.Item>
        <Button disabled={locked || bills.isFetching || !offset} onClick={() => setOffset(offset - 20)}>上一页运单</Button>
        <Button disabled={locked || bills.isFetching || offset + 20 >= (bills.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页运单</Button>
        <QueryState loading={bills.isPending && can("waybills:read")} error={bills.error} onRetry={() => bills.refetch({ throwOnError: true })}>{null}</QueryState>
        {waybillId && <QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>{null}</QueryState>}
      </ListSection>
      <ListSection title="本方拟变更安排"><Form.Item name="kind" label="申请类型" rules={[{ required: true }]}><Select disabled={disabled} options={options(TRANSPORT_CHANGE_LABELS)} /></Form.Item>
        <Form.Item name="lineIds" label="本运单原货物行" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled}
          options={source.data?.cargo.map(line => ({ value: line.lineId, label: `${line.title} · ${line.quantity} ${line.unit}` }))} /></Form.Item>
        {kind === "delay" && dateField(["requestedArrivalAt"], "本方拟交付时间", disabled)}
        {kind === "cargo" && <Form.List name="requestedCargo">{(fields, controls) => <>{fields.map(field => <ListSection key={field.key} title={`拟改货物 ${field.name + 1}`}>
          <Form.Item name={[field.name, "lineId"]} label="原货物行" rules={[{ required: true }]}><Select disabled={disabled} options={source.data?.cargo.map(line => ({ value: line.lineId, label: line.title }))} /></Form.Item>
          {quantityField([field.name, "quantity"], "本方拟承运量（沿原单位）", disabled)}{noteField([field.name, "description"], "本方拟变更内容", disabled)}
          <Button disabled={disabled} onClick={() => controls.remove(field.name)}>移除此项</Button>
        </ListSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => controls.add({})}>添加拟改货物</Button></>}</Form.List>}
        {noteField(["description"], "申请原因与拟安排", disabled)}{noteField(["evidence"], "申请原依据", disabled)}
      </ListSection>
    </CorePage>
  </Form>;
}

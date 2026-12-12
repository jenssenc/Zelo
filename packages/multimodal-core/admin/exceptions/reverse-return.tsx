/** 从原实际接回选择最终运单的实到量；提案、客户决定和实际退回分开，结果未知时只核完整原命令。 */
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, DataTableText, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { compare, decimal, exact } from "../../src/billing/decimal";
import { ExceptionsReceiptLookup, ExceptionsReceiptSchema, ProposeDisposition } from "../../src/exceptions/contracts";
import { ReverseReturnPreparation, type ReverseReturnWaybill } from "../../src/exceptions/reverse-return-contracts";
import { TransportQuantity } from "../../src/transport-resources/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { at, destination, ExceptionsFeedback, noteField, permit, unitLabels, useExceptionsNavigation } from "./shared";

type Values = { lines?: { source?: string; quantity?: unknown }[]; reason?: string; evidence?: string };
type Choice = { preparation: ReverseReturnPreparation; waybill: ReverseReturnWaybill };
function useReturnOperation(enterpriseId: string, pickupId: string) {
  const original = useRef<ReturnType<typeof ProposeDisposition.parse> | undefined>(undefined);
  return useMultimodalOriginalOperation({ module: "reverse-return-proposal", receipt: input => {
    const receipt = ExceptionsReceiptSchema.parse(input), command = original.current,
      result = receipt.records.find(value => value.kind === "disposition"), incident = receipt.records.find(value => value.kind === "incident");
    if (!command || command.kind !== "confirmed_return" || command.reversePickupDispositionId !== pickupId
      || receipt.action !== "propose_disposition" || receipt.records.length !== 2 || !result || result.revision !== 1 || result.state !== "proposed"
      || !incident || incident.id !== command.incidentId || incident.revision !== command.expectedIncidentRevision + 1 || incident.state !== "open")
      throw new Error("原退回提案结果与本次接回、异常修订或完整命令不符");
    return receipt;
  }, lookup: ExceptionsReceiptLookup.parse, identity: receipt => ({ id: pickupId, tenantId: receipt.tenantId, enterpriseId: receipt.actorEnterpriseId }),
  recovery: { command: input => {
    const command = ProposeDisposition.parse(input);
    if (command.kind !== "confirmed_return" || command.reversePickupDispositionId !== pickupId || !command.reversePlanId || !command.reverseWaybillId)
      throw new Error("原退回命令缺少本次实际接回或原逆向运单");
    original.current = command; return command;
  }, lookup: (request, operationId, input) => {
    const command = ProposeDisposition.parse(input);
    if (command.operationId !== operationId || command.kind !== "confirmed_return" || command.reversePickupDispositionId !== pickupId)
      throw new Error("原退回命令或操作号不符");
    return request(`/enterprises/${enterpriseId}/transport-dispositions/observe`, { method: "post", data: command, retryAuthentication: false });
  } } }, pickupId, enterpriseId);
}
export function ReverseReturnPage() {
  const { params } = useExceptionsNavigation(), { queryKey } = useCoreRequest();
  return <ReturnEditor key={JSON.stringify([...queryKey, params.enterpriseId, params.pickupId])} />;
}
function ReturnEditor() {
  const { params, can, navigate } = useExceptionsNavigation(), { enterpriseId, pickupId } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), [offset, setOffset] = useState(0), [selected, setSelected] = useState<Choice>();
  const operation = useReturnOperation(enterpriseId, pickupId), prefix = `/enterprises/${enterpriseId}`;
  const query = useQuery({ queryKey: [...queryKey, "reverse-return-preparation", enterpriseId, pickupId, offset],
    enabled: can("exceptions:read") && operation.ready && !operation.unknown && !operation.receipt && !selected,
    meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const value = ReverseReturnPreparation.parse(await request(`${prefix}/transport-reverse-returns/${pickupId}/preparation`, { signal, params: { offset, limit: 20 } }));
      if (value.enterpriseId !== enterpriseId || value.pickupId !== pickupId) throw new Error("原接回或企业范围不符"); return value;
    } });
  const blocked = !can("exceptions:read") || !can("exceptions:confirm") || !operation.ready || operation.unknown || operation.busy
    || Boolean(operation.receipt) || Boolean(query.error) || query.isFetching;
  const editor = useCoreForm({ form, permissions: permit("exceptions:confirm"), disabled: blocked || !selected, onSave: async values => {
    if (blocked || !selected) throw new Error("请先选择本次接回的最终实到运单");
    const { preparation, waybill } = selected;
    const lines = waybill.positions.flatMap((position, index) => {
      const value = values.lines?.[index], amount = TransportQuantity.parse(value?.quantity);
      if (compare(decimal(amount), exact(0n)) === 0) return [];
      const hold = value?.source === "available" ? null : position.holds.find(hold => hold.id === value?.source);
      if (value?.source !== "available" && !hold || hold && compare(decimal(amount), decimal(hold.quantity)) !== 0
        || !hold && compare(decimal(amount), decimal(position.available)) > 0) throw new Error(`${position.title} 的退回量须来自可用量或本异常完整原冻结`);
      return [{ positionId: position.id, expectedRevision: position.revision, quantity: amount, holdId: hold?.id ?? null }];
    });
    return operation.execute(`${prefix}/transport-dispositions`, ProposeDisposition.parse({ operationId: crypto.randomUUID(),
      incidentId: preparation.incidentId, expectedIncidentRevision: preparation.incidentRevision, kind: "confirmed_return", lines,
      reason: values.reason, evidence: values.evidence, node: preparation.node, reversePlanId: waybill.planId,
      reverseWaybillId: waybill.waybillId, reversePickupDispositionId: pickupId }));
  } });
  const disabled = blocked || editor.busy, actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "原实际接回", slot: "navigation",
    to: destination("exceptions-detail", { enterpriseId, kind: "disposition", recordId: pickupId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原退回提案", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); if (result) editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "command", label: "查看退回提案", execute: async () => {
    const result = operation.receipt!.records.find(value => value.kind === "disposition")!;
    navigate("exceptions-detail", { enterpriseId, kind: "disposition", recordId: result.id });
  } });
  else if (selected) actions.push({ id: "choose", kind: "command", label: "重新选择运单", disabled,
    confirmation: editor.dirty ? "放弃本次尚未提交的退回量和依据，重新选择原实到运单。" : undefined,
    execute: async () => { form.resetFields(); editor.markClean(); setSelected(undefined); } },
    { id: "save", kind: "command", label: "提交退回提案", permissions: permit("exceptions:confirm"), disabled, pending: editor.busy, emphasis: "primary",
      confirmation: "本次只提出实际退回方案。原客户接受后，实际保管企业记录交出，再由货主核实最终接收人已收回货物。",
      execute: () => form.validateFields().then(editor.submit) });
  else actions.push({ id: "refresh", kind: "command", label: "重读实到运单", intent: "refresh", disabled: blocked || editor.dirty,
    execute: () => query.refetch({ throwOnError: true }) });
  return <Form form={form} layout="vertical" disabled={disabled} onValuesChange={editor.formProps.onValuesChange} onFinish={editor.formProps.onFinish}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="准备最终退回" summary="货主接受方案、保管企业交出、货主实收确认分别办理。" actions={actions}>
      <ExceptionsFeedback operation={operation} error={editor.error} />
      {!can("exceptions:read") && <Alert type="info" title="需要原异常读取权限" />}
      {!selected && !operation.unknown && !operation.receipt && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {query.data && <ListSection title="已到达的最终逆向运单"><Table rowKey="waybillId" dataSource={query.data.rows} pagination={false} columns={[
          { title: "运单", key: "number", render: (_, value) => <DataTableText primary={value.number} secondary={`实际到达 ${at(value.arrivedAt)}`} /> },
          { title: "待退货物行", key: "lines", render: (_, value) => value.positions.length },
          { title: "操作", key: "action", render: (_, value) => <Button disabled={disabled || !value.positions.some(position => compare(decimal(position.available), exact(0n)) > 0 || position.holds.length > 0)}
            onClick={() => { setSelected({ preparation: query.data!, waybill: value }); form.setFieldsValue({ lines: value.positions.map(() => ({ source: "available", quantity: "0" })) }); editor.markClean(); }}>准备退回</Button> }
        ]} /><Button disabled={disabled || offset === 0} onClick={() => setOffset(offset - 20)}>上一页</Button>
          <Button disabled={disabled || offset + 20 >= query.data.total} onClick={() => setOffset(offset + 20)}>下一页</Button>
          {query.data.total === 0 && <Alert type="info" title="本次接回还没有可办理的最终实到运单" />}
        </ListSection>}
      </QueryState>}
      {selected && !operation.receipt && <>
        <ListSection title="原退回范围"><RecordFacts items={[
          { key: "order", label: "原合同", value: selected.preparation.orderNumber }, { key: "waybill", label: "逆向运单", value: selected.waybill.number },
          { key: "arrival", label: "实际到达", value: at(selected.waybill.arrivedAt) }, { key: "receiver", label: "最终接收人", value: selected.preparation.receiver.name },
          { key: "authority", label: "接收授权依据", value: selected.preparation.receiver.authorityEvidence, wide: true }
        ]} /></ListSection>
        {selected.waybill.positions.map((position, index) => <FormSection key={position.id} title={`${position.title} · ${position.unit === "container" ? "箱" : unitLabels[position.unit]}`}>
          <Form.Item name={["lines", index, "source"]} label="本次处置来源" rules={[{ required: true }]}><Select disabled={disabled} options={[
            { value: "available", label: `可用量 ${position.available}` }, ...position.holds.map(hold => ({ value: hold.id, label: `本异常冻结 ${hold.quantity}（整项处置）` }))
          ]} /></Form.Item>
          <Form.Item name={["lines", index, "quantity"]} label="本次退回量（不处理填0）" dependencies={[["lines", index, "source"]]} rules={[{ required: true }, { validator: async (_, value) => {
            const amount = TransportQuantity.safeParse(value); if (!amount.success) throw new Error("填写非负数量，最多六位小数");
            if (compare(decimal(amount.data), exact(0n)) === 0) return;
            const source = form.getFieldValue(["lines", index, "source"]), hold = source === "available" ? null : position.holds.find(value => value.id === source);
            if (source !== "available" && !hold || hold && compare(decimal(amount.data), decimal(hold.quantity)) !== 0
              || !hold && compare(decimal(amount.data), decimal(position.available)) > 0) throw new Error("退回量不能超过可用量；本异常冻结须整项处置");
          } }]}><Input inputMode="decimal" disabled={disabled} /></Form.Item>
        </FormSection>)}
        <ListSection title="本次提案依据">{noteField(["reason"], "退回事由", disabled)}{noteField(["evidence"], "方案依据", disabled)}</ListSection>
      </>}
    </CorePage>
  </Form>;
}

/** 从已读失败退款核对并保存原后继关联；预检不写资金，失应答只按原号读取。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { RefundSchema, SettlementId, type Refund } from "../../src/settlements/contracts";
import { ConfirmRefundFollowup, RefundFollowupLookup, RefundFollowupPreparation, RefundFollowupReceipt, RefundFollowupView } from "../../src/settlements/refund-followups/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";

const page = "settlement-refund-followup", fields = ConfirmRefundFollowup.pick({ successorId: true, evidence: true }),
  locator = ConfirmRefundFollowup.pick({ operationId: true, successorId: true, originalRevision: true, successorRevision: true, sourceFingerprint: true }).strip();
type Values = z.infer<typeof fields>;
function RefundFollowupPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <RefundFollowupEditor key={JSON.stringify([queryKey, params])} />;
}
function RefundFollowupEditor() {
  const { params, navigate, can } = useSettlementNavigation(), enterpriseId = SettlementId.parse(params.enterpriseId), refundId = SettlementId.parse(params.refundId),
    { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<Values>(), selected = Form.useWatch("successorId", form);
  const readable = Boolean(session.data?.tenantId) && can("settlements:read"), writable = readable && can("settlements:refund"),
    path = settlementPath(enterpriseId, `refunds/${refundId}/followup`);
  const [prepared, setPrepared] = useState<RefundFollowupPreparation>(), [preparing, setPreparing] = useState(false), [preparationError, setPreparationError] = useState<unknown>();
  const generation = useRef(0), lifetime = useRef(new AbortController()), previewBusy = useRef(false),
    expected = useRef<z.infer<typeof locator> | undefined>(undefined), scope = useRef({ readable, writable });
  scope.current = { readable, writable };
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; ++generation.current;
    return () => { controller.abort(); ++generation.current; }; }, [request]);
  const operation = useMultimodalOriginalOperation<RefundFollowupReceipt>({ module: "refund-followup", receipt(input) {
    if (!scope.current.readable) throw new DOMException("当前退款读取权已变化", "AbortError");
    const receipt = RefundFollowupReceipt.parse(input), value = receipt.value, original = expected.current;
    if (receipt.enterpriseId !== enterpriseId || value.enterpriseId !== enterpriseId || value.original.id !== refundId || value.operationId !== receipt.operationId
      || value.original.tenantId !== session.data?.tenantId || value.successor.tenantId !== session.data?.tenantId
      || value.original.enterpriseId !== enterpriseId || value.successor.enterpriseId !== enterpriseId
      || !original || original.operationId !== receipt.operationId || original.successorId !== value.successor.id
      || original.originalRevision !== value.original.revision || original.successorRevision !== value.successor.revision || original.sourceFingerprint !== value.sourceFingerprint)
      throw new Error("原收据与本次退款、后继或已核依据不一致");
    return receipt;
  }, lookup: input => RefundFollowupLookup.parse(input), identity(receipt) {
    return { id: receipt.value.original.id, tenantId: receipt.value.original.tenantId, enterpriseId: receipt.enterpriseId, subjectId: receipt.value.confirmedBy };
  }, recovery: { command(input) { const value = locator.parse(input); expected.current = value; return value; },
    lookup: (currentRequest, operationId) => currentRequest(`${path}/operations/${operationId}`) } }, refundId, enterpriseId);
  const source = useQuery({ queryKey: [...queryKey, "refund-followup", enterpriseId, refundId], enabled: readable, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = RefundFollowupView.parse(await request(path, { signal }));
      if (value.enterpriseId !== enterpriseId || value.refundId !== refundId || value.original.id !== refundId
        || [value.original, value.terminal, ...value.candidates, ...value.links.flatMap(link => [link.original, link.successor])]
          .some(refund => refund.tenantId !== session.data?.tenantId || refund.enterpriseId !== enterpriseId)) throw new Error("已读退款超出当前企业或原对象");
      return value;
    } });
  const ready = readable && source.isSuccess && !source.error && !source.isPlaceholderData && !source.isFetching && source.fetchStatus === "idle",
    value = ready ? source.data : undefined, receipt = readable ? operation.receipt : undefined, candidate = value?.candidates.find(refund => refund.id === selected),
    available = value?.original.state === "failed" && value.links.length === 0,
    preparedCurrent = Boolean(prepared && candidate && value && prepared.successor.id === selected
      && JSON.stringify(prepared.original) === JSON.stringify(value.original) && JSON.stringify(prepared.successor) === JSON.stringify(candidate)),
    locked = !writable || !ready || !available || operation.busy || operation.unknown || !operation.ready || preparing || Boolean(receipt);
  const editor = useCoreForm({ form, permissions: permit("settlements:refund"), disabled: locked || !preparedCurrent,
    onSave: async input => {
      if (locked || !preparedCurrent || !prepared || !scope.current.writable || !session.isCurrent("multimodal"))
        throw new Error("原退款、后继或权限已变化，请保留输入重新核对");
      const command = ConfirmRefundFollowup.omit({ operationId: true }).parse({ ...fields.parse(input), originalRevision: prepared.original.revision,
        successorRevision: prepared.successor.revision, sourceFingerprint: prepared.sourceFingerprint });
      return operation.execute(path, command);
    } });
  const prepare = async () => {
    if (locked || previewBusy.current || !value || !candidate || !session.isCurrent("multimodal")) throw new Error("请从已读原记录选择后继退款");
    const opening = generation.current, signal = lifetime.current.signal, original = value.original;
    previewBusy.current = true; setPreparing(true); setPrepared(undefined); setPreparationError(undefined);
    try {
      const result = RefundFollowupPreparation.parse(await request(`${path}/prepare`, { method: "post", data: { successorId: candidate.id }, signal, retryAuthentication: false }));
      signal.throwIfAborted();
      if (opening !== generation.current || !scope.current.writable || !session.isCurrent("multimodal") || result.enterpriseId !== enterpriseId
        || JSON.stringify(result.original) !== JSON.stringify(original) || JSON.stringify(result.successor) !== JSON.stringify(candidate))
        throw new Error("两次原退款依据已变化，请保留说明重新读取");
      setPrepared(result);
    } catch (error) { if (opening === generation.current) setPreparationError(error); throw error; }
    finally { if (opening === generation.current) { previewBusy.current = false; setPreparing(false); } }
  };
  const actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: "返回原退款", slot: "navigation", to: destination("settlement-detail", { enterpriseId, kind: "refunds", recordId: refundId }) },
    { id: "refresh", kind: "command", label: "刷新原记录", slot: "tools", intent: "refresh", permissions: permit("settlements:read"),
      disabled: !readable || operation.busy || preparing, execute: () => source.refetch({ throwOnError: true }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原关联结果", permissions: permit("settlements:read"),
    disabled: !readable || operation.busy || !operation.ready, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!receipt && available) actions.push({ id: "prepare", kind: "command", label: "核对后继依据", permissions: permit("settlements:refund"),
    disabled: locked || !candidate, execute: prepare }, { id: "save", kind: "save", label: "确认关联", permissions: permit("settlements:refund"), form,
    disabled: locked || !preparedCurrent, onSave: editor.submit });
  if (value?.terminal.state === "failed" && value.terminal.id !== refundId) actions.push({ id: "terminal", kind: "navigate", label: "处理后继失败退款",
    permissions: permit("settlements:read"), to: destination(page, { enterpriseId, refundId: value.terminal.id }) });
  return <><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy || preparing} />
    <RecordDetailLayout title="失败退款后继" onBack={() => navigate("settlement-detail", { enterpriseId, kind: "refunds", recordId: refundId })}
      header={<CorePage actions={actions}>{null}</CorePage>}>
      {!readable && <Alert type="warning" title="当前无权读取原退款" description="原输入与操作号保留，恢复读取权后可核对原结果。" />}
      {readable && <QueryState loading={source.fetchStatus !== "paused" && (source.isPending || source.isFetching || source.isPlaceholderData)} error={source.error}
        onRetry={() => source.refetch({ throwOnError: true })}>{source.fetchStatus === "paused" ? <Alert type="info" title="原退款读取已暂停，请恢复连接后刷新" /> : null}</QueryState>}
      {readable && !writable && <Alert type="info" title="当前可读取原记录，确认关联仍需退款办理权限" />}
      {operation.unknown && <Alert type="warning" title="本次关联结果尚待核实" description={`保留原操作号 ${operation.operationId}，请核对原结果。`} />}
      {Boolean(operation.failure || preparationError || editor.error) && <Alert type="error" title="尚未确认本次关联结果"
        description={transportOperationFailure(operation.failure || preparationError || editor.error)} />}
      {receipt && <Alert type="success" title="原退款后继关联已保存" description="没有新发起退款。请刷新查看当前履行结果，原失败记录及银行结果保留。" />}
      {value && <RecordDetailStack><FormSection title="原退款依据"><RecordFacts items={[
        { key: "refund", label: "原失败退款", value: value.original.id }, { key: "amount", label: "原退款金额", value: `${value.original.amount} 元` },
        { key: "source", label: "原变更依据", value: value.original.changeSourceId }, { key: "result", label: "原结果凭据", value: value.original.resultReference ?? "待核" },
        { key: "time", label: "原结果发生时间", value: at(value.original.resultAt) }]} /></FormSection>
        <Alert type={value.fulfilled ? "success" : "info"} title={value.fulfilled ? "已核准后继成功履行原退款意图" : "原退款意图仍待处理"}
          description={value.fulfilled ? "对应资金仍按原成功退款及反向核销计算一次，其他结单义务分别核对。" : "未知结果须先核原号；确定失败后沿原退款办理，取得准确终态后才能关联。"} />
        {value.links.length > 0 && <FormSection title="已核准后继"><Table<RefundFollowupView["links"][number]> rowKey="id" pagination={false} dataSource={value.links}
          columns={[{ title: "原失败退款", key: "original", render: (_, row) => row.original.id }, { title: "后继退款", key: "successor", render: (_, row) => row.successor.id },
            { title: "后继原结果", key: "state", render: (_, row) => row.successor.state === "succeeded" ? "已核实成功" : "已核实失败" },
            { title: "核准依据", dataIndex: "evidence" }, { title: "确认时间", dataIndex: "confirmedAt", render: time => at(time) }]} /></FormSection>}
        {available && !value.candidates.length && <Alert type="info" title="尚无可关联的准确后继" description="沿原退款流程核实后继结果后刷新，不以另一笔成功退款或余额为零替代原意图。" />}
        {preparedCurrent && prepared && <FormSection title="待确认关联"><RecordFacts items={[
          { key: "target", label: "后继原退款", value: prepared.successor.id }, { key: "state", label: "后继原结果", value: prepared.successor.state === "succeeded" ? "已核实成功" : "已核实失败，仍未履行完成" },
          { key: "amount", label: "后继原金额", value: `${prepared.successor.amount} 元` }, { key: "reference", label: "银行原结果", value: prepared.successor.resultReference }]} /></FormSection>}
      </RecordDetailStack>}
      <Form form={form} layout="vertical" {...editor.formProps} hidden={!readable || Boolean(value?.links.length)}>
        <FormSection title="选择原后继并核准关联"><Form.Item name="successorId" label="后继退款记录" rules={[{ required: true }]}>
          <Select disabled={locked} options={(value?.candidates ?? []).map(refund => ({ value: refund.id,
            label: `${refund.resultReference} · ${refund.amount} 元 · ${refund.state === "succeeded" ? "已成功" : "已失败"}` }))} /></Form.Item>
          <Form.Item name="evidence" label="同一退款意图的核准依据" rules={[{ required: true, whitespace: true }, { max: 2000 }]}>
            <Input.TextArea disabled={locked} maxLength={2000} /></Form.Item></FormSection>
      </Form>
    </RecordDetailLayout></>;
}
export function refundFollowupPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: page, path: "/enterprises/:enterpriseId/settlements/refunds/:refundId/followup", title: "失败退款后继",
    parent: "settlements-enterprise", permissions: permit("settlements:read"), component: RefundFollowupPage }];
}
export function refundFollowupAction(enterpriseId: string, input: Refund): Extract<CoreAdminPageAction<unknown>, { kind: "navigate" }> | undefined {
  const value = RefundSchema.parse(input); if (value.enterpriseId !== enterpriseId || value.state !== "failed") return;
  return { id: "refund-followup", kind: "navigate", label: "核对退款后继", permissions: permit("settlements:read"),
    to: destination(page, { enterpriseId: value.enterpriseId, refundId: value.id }) };
}

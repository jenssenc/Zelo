/** 从已确认原款项人工核准退款依据。复用公共表单和操作号恢复，不发出退款。 */
import { useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, ListSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { MoneyMovementSchema, SettlementId, type Charge, type MoneyMovement, type SettlementAllocation } from "../../src/settlements/contracts";
import { ConfirmRefundChangeApproval, RefundChangeApprovalLookup, RefundChangeApprovalReceipt, RefundChangeApprovalView } from "../../src/settlements/refund-change-approvals/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";
import { settlementSourceDestination } from "./form-definition";

const page = "settlement-refund-change-approvals";
const fields = ConfirmRefundChangeApproval.omit({ operationId: true, sourceFingerprint: true });
const locator = ConfirmRefundChangeApproval.pick({ operationId: true, allocationId: true, sourceFingerprint: true, creditAdjustmentId: true }).strip();
type Values = z.infer<typeof fields>;

function RefundChangeApprovalPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <RefundChangeApprovalEditor key={JSON.stringify([queryKey, params])} />;
}

function RefundChangeApprovalEditor() {
  const { params, can, navigate } = useSettlementNavigation(), { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const enterpriseId = SettlementId.parse(params.enterpriseId), movementId = SettlementId.parse(params.movementId), tenantId = session.data?.tenantId;
  const origin = params.chargeId || params.allocationId ? { chargeId: SettlementId.parse(params.chargeId), allocationId: SettlementId.parse(params.allocationId) } : null;
  const path = settlementPath(enterpriseId, `movements/${movementId}/refund-approvals`), [form] = Form.useForm<Values>();
  const selected = Form.useWatch("allocationId", form), selectedCredit = Form.useWatch("creditAdjustmentId", form);
  const readable = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read"), writable = readable && can("settlements:refund");
  const currentRead = useRef(readable), original = useRef<z.infer<typeof locator> | undefined>(undefined);
  currentRead.current = readable;
  const [reviewed, setReviewed] = useState<{ allocationId: string; creditAdjustmentId?: string; sourceFingerprint: string }>();
  const operation = useMultimodalOriginalOperation<RefundChangeApprovalReceipt>({ module: "refund-change-approval", receipt(input) {
    if (!currentRead.current) throw new DOMException("当前退款读取权已变化", "AbortError");
    const receipt = RefundChangeApprovalReceipt.parse(input), { value } = receipt, issued = original.current;
    if (receipt.enterpriseId !== enterpriseId || value.enterpriseId !== enterpriseId || value.tenantId !== tenantId || value.movementId !== movementId
      || value.operationId !== receipt.operationId || !issued || issued.operationId !== receipt.operationId || issued.allocationId !== value.allocationId
      || issued.sourceFingerprint !== value.sourceFingerprint || issued.creditAdjustmentId !== value.creditAdjustmentId)
      throw new Error("原收据与该款项、核销行和核准依据不一致");
    return receipt;
  }, lookup: input => RefundChangeApprovalLookup.parse(input), identity(receipt) {
    return { id: receipt.value.movementId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, subjectId: receipt.value.approvedBy };
  }, recovery: { command(input) { const value = locator.parse(input); original.current = value; return value; },
    lookup: (read, operationId) => read(`${path}/operations/${operationId}`) } }, movementId, enterpriseId);

  const query = useQuery({ queryKey: [...queryKey, "refund-change-approvals", enterpriseId, movementId], enabled: readable, refetchOnMount: "always", meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = RefundChangeApprovalView.parse(await request(path, { signal }));
      if (value.enterpriseId !== enterpriseId || value.movementId !== movementId || value.tenantId !== tenantId
        || value.approvals.some(row => row.tenantId !== tenantId || row.enterpriseId !== enterpriseId || row.movementId !== movementId))
        throw new Error("退款核准与原企业或款项不一致");
      return value;
    } });
  const current = readable && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" ? query.data : undefined;
  const choices = current?.choices.filter(row => !origin || row.chargeId === origin.chargeId && row.allocationId === origin.allocationId && row.creditOptions?.length) ?? [];
  const line = choices.find(item => item.allocationId === selected), receipt = readable ? operation.receipt : undefined;
  const selectedBasis = selectedCredit ? line?.creditOptions?.find(row => row.adjustmentId === selectedCredit) : origin ? undefined : line;
  const changed = Boolean(reviewed && current && (!line || line.allocationId !== reviewed.allocationId || selectedCredit !== reviewed.creditAdjustmentId
    || selectedBasis?.sourceFingerprint !== reviewed.sourceFingerprint));
  const locked = !writable || !current || operation.unknown || operation.busy || !operation.ready || Boolean(receipt);
  const editor = useCoreForm({ form, permissions: permit("settlements:refund"), disabled: locked || !line || !reviewed || changed,
    onSave: async input => {
      if (locked || !line || changed || !reviewed || !session.isCurrent("multimodal") || !can("settlements:refund") || input.allocationId !== line.allocationId
        || input.creditAdjustmentId !== reviewed.creditAdjustmentId)
        throw new Error("请重新选择并核对当前原核销行");
      const raw = input.maximumAmount.trim();
      if (!/^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(raw)) throw new Error("请填写有效退款金额，最多两位小数");
      const [whole, fraction = ""] = raw.split(".");
      const values = fields.parse({ ...input, maximumAmount: `${whole}.${fraction.padEnd(2, "0")}` });
      return operation.execute(path, { ...values, sourceFingerprint: reviewed.sourceFingerprint });
    } });
  const actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: origin ? "返回原费用" : "返回原款项", slot: "navigation",
      to: destination("settlement-detail", { enterpriseId, kind: origin ? "charges" : "movements", recordId: origin?.chargeId ?? movementId }) },
    { id: "refresh", kind: "command", label: "刷新原核销与退款依据", slot: "tools", intent: "refresh", permissions: permit("settlements:read"),
      disabled: !readable || operation.busy || editor.busy, execute: () => query.refetch({ throwOnError: true }) }];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原核准结果", permissions: permit("settlements:read"),
    disabled: !readable || !operation.ready || operation.busy, execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (receipt) actions.push({ id: "next", kind: "command", label: "继续核准其他依据", permissions: permit("settlements:refund"), disabled: !writable,
    execute: async () => { await query.refetch({ throwOnError: true }); form.resetFields(); setReviewed(undefined); operation.prepareNext(); editor.markClean(); } });
  else if (choices.length) actions.push({ id: "save", kind: "save", label: "确认已核实的退款金额", permissions: permit("settlements:refund"),
    disabled: locked || !line || !reviewed || changed, emphasis: "primary", form, onSave: editor.submit });
  if (receipt) actions.push({ id: "prepare-refund", kind: "navigate", label: "准备本次退款草稿", permissions: permit("settlements:prepare"),
    disabled: !readable || operation.busy || operation.unknown || editor.busy,
    to: settlementSourceDestination(enterpriseId, "refund-from-approval", receipt.value.id, movementId) });

  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={origin ? "核准费用调减退款" : "核准变更退款依据"} actions={actions}>
      <QueryState loading={query.isPending && readable} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      {operation.unknown && <Alert type="warning" title="核准结果待核对" description="使用原操作号核对后再继续。" />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="本次核准未能继续" description={transportOperationFailure(operation.failure || editor.error)} />}
      {receipt && <Alert type="success" title={`已核准 ${receipt.value.maximumAmount} 元`} description={"customerId" in receipt.value
        ? "货主可从原款项选择该依据。实际退款进度请核对原退款记录。" : "请沿原付款准备退回草稿；只有核实供应商实际退回后才冲减原净付款。"} />}
      {current && <><FormSection title={"customerId" in current ? "原收款依据" : "原采购付款依据"}><RecordFacts items={[
        { key: "movement", label: "原款项", value: current.movementId },
        { key: "counterparty", label: "customerId" in current ? "原客户" : "原供应商", value: "customerId" in current ? current.customerId : current.supplierId },
        { key: "account", label: "customerId" in current ? "原收款账户" : "原付款及退回账户", value: `${current.account.bankName} · ${current.account.accountName}` }
      ]} /></FormSection>
      {!receipt && choices.length > 0 && <FormSection title="本次财务核准">
        <Form.Item name="allocationId" label="原正向核销" rules={[{ required: true }]}><Select disabled={locked} options={choices.map(item => ({ value: item.allocationId,
          label: origin ? `${item.chargeName} · 原核销 ${item.allocatedAmount} 元` : `${item.chargeName} · 原核销 ${item.allocatedAmount} 元 · 最高可核准 ${item.maximumAmount} 元 · ${item.allocationId}` }))}
          onChange={id => {
            const item = choices.find(value => value.allocationId === id);
            form.setFieldValue("creditAdjustmentId", undefined);
            setReviewed(origin ? undefined : item);
          }} /></Form.Item>
        {(origin || Boolean(line?.creditOptions?.length)) && <Form.Item name="creditAdjustmentId" label="已确认费用调减" rules={[{ required: Boolean(origin) }]}>
          <Select disabled={locked || !line} allowClear={!origin} options={line?.creditOptions?.map(row => ({ value: row.adjustmentId,
            label: `${at(row.occurredAt)} · ${row.reason} · 调减 ${row.confirmedGross} 元 · 本次至多 ${row.maximumAmount} 元` })) ?? []}
            onChange={id => {
              const item = line?.creditOptions?.find(row => row.adjustmentId === id);
              setReviewed(line && item ? { allocationId: line.allocationId, creditAdjustmentId: item.adjustmentId, sourceFingerprint: item.sourceFingerprint }
                : origin ? undefined : line);
            }} />
        </Form.Item>}
        {changed && <Alert type="warning" title="原核销或可核准金额已变化" description="请重新选择原核销和调减依据，再核对金额和凭据。" />}
        <Form.Item name="maximumAmount" label="经核实应退金额（元）" rules={[{ required: true }]}><Input inputMode="decimal" disabled={locked} maxLength={27} /></Form.Item>
        <Form.Item name="decisionReference" label="原财务核准单号及行号" rules={[{ required: true }]}><Input disabled={locked} maxLength={160} /></Form.Item>
        <Form.Item name="reason" label="退款原因" rules={[{ required: true }]}><Input disabled={locked} maxLength={300} /></Form.Item>
        <Form.Item name="evidence" label="实际业务调整及金额核准凭据" rules={[{ required: true }]}><Input.TextArea disabled={locked} maxLength={2000} rows={3} /></Form.Item>
      </FormSection>}
      {!receipt && !choices.length && <Alert type="info" title={origin ? "这笔核销暂无可按调减核准的金额" : "当前没有可核准的原核销余额"}
        description={origin ? "请核对该费用的实际多收付款、其他款项的在途退款及已有核准。" : "请从原款项核对账户、退款占用及预收余款。"} />}
      <ListSection title="已核准的原退款依据"><Table rowKey="id" pagination={false} dataSource={current.approvals} columns={[
        { title: "核准单号及行号", dataIndex: "decisionReference" }, { title: "原费项", dataIndex: "chargeId" }, { title: "核准金额（元）", dataIndex: "maximumAmount" },
        { title: "办理人", dataIndex: "approvedBy" }, { title: "核准时间", dataIndex: "approvedAt", render: at }, { title: "核准凭据", dataIndex: "evidence" },
        { title: "办理", key: "prepare", render: (_, value) => <Button disabled={!can("settlements:prepare") || operation.busy || operation.unknown || editor.busy}
          onClick={() => {
            const target = settlementSourceDestination(enterpriseId, "refund-from-approval", value.id, movementId);
            navigate(target.pageId, target.params);
          }}>准备退款草稿</Button> }
      ]} /></ListSection></>}
    </CorePage>
  </Form>;
}

export function refundChangeApprovalPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: page, path: "/enterprises/:enterpriseId/settlements/movements/:movementId/refund-approvals", title: "核准变更退款依据",
    parent: "settlements-enterprise", permissions: permit("settlements:read"), component: RefundChangeApprovalPage }];
}
export function refundChangeApprovalAction(enterpriseId: string, input: MoneyMovement): Extract<CoreAdminPageAction<unknown>, { kind: "navigate" }> | undefined {
  const value = MoneyMovementSchema.parse(input);
  if (value.enterpriseId !== enterpriseId || value.state !== "confirmed" || value.claim) return;
  return { id: "refund-change-approval", kind: "navigate", label: value.kind === "receipt" ? "核准变更退款依据" : "核准供应商退回依据", permissions: permit("settlements:read"),
    to: destination(page, { enterpriseId, movementId: value.id }) };
}
export function feeCreditRefundDestination(enterpriseId: string, charge: Charge, allocation: SettlementAllocation) {
  if (charge.enterpriseId !== enterpriseId || charge.state !== "confirmed" || charge.source.kind === "claim" || allocation.kind !== "allocate"
    || allocation.tenantId !== charge.tenantId || allocation.enterpriseId !== enterpriseId || allocation.chargeId !== charge.id) return;
  return { pageId: page, params: { enterpriseId, movementId: allocation.movementId, chargeId: charge.id, allocationId: allocation.id } };
}

/** 从已读原成本准备并确认归零；金额来自原服务，未知结果保留原号，回读不要求仍有写权。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, CorePage, DataTableText, Form, Input, QueryState, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { CostAllocationSchema, SettlementId, type CostAllocation } from "../../src/settlements/contracts";
import { SettlementReceiptSchema, type SettlementReceipt } from "../../src/settlements/receipt-contracts";
import { CostReversalPreparation, CostReversalView, ReverseCost } from "../../src/settlements/cost-reversals/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";

const page = "settlement-cost-reversal", fields = ReverseCost.pick({ evidence: true });
type Values = z.infer<typeof fields>;
const lookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: SettlementReceiptSchema }).strict()]);
function CostReversalPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <CostReversalEditor key={JSON.stringify([queryKey, params])} />;
}
function CostReversalEditor() {
  const { params, navigate, can } = useSettlementNavigation(), enterpriseId = SettlementId.parse(params.enterpriseId),
    costId = SettlementId.parse(params.costId), { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<Values>();
  const readable = Boolean(session.data?.tenantId) && can("settlements:read"),
    writable = readable && can("settlements:cost") && can("settlements:confirm");
  const [prepared, setPrepared] = useState<CostReversalPreparation>(), [preparing, setPreparing] = useState(false), [preparationError, setPreparationError] = useState<unknown>();
  const generation = useRef(0), lifetime = useRef(new AbortController()), previewBusy = useRef(false), scope = useRef({ readable, writable });
  scope.current = { readable, writable };
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; ++generation.current;
    return () => { controller.abort(); ++generation.current; }; }, [request]);
  const operation = useMultimodalOriginalOperation<SettlementReceipt>({ module: "cost-reversal", receipt(input) {
    if (!scope.current.readable) throw new DOMException("当前原成本读取权已变化", "AbortError");
    const value = SettlementReceiptSchema.parse(input);
    if (value.enterprise.id !== enterpriseId || value.settlement.kind !== "cost" || value.settlement.value.enterpriseId !== enterpriseId
      || value.settlement.value.tenantId !== value.enterprise.tenantId || value.settlement.value.replacesId !== costId
      || value.settlement.value.sourceId !== value.operationId || value.settlement.value.amount !== "0.00")
      throw new Error("原归零收据与本企业原成本不符");
    return value;
  }, lookup: input => lookup.parse(input), identity(value) {
    if (value.settlement.kind !== "cost") throw new Error("原结果不是成本归零");
    return { id: value.settlement.value.replacesId ?? "", tenantId: value.enterprise.tenantId, enterpriseId: value.enterprise.id,
      subjectId: value.settlement.value.createdBy };
  } }, costId, enterpriseId);
  const source = useQuery({ queryKey: [...queryKey, "cost-reversal", enterpriseId, costId], enabled: readable, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = CostReversalView.parse(await request(settlementPath(enterpriseId, `costs/${costId}/reversal`), { signal }));
      if (value.enterpriseId !== enterpriseId || value.costId !== costId || value.original.id !== costId
        || [value.original, value.current].some(cost => cost.enterpriseId !== enterpriseId || cost.tenantId !== session.data?.tenantId))
        throw new Error("已读成本与当前企业或原对象不符");
      return value;
    } });
  const ready = readable && source.isSuccess && !source.isPlaceholderData && !source.isFetching && source.fetchStatus === "idle" && !source.error,
    receipt = readable ? operation.receipt : undefined,
    waitingForCurrent = Boolean(receipt && ready && source.data.current.id === costId),
    value = ready && !waitingForCurrent ? source.data : undefined,
    preparedCurrent = Boolean(value?.reversible && prepared && value.current.id === costId
      && JSON.stringify(prepared.original) === JSON.stringify(value.original)),
    locked = !writable || !ready || !value?.reversible || operation.busy || operation.unknown || !operation.ready || preparing || Boolean(receipt);
  const editor = useCoreForm({ form, permissions: [...permit("settlements:cost"), ...permit("settlements:confirm")],
    disabled: locked || !preparedCurrent, onSave: async input => {
    if (locked || !prepared || !preparedCurrent || !scope.current.writable || !session.isCurrent("multimodal"))
      throw new Error("原成本或权限已变化，请保留依据重新准备");
    const command = ReverseCost.omit({ operationId: true }).parse({ ...fields.parse(input), expectedRevision: prepared.expectedRevision,
      sourceFingerprint: prepared.sourceFingerprint });
    return operation.execute(settlementPath(enterpriseId, `costs/${costId}/reversal`), command);
  } });
  const prepare = async () => {
    if (locked || previewBusy.current || !value || !session.isCurrent("multimodal")) throw new Error("请先读取当前原成本及财务权限");
    const opening = generation.current, signal = lifetime.current.signal, original = value.original;
    previewBusy.current = true; setPreparing(true); setPrepared(undefined); setPreparationError(undefined);
    try {
      const result = CostReversalPreparation.parse(await request(settlementPath(enterpriseId, `costs/${costId}/reversal/prepare`),
        { method: "post", data: {}, signal, retryAuthentication: false }));
      signal.throwIfAborted();
      if (opening !== generation.current || !scope.current.writable || !session.isCurrent("multimodal")
        || result.enterpriseId !== enterpriseId || result.costId !== costId || result.expectedRevision !== original.revision
        || JSON.stringify(result.original) !== JSON.stringify(original)) throw new Error("原成本或页面范围已变化，请保留依据重新读取");
      setPrepared(result);
    } catch (error) { if (opening === generation.current) setPreparationError(error); throw error; }
    finally { if (opening === generation.current) { previewBusy.current = false; setPreparing(false); } }
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回企业账务", slot: "navigation",
    to: destination("settlements-enterprise", { enterpriseId }) },
  { id: "refresh", kind: "command", label: "刷新原成本", slot: "tools", intent: "refresh", permissions: permit("settlements:read"),
    disabled: !readable || operation.busy || preparing, execute: () => source.refetch({ throwOnError: true }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原归零结果", permissions: permit("settlements:read"),
    disabled: !readable || operation.busy || !operation.ready, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!receipt) actions.push({ id: "prepare", kind: "command", label: "准备归零", permissions: [...permit("settlements:cost"), ...permit("settlements:confirm")],
    disabled: locked, execute: prepare }, { id: "save", kind: "save", label: "确认归零", permissions: [...permit("settlements:cost"), ...permit("settlements:confirm")],
    form, disabled: locked || !preparedCurrent, onSave: editor.submit });
  if (value && value.current.id !== costId) actions.push({ id: "current", kind: "navigate", label: "查看当前成本", permissions: permit("settlements:read"),
    to: destination(page, { enterpriseId, costId: value.current.id }) });
  return <><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy || preparing} />
    <RecordDetailLayout title="原成本归零" onBack={() => navigate("settlements-enterprise", { enterpriseId })}
      header={<CorePage actions={actions}>{null}</CorePage>}>
      {!readable && <Alert type="warning" title="当前无权读取原成本" description="恢复读取权后可按原号核对，原输入与操作号保持。" />}
      {readable && <QueryState loading={source.fetchStatus !== "paused" && (source.isPending || source.isFetching || source.isPlaceholderData)} error={source.error}
        onRetry={() => source.refetch({ throwOnError: true })}>{source.fetchStatus === "paused" ? <Alert type="info" title="原成本读取已暂停，请恢复连接后刷新" /> : null}</QueryState>}
      {readable && !writable && <Alert type="info" title="当前仅可读取原成本及已有结果" description="办理归零须具有成本及财务确认权限。" />}
      {operation.unknown && <Alert type="warning" title="本次归零结果待核" description={`保留原操作号 ${operation.operationId}，请核对原结果。`} />}
      {Boolean(operation.failure || preparationError || editor.error) && <Alert type="error" title="本次办理尚未确认成功"
        description={transportOperationFailure(operation.failure || preparationError || editor.error)} />}
      {receipt && <Alert type="success" title="原成本已归零" description="已保存零额替代版本，原账与分摊依据保留。退款及税票仍按各自原流程处理。" />}
      {waitingForCurrent && <Alert type="info" title="原收据已取得，当前版本尚待刷新" description="请刷新原成本查看归零后的当前版本。" />}
      {value && <RecordDetailStack><FormSection title="原成本与当前版本"><RecordFacts items={[
        { key: "amount", label: "原成本金额", value: `${value.original.amount} 元` }, { key: "current", label: "当前成本金额", value: `${value.current.amount} 元` },
        { key: "time", label: "原发生时间", value: at(value.original.occurredAt) },
        { key: "tax", label: "原税务状态", value: value.original.taxStatus === "verified" ? "已核准" : "待核" },
        { key: "evidence", label: "原依据", value: value.original.evidence }]} /></FormSection>
        {!value.reversible && !receipt && <Alert type="info" title="本版本不能再归零" description="成本已归零或已有后继，请从当前版本查看原处理结果。" />}
        <FormSection title="原分摊明细"><Table<CostAllocation["allocations"][number]> rowKey={row => `${row.business.kind}:${row.business.id}`} dataSource={value.original.allocations} pagination={false}
          columns={[{ title: "原业务", key: "business", render: (_, row) => <DataTableText primary={row.business.id} secondary={row.business.kind === "transport" ? "运输合同" : "服务委托"} /> },
            { title: "原分摊金额（元）", dataIndex: "amount" }]} /></FormSection>
        {preparedCurrent && !receipt && <Alert type="warning" title="待确认：将本成本及对应分摊归零" description="原版本保留，归零后的成本合计为0.00元。请填写核准依据后确认。" />}
      </RecordDetailStack>}
      <Form form={form} layout="vertical" {...editor.formProps} hidden={!readable}>
        <FormSection title="归零核准依据"><Form.Item name="evidence" label="归零原因及核准凭据" rules={[{ required: true, whitespace: true }, { max: 2000 }]}>
          <Input.TextArea disabled={locked} maxLength={2000} /></Form.Item></FormSection>
      </Form>
    </RecordDetailLayout></>;
}
export function costReversalPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: page, path: "/enterprises/:enterpriseId/settlements/costs/:costId/reversal", title: "原成本归零",
    parent: "settlements-enterprise", permissions: permit("settlements:read"), component: CostReversalPage }];
}
export function costReversalAction(enterpriseId: string, input: CostAllocation): Extract<CoreAdminPageAction<Values>, { kind: "navigate" }> | undefined {
  const value = CostAllocationSchema.parse(input);
  if (value.enterpriseId !== enterpriseId || value.amount === "0.00") return;
  return { id: "cost-reversal", kind: "navigate", label: "办理原成本归零", permissions: permit("settlements:read"),
    to: destination(page, { enterpriseId: value.enterpriseId, costId: value.id }) };
}

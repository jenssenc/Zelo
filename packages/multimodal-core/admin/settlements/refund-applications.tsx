/** 集中申请队列、原草稿提交及审阅；复用原操作寿命，资金执行仍在原退款页面。 */
import { useEffect, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { RefundApplicationReceiptView, RefundApplicationView, RefundDraftMaterial, refundApplicationPublicReceipt } from "../../src/settlements/refund-applications/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";
const states = { submitted: "待企业审核", returned: "已退回", withdrawn: "已撤回", handled: "已关联原办理" };
const lookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }), z.object({ status: z.literal("recorded"), receipt: z.unknown() })]);
function useApplicationOperation(enterpriseId: string, id?: string) {
  return useMultimodalOriginalOperation<RefundApplicationReceiptView>({ module: "refund-applications", receipt: refundApplicationPublicReceipt,
    lookup: input => { const value = lookup.parse(input); return value.status === "unavailable" ? value : { status: "recorded", receipt: refundApplicationPublicReceipt(value.receipt) }; },
    identity: receipt => ({ id: receipt.application.id, tenantId: receipt.tenantId, enterpriseId: receipt.application.enterpriseId }) }, id, enterpriseId);
}
export function RefundApplicationsWorkspace() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <RefundApplicationsList key={JSON.stringify([queryKey, params])} />;
}
function RefundApplicationsList() {
  const { params, navigate } = useSettlementNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [state, setState] = useState<string>(), [refundId, setRefundId] = useState("");
  const key = [...queryKey, "refund-applications", enterpriseId, offset, limit, state], query = useQuery({ queryKey: key, queryFn: async ({ signal }) =>
    z.object({ rows: z.array(RefundApplicationView), total: z.number().int().min(0) }).strict().parse(await request(settlementPath(enterpriseId, "refund-applications"), { params: { offset, limit, state }, signal })) });
  return <CorePage title="退款申请" actions={[{ id: "back", kind: "navigate", label: "返回账务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) }]}>
    <CoreList<RefundApplicationView> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(Math.min(50, size)); } }}
      controls={<Select allowClear value={state} placeholder="全部申请状态" aria-label="申请状态" options={Object.entries(states).map(([value, label]) => ({ value, label }))} onChange={value => { setState(value); setOffset(0); }} />}
      columns={[{ title: "原退款／申请", key: "title", render: (_, row) => <DataTableText primary={row.refundId} secondary={row.id} /> },
        { title: "申请金额（元）", dataIndex: "requestedAmount" }, { title: "状态", key: "state", render: (_, row) => states[row.state] },
        { title: "更新时间", dataIndex: "updatedAt", render: at }, { title: "查看", key: "open", render: (_, row) => <Button onClick={() => navigate("settlement-refund-application", { enterpriseId, recordId: row.id, mode: "review" })}>查看申请</Button> }]} />
    <FormSection title="提交已有退款草稿"><Input value={refundId} aria-label="原退款草稿编号" onChange={event => setRefundId(event.target.value)} />
      <Button disabled={!z.string().uuid().safeParse(refundId).success} onClick={() => navigate("settlement-refund-application", { enterpriseId, recordId: refundId, mode: "submit" })}>核对原草稿</Button></FormSection>
  </CorePage>;
}
export function RefundApplicationPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <RefundApplicationForm key={JSON.stringify([queryKey, params])} />;
}
function RefundApplicationForm() {
  const { params, navigate, can } = useSettlementNavigation(), { enterpriseId, recordId } = params, submitting = params.mode === "submit", { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<{ evidence: string; decision: "return" | "handled" | "withdraw" }>(), operation = useApplicationOperation(enterpriseId, submitting ? undefined : recordId);
  const query = useQuery({ queryKey: [...queryKey, "refund-application", enterpriseId, recordId, submitting], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    z.string().uuid().parse(enterpriseId); z.string().uuid().parse(recordId);
    if (!["submit", "review"].includes(params.mode)) throw new Error("退款申请办理方式不正确，请从原申请入口打开");
    const raw = await request(settlementPath(enterpriseId, `refund-applications/${submitting ? "drafts/" : ""}${recordId}`), { signal });
    if (submitting) {
      const value = RefundDraftMaterial.parse(raw);
      if (value.enterpriseId !== enterpriseId || value.refundId !== recordId) throw new Error("退款草稿与原企业或退款记录不一致");
      return { kind: "draft" as const, value };
    }
    const value = RefundApplicationView.parse(raw);
    if (value.enterpriseId !== enterpriseId || value.id !== recordId) throw new Error("退款申请与原企业或申请记录不一致");
    return { kind: "application" as const, value };
  } });
  const [baseline, setBaseline] = useState<typeof query.data>();
  useEffect(() => {
    if (!baseline && !query.error && !query.isFetching && query.data) setBaseline(query.data);
  }, [baseline, query.data, query.error, query.isFetching]);
  // 刷新只揭示原草稿或申请已变化，不能以新修订授权仍含旧说明的办理输入。
  const changed = Boolean(baseline && query.data && JSON.stringify(baseline) !== JSON.stringify(query.data));
  const current = !query.error && !query.isFetching ? baseline : undefined;
  const editable = current?.kind === "draft" || current?.kind === "application" && ["submitted", "returned"].includes(current.value.state);
  const locked = !current || !editable || changed || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || !can("settlements:prepare");
  const editor = useCoreForm({ form, permissions: permit("settlements:prepare"), disabled: locked, onSave: async values => {
    if (!current || changed) throw new Error("请先核原申请或草稿；来源已变化时返回列表重新核对后办理");
    if (current.kind === "draft") return operation.execute(settlementPath(enterpriseId, "refund-applications"), { enterpriseId, customerId: null, refundId: recordId,
      expectedRevision: current.value.expectedRevision, draftHash: current.value.draftHash, evidence: values.evidence });
    if (!["submitted", "returned"].includes(current.value.state) || current.value.state === "returned" && values.decision === "return") throw new Error("请核原结果；已退回申请只能撤回本人意图或关联原退款办理");
    return operation.execute(settlementPath(enterpriseId, `refund-applications/${recordId}/${values.decision === "withdraw" ? "withdraw" : "review"}`), {
      expectedRevision: current.value.revision, evidence: values.evidence, ...(values.decision === "withdraw" ? {} : { decision: values.decision }) });
  } });
  const actions: CoreAdminPageAction<{ evidence: string; decision: "return" | "handled" | "withdraw" }>[] = [];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt && (current?.kind === "draft" || current?.kind === "application" && ["submitted", "returned"].includes(current.value.state))) actions.push({ id: "submit", kind: "save", label: submitting ? "提交企业审核" : "登记审阅结果", form, onSave: editor.submit, disabled: locked, permissions: permit("settlements:prepare"), emphasis: "primary" });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="原退款申请" onBack={() => navigate("settlement-refund-applications", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      {changed && !operation.receipt && <Alert type="warning" title="原退款或申请已变化" description="当前输入已保留，请返回列表重新核对来源后办理；不会套用新修订提交旧输入。" />}
      {operation.receipt && <Alert type="success" title="申请处理已保存" description={`原操作号 ${operation.receipt.operationId}；资金状态请核原退款记录。`} />}
      {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`保留原操作号 ${operation.operationId}，请核对原提交。`} />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="尚未确认办理成功" description={transportOperationFailure(operation.failure || editor.error)} />}
      {current && <RecordFacts items={[{ key: "refund", label: "原退款", value: current.value.refundId }, { key: "amount", label: "申请金额", value: `${current.value.requestedAmount} 元` },
        { key: "revision", label: "已核原修订", value: current.kind === "draft" ? current.value.expectedRevision : current.value.revision },
        { key: "reason", label: "原因", value: current.value.reason }, { key: "state", label: "申请状态", value: current.kind === "draft" ? "草稿待提交" : states[current.value.state] },
        { key: "time", label: "来源更新", value: at(current.kind === "draft" ? current.value.sourceUpdatedAt : current.value.updatedAt) },
        ...(current.kind === "application" ? [{ key: "evidence", label: "申请说明", value: current.value.evidence },
          { key: "review", label: current.value.state === "returned" ? "退回说明" : "办理说明", value: current.value.reviewEvidence ?? "尚无办理说明" }] : [])]} />}
      {current && <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "refunds", recordId: current.value.refundId })}>查看原退款办理</Button>}
      <FormSection title="待审申请处理"><Alert type="info" title="申请与退款分别办理" description="申请不确认可退终值、不占执行额度。关联办理只记录原退款的真实状态；退款仍在原流程由财务核实。" />
        {!submitting && <Form.Item name="decision" label="处理方式" rules={[{ required: true }]}><Select disabled={locked} options={[
          ...(current?.kind === "application" && current.value.state === "returned" ? [] : [{ value: "return", label: "退回未办理申请" }]),
          { value: "handled", label: "关联原退款实际办理" }, { value: "withdraw", label: "撤回本人申请" }]} /></Form.Item>}
        <Form.Item name="evidence" label="依据与说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item></FormSection>
    </RecordDetailLayout></Form>;
}
export function refundApplicationPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "settlement-refund-applications", path: "/enterprises/:enterpriseId/settlements/refund-applications", title: "退款申请", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: RefundApplicationsWorkspace },
    { id: "settlement-refund-application", path: "/enterprises/:enterpriseId/settlements/refund-applications/:mode/:recordId", title: "退款申请办理", parent: "settlement-refund-applications", permissions: permit("settlements:read"), component: RefundApplicationPage }];
}
export function refundApplicationEnterpriseActions(enterpriseId: string): CoreAdminPageAction<unknown>[] {
  return [{ id: "refund-applications", kind: "navigate", label: "退款申请", permissions: permit("settlements:read"),
    to: destination("settlement-refund-applications", { enterpriseId }) }];
}

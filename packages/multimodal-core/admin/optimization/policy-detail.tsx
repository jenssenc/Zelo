/** 真实模拟、人工审核和停用共用原政策服务；模型没有此页启用入口或额外执行权。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { PolicyStatus } from "../../src/optimization/policy-contracts";
import { PolicyDefinitionFields, PolicySampleFields, policyActionLabels, policyStateLabels } from "./policy-fields";
import { PolicyFeedback, usePolicyOperation } from "./policy-shared";
import { at, destination, noteField, permit, useOptimizationNavigation } from "./shared";
type Values = Record<string, unknown>;
const labels = { simulate: "保存真实样本模拟", submit: "提交人工审核", enable: "人工批准启用", resume: "人工重新批准恢复", pause: "暂停新动作", revoke: "撤销政策",
  "reconcile-usage": "核对原动作结果", "acknowledge-usage": "确认接管未决事项" };
type Mode = keyof typeof labels;
export function CarrierPolicyDetail() { const { params } = useOptimizationNavigation(); return <Detail key={`${params.enterpriseId}:${params.policyId}`} />; }
function Detail() {
  const { params } = useOptimizationNavigation(), { enterpriseId, policyId } = params, { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "carrier-policy", enterpriseId, policyId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = PolicyStatus.parse(await request(`/enterprises/${enterpriseId}/carrier-policies/${policyId}`, { signal }));
    if (value.policy.enterpriseId !== enterpriseId || value.policy.id !== policyId) throw new Error("原政策范围不符"); return value;
  } });
  return <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data && <Body key={`${policyId}:${query.data.policy.revision}`} value={query.data} refresh={() => query.refetch({ throwOnError: true })} />}
  </QueryState>;
}
function Body({ value, refresh }: { value: PolicyStatus; refresh(): Promise<unknown> }) {
  const { params, navigate, can } = useOptimizationNavigation(), { enterpriseId, policyId } = params, policy = value.policy;
  const unresolved = value.usage?.filter(item => item.state === "pending" || item.state === "unknown") ?? [];
  const available: Mode[] = [...(["draft", "pending_review", "paused"].includes(value.effectiveState) ? ["simulate" as const] : []),
    ...(value.effectiveState === "draft" ? ["submit" as const] : []), ...(value.effectiveState === "pending_review" ? ["enable" as const] : []),
    ...(value.effectiveState === "paused" ? ["resume" as const] : []), ...(value.effectiveState === "enabled" ? ["pause" as const] : []), ...(value.effectiveState !== "revoked" ? ["revoke" as const] : []),
    ...(unresolved.length ? ["reconcile-usage" as const] : []), ...(unresolved.some(item => item.review && !item.review.acknowledgement) ? ["acknowledge-usage" as const] : [])];
  const [chosen, setMode] = useState<Mode>(), mode = chosen ?? available[0] ?? "revoke", [form] = Form.useForm<Values>(), operation = usePolicyOperation(enterpriseId, policyId);
  const permission = mode === "enable" || mode === "resume" ? "optimization:policy-approve" : mode === "pause" || mode === "revoke" ? "optimization:policy-pause" : "optimization:policy-manage";
  const disabled = !available.includes(mode) || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt)
    || (mode === "enable" || mode === "resume") && (value.automation === "not_connected" || !policy.lastSimulationId);
  const usageAction = mode === "reconcile-usage" || mode === "acknowledge-usage";
  const editor = useCoreForm({ form, permissions: permit(permission), disabled, onSave: values => {
    const usage = usageAction ? unresolved.find(item => item.operationId === values.originalOperationId) : undefined;
    if (usageAction && !usage) return Promise.reject(new Error("请先选择本政策的原未决动作"));
    return operation.execute(`/enterprises/${enterpriseId}/carrier-policies/${policyId}/${mode}`, {
      expectedRevision: policy.revision, evidence: values.evidence, ...(mode === "simulate" ? { samples: values.samples } : {}),
      ...(mode === "enable" || mode === "resume" ? { simulationId: policy.lastSimulationId } : {}),
      ...(usage ? { originalOperationId: usage.operationId, expectedUsageRevision: usage.revision } : {}) });
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业政策", slot: "navigation", to: destination("carrier-policy-list", { enterpriseId }) }];
  if (available.length) actions.push({ id: "policy-action", kind: "command", label: labels[mode], permissions: permit(permission), disabled,
    confirmation: mode === "enable" || mode === "resume" ? "确认以当前身份批准完整政策范围和限额？系统将重核真实样本、当前可授权范围、责任人及正式企业委托。"
      : mode === "pause" || mode === "revoke" ? "确认停止此政策的新动作？已有动作与未知占额仍须核原结果，不会自动回滚。"
      : usageAction ? "确认办理此原未决事项？只核原结果或确认接管责任，不重发业务动作；未知结果继续占额。" : `确认${labels[mode]}？这不会执行报价、接单或派单。`,
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原政策结果", disabled: operation.busy, execute: () => operation.reconcile() });
  return <Form form={form} layout="vertical" initialValues={{ definition: policy.definition, samples: [], evidence: "" }} onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={policy.definition.name} onBack={() => navigate("carrier-policy-list", { enterpriseId })} header={<CorePage title={policy.definition.name} actions={actions}>{null}</CorePage>}>
      <PolicyFeedback operation={operation} error={editor.error} /><RecordFacts items={[
        { key: "state", label: "当前状态", value: policyStateLabels[value.effectiveState] }, { key: "version", label: "政策版本／修订", value: `${policy.version} / ${policy.revision}` },
        { key: "approval", label: "原批准人", value: policy.approval?.userId ?? "未批准" }, { key: "at", label: "原批准时间", value: at(policy.approval?.at) }
      ]} />
      {value.automation === "not_connected" && <Alert type="warning" title="自动经营尚未接通" description="正式企业委托、样本权威或主办系统通路缺失，仍可准备草稿及核原结果。" />}
      {value.detailsAccess !== "available" && <Alert type="warning" title="原样本及额度明细暂不可见" description={value.detailsAccess === "restricted" ? "当前对象或字段权限已变化；不以旧政策保存值绕过复权。" : "原业务读取权威尚未接入，不能将未知明细解释为空。"} />}
      <ListSection title="原真实模拟与拒绝依据">{value.simulation ? <Table rowKey={row => `${row.locator.action}:${row.locator.eventId}:${row.locator.object.id}`} pagination={false} dataSource={value.simulation.samples} columns={[
        { title: "动作", key: "action", render: (_, row) => policyActionLabels[row.locator.action] }, { title: "原对象", key: "object", render: (_, row) => `${row.locator.object.id} / ${row.locator.object.revision}` },
        { title: "结果", key: "result", render: (_, row) => row.eligible ? "命中，执行时仍须复验" : row.issues.map(item => item.message).join("；") },
        { title: "可用业务额度", key: "quota", render: (_, row) => row.remaining ? `${row.remaining.business.amount}元 / ${row.remaining.business.quantity}货量 / ${row.remaining.business.count}个来源` : "未核实" }
      ]} /> : <Alert type="info" title="尚无真实样本模拟" />}</ListSection>
      <ListSection title="原累计与在途占额">{value.usage && <Table rowKey="id" pagination={false} dataSource={value.usage} columns={[
        { title: "动作", key: "action", render: (_, row) => policyActionLabels[row.action] }, { title: "原业务来源", dataIndex: "businessKey" },
        { title: "状态", key: "state", render: (_, row) => ({ pending: "已占额待原结果", unknown: "未知，保留占额", recorded: "原动作已记录", not_submitted: "原来源证实未提交" })[row.state] },
        { title: "金额／货量", key: "amount", render: (_, row) => `${row.amount}元 / ${row.quantity} ${row.quantityUnit}` }, { title: "原操作", dataIndex: "operationId" },
        { title: "接管责任", key: "review", render: (_, row) => row.review ? `${row.review.assignedUserId} · ${row.review.resolvedAt ? "原结果已核定" : row.review.acknowledgement ? "已确认接管" : "待指定人接管"}` : "无接管记录" },
        { title: "原核对依据", dataIndex: "evidence" }
      ]} />}</ListSection>
      {!operation.receipt && available.length > 0 && <ListSection title="本次政策办理"><Select aria-label="政策办理动作" value={mode} options={available.map(key => ({ value: key, label: labels[key] }))}
        disabled={operation.busy || operation.unknown || editor.busy} onChange={setMode} />{mode === "simulate" && <PolicySampleFields disabled={disabled || editor.busy} />}
        {usageAction && <Form.Item name="originalOperationId" label="原未决动作" rules={[{ required: true, message: "请选择原未决动作" }]}>
          <Select disabled={disabled || editor.busy} options={unresolved.filter(item => mode !== "acknowledge-usage" || item.review && !item.review.acknowledgement)
            .map(item => ({ value: item.operationId, label: `${policyActionLabels[item.action]} · ${item.operationId} · 修订${item.revision}` }))} />
        </Form.Item>}
        {usageAction && <Alert type="info" title="未知结果继续占额" description="确认接管只登记责任。只有原主办动作的可核结果才能结清未决事项，不提供重发或手工释放额度。" />}
        {noteField(["evidence"], "本次核定依据", disabled || editor.busy)}</ListSection>}
      {can("optimization:policy-manage") && ["draft", "paused", "expired"].includes(value.effectiveState) && <Button disabled={operation.busy || operation.unknown || editor.dirty}
        onClick={() => navigate("carrier-policy-edit", { enterpriseId, policyId })}>准备政策新版本</Button>}
      {operation.receipt && <Button onClick={async () => { operation.prepareNext(); await refresh(); }}>读取当前政策</Button>}
      <ListSection title="本版本完整范围"><PolicyDefinitionFields form={form} enterpriseId={enterpriseId} disabled /></ListSection>
    </RecordDetailLayout>
  </Form>;
}

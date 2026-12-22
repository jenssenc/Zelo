/** 原政策拒绝与接管共用模块页；普通确认只登记责任，不重发或越权批准业务。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CoreList, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { PolicyIntervention, PolicyInterventionLookup, PolicyInterventionPage, PolicyInterventionReceipt } from "../../src/optimization/policy-intervention-contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, noteField, permit, useOptimizationNavigation } from "./shared";
import { policyActionLabels } from "./policy-fields";
const reasonLabels = { scope_changed: "原范围不符", quota_exceeded: "原额度不足", source_unavailable: "原来源或结果待核", safety_changed: "安全或资质变化", authority_revoked: "原授权或责任失效", policy_conflict: "多政策冲突" };
export function CarrierPolicyInterventions() { const { params } = useOptimizationNavigation(); return <Items key={params.enterpriseId} />; }
function Items() {
  const { params, navigate } = useOptimizationNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), key = [...queryKey, "policy-interventions", enterpriseId, offset, limit];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => PolicyInterventionPage.parse(await request(`/enterprises/${enterpriseId}/policy-interventions`, { signal, params: { offset, limit } })) });
  return <CorePage title="政策人工接管" actions={[{ id: "back", kind: "navigate", label: "企业政策", slot: "navigation", to: destination("carrier-policy-list", { enterpriseId }) }]}>
    <CoreList<PolicyIntervention> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "原动作", key: "action", render: (_, row) => policyActionLabels[row.locator.action] }, { title: "原对象", key: "object", render: (_, row) => row.locator.object.id },
      { title: "接管状态", key: "state", render: (_, row) => row.state === "open" ? "待指定人接管" : "已确认接管，原业务仍未提交" },
      { title: "原拒因", key: "reason", render: (_, row) => [...new Set(row.candidates.flatMap(item => item.reasons))].map(key => reasonLabels[key]).join("；") },
      { title: "登记时间", key: "at", render: (_, row) => at(row.createdAt) },
      { title: "办理", key: "action-link", render: (_, row) => <Button onClick={() => navigate("carrier-policy-intervention", { enterpriseId, interventionId: row.id })}>差异与接管</Button> }
    ]} />
  </CorePage>;
}
export function CarrierPolicyInterventionDetail() { const { params } = useOptimizationNavigation(); return <Detail key={`${params.enterpriseId}:${params.interventionId}`} />; }
function Detail() {
  const { params } = useOptimizationNavigation(), { enterpriseId, interventionId } = params, { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "policy-intervention", enterpriseId, interventionId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = PolicyIntervention.parse(await request(`/enterprises/${enterpriseId}/policy-interventions/${interventionId}`, { signal }));
    if (value.enterpriseId !== enterpriseId || value.id !== interventionId) throw new Error("原接管事项范围不符"); return value;
  } });
  return <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data && <Body key={`${query.data.id}:${query.data.revision}`} value={query.data} refresh={() => query.refetch({ throwOnError: true })} />}
  </QueryState>;
}
function Body({ value, refresh }: { value: PolicyIntervention; refresh(): Promise<unknown> }) {
  const { navigate } = useOptimizationNavigation(), session = useCoreSession(), enterpriseId = value.enterpriseId, [form] = Form.useForm<{ evidence: string }>();
  const operation = useMultimodalOriginalOperation({ module: "policy-interventions", receipt: PolicyInterventionReceipt.parse, lookup: PolicyInterventionLookup.parse,
    identity: receipt => ({ id: receipt.interventionId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }) }, value.id, enterpriseId);
  const designated = value.candidates.some(item => item.assignedUserId === session.data?.subjectId), disabled = value.state !== "open" || !designated || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("optimization:policy-manage"), disabled,
    onSave: fields => operation.execute(`/enterprises/${enterpriseId}/policy-interventions/${value.id}/acknowledge`, { expectedRevision: value.revision, evidence: fields.evidence }) });
  const actions: CoreAdminPageAction<{ evidence: string }>[] = [{ id: "back", kind: "navigate", label: "接管列表", slot: "navigation", to: destination("carrier-policy-interventions", { enterpriseId }) }];
  if (value.state === "open" && designated) actions.push({ id: "acknowledge", kind: "command", label: "确认接管", permissions: permit("optimization:policy-manage"), disabled,
    confirmation: "确认接管原拒绝事项？此操作只登记责任，不批准政策、重发或提交原业务。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原接管收据", disabled: operation.busy, execute: () => operation.reconcile() });
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="原政策接管事项" onBack={() => navigate("carrier-policy-interventions", { enterpriseId })} header={<CorePage title="原政策接管事项" actions={actions}>{null}</CorePage>}>
      {operation.receipt && <Alert type="success" title="接管责任已记录" description={`原操作 ${operation.receipt.operationId}`} />}
      {operation.unknown && <Alert type="warning" title="接管确认结果待核" description={`保留原号 ${operation.operationId}，先核原收据。`} />}
      {!operation.unknown && Boolean(editor.error || operation.failure) && <Alert type="error" title="接管尚未完成" description={transportOperationFailure(editor.error || operation.failure)} />}
      <RecordFacts items={[
        { key: "action", label: "原动作", value: policyActionLabels[value.locator.action] }, { key: "object", label: "原对象／修订", value: `${value.locator.object.id} / ${value.locator.object.revision}` },
        { key: "operation", label: "原未提交操作", value: value.operationId }, { key: "state", label: "接管状态", value: value.acknowledgement ? `${value.acknowledgement.userId} 已确认接管` : "待原指定责任人" }
      ]} />
      <Alert type="info" title="原业务尚未提交" description="先核原对象及当前权限，再通过原正式流程处理修订。不得修改旧事实或换执行键重发；接管确认不改变原合同、货物和额度。" />
      {value.candidates.map(candidate => <ListSection key={candidate.policyId} title={`${candidate.definition.name} · 原修订${candidate.revision}`}>
        <RecordFacts items={[
          { key: "reason", label: "原拒因", value: candidate.evaluation.issues.map(item => item.message).join("；") },
          { key: "assigned", label: "指定责任人", value: `${candidate.assignedUserId} · ${candidate.assignment === "escalation" ? "升级接管" : "原责任岗位"}` },
          { key: "active", label: "登记时责任状态", value: candidate.assignmentActive ? "当时有效；办理时再次复权" : "当时已失效，须有权人处理责任配置" },
          { key: "paused", label: "本次政策暂停", value: candidate.stoppedRevision ? `已记录暂停修订${candidate.stoppedRevision}` : "未触发批准的自动暂停条件" }
        ]} />
        <Table rowKey={(row, index) => `${row.field}:${index}`} pagination={false} dataSource={candidate.differences} columns={[
          { title: "不符条件", key: "field", render: (_, row) => candidate.evaluation.issues.find(item => item.code === row.field)?.message ?? "原业务前置" },
          { title: "原批准范围", dataIndex: "expected" }, { title: "原实际依据", dataIndex: "actual" }
        ]} />
        <Button disabled={editor.dirty || operation.unknown || operation.busy} onClick={() => navigate("carrier-policy-detail", { enterpriseId, policyId: candidate.policyId })}>查看原政策</Button>
      </ListSection>)}
      {value.state === "open" && designated && !operation.receipt && <ListSection title="确认本次接管责任">{noteField(["evidence"], "接管依据", disabled || editor.busy)}</ListSection>}
      {value.acknowledgement && <RecordFacts items={[{ key: "evidence", label: "原接管依据", value: value.acknowledgement.evidence }, { key: "at", label: "原接管时间", value: at(value.acknowledgement.at) }]} />}
      {operation.receipt && <Button onClick={refresh}>读取当前接管事项</Button>}
    </RecordDetailLayout>
  </Form>;
}

/** 政策普通草稿编辑；启用与扩大授权须到详情核样本，由原有权人另办。 */
import { useQuery } from "@tanstack/react-query";
import { Button, CorePage, Form, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { PolicyDefinition, PolicyStatus, type CarrierPolicy } from "../../src/optimization/policy-contracts";
import { PolicyDefinitionFields, policyDraftDefaults } from "./policy-fields";
import { PolicyFeedback, usePolicyOperation } from "./policy-shared";
import { destination, noteField, permit, useOptimizationNavigation } from "./shared";
type Values = Record<string, unknown>;
function definitionInput(input: unknown) {
  const value = input as PolicyDefinition;
  if (!value?.pricing?.rules || !value.pricing.margin || !value.resources || !value.notification || !value.hosting) return PolicyDefinition.parse(input);
  return PolicyDefinition.parse({ ...value,
    pricing: { ...value.pricing, rules: value.pricing.rules.status === "required" ? { status: "required", rules: value.pricing.rules.rules }
      : { status: "not_applicable", evidence: value.pricing.rules.evidence }, margin: value.pricing.margin.status === "required"
        ? { status: "required", minimumGrossMarginBps: value.pricing.margin.minimumGrossMarginBps } : { status: "not_applicable", evidence: value.pricing.margin.evidence } },
    resources: value.resources.status === "required" ? { status: "required", resources: value.resources.resources, personnel: value.resources.personnel, schedules: value.resources.schedules }
      : { status: "not_applicable", evidence: value.resources.evidence }, hosting: value.hosting.system === "core" ? { system: "core" } : value.hosting,
    notification: value.notification.status === "required" ? { status: "required", templateId: value.notification.templateId, version: value.notification.version,
      audience: value.notification.audience, channel: value.notification.channel } : { status: "not_applicable", evidence: value.notification.evidence }
  });
}
export function CarrierPolicyEditor() {
  const { params } = useOptimizationNavigation(), { enterpriseId, policyId } = params, { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "policy-editor", enterpriseId, policyId], enabled: Boolean(policyId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = PolicyStatus.parse(await request(`/enterprises/${enterpriseId}/carrier-policies/${policyId}`, { signal }));
    if (value.policy.enterpriseId !== enterpriseId || value.policy.id !== policyId) throw new Error("原政策范围不符"); return value;
  } });
  return policyId ? <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data && <Editor key={`${enterpriseId}:${policyId}:${query.data.policy.revision}`} policy={query.data.policy} editable={["draft", "paused", "expired"].includes(query.data.effectiveState)} />}
  </QueryState> : <Editor key={enterpriseId} />;
}
function Editor({ policy, editable = true }: { policy?: CarrierPolicy; editable?: boolean }) {
  const { params, navigate } = useOptimizationNavigation(), { enterpriseId } = params, [form] = Form.useForm<Values>(), operation = usePolicyOperation(enterpriseId, policy?.id);
  const disabled = !editable || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("optimization:policy-manage"), disabled, onSave: values => operation.execute(`/enterprises/${enterpriseId}/carrier-policies`, {
    ...(policy ? { id: policy.id } : {}), expectedRevision: policy?.revision ?? 0, definition: definitionInput(values.definition), evidence: values.evidence }) });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业政策", slot: "navigation", to: destination("carrier-policy-list", { enterpriseId }) },
    { id: "save", kind: "save", label: "保存草稿", permissions: permit("optimization:policy-manage"), disabled, form, onSave: editor.submit }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原结果", disabled: operation.busy, execute: () => operation.reconcile() });
  return <Form form={form} layout="vertical" initialValues={policy ? { definition: policy.definition, evidence: "" } : policyDraftDefaults} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} /><CorePage title={policy ? "准备政策新版本" : "新建有限政策"} actions={actions}>
      <PolicyFeedback operation={operation} error={editor.error} /><PolicyDefinitionFields form={form} enterpriseId={enterpriseId} disabled={disabled || editor.busy} />
      {noteField(["evidence"], "本次政策依据", disabled || editor.busy)}
      {operation.receipt && <Button onClick={() => navigate("carrier-policy-detail", { enterpriseId, policyId: operation.receipt!.policyId })}>查看原政策</Button>}
    </CorePage>
  </Form>;
}

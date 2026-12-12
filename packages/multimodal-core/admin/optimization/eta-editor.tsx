/** 选原确认计划和已发布线路段后观察；修改来源撤下旧结果，未知操作只能回读。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { PlanEtaPreparation, PlanEtaPreview, PreviewPlanEta, type EtaPlanSource } from "../../src/optimization/eta-contracts";
import { modeLabels } from "../transport-resources/shared";
import { EtaFacts, EtaFeedback, useEtaOperation } from "./eta-shared";
import { destination, permit, useTransportNavigation as useOptimizationNavigation } from "../transport-resources/shared";
import { noteField, numericField } from "../transport-resources/fields";
type Values = Record<string, unknown>;
const choiceKey = (value: EtaPlanSource["segments"][number]["timingChoices"][number]) => `${value.route.id}:${value.route.version}:${value.legIndex}`;
export function PlanEtaEditor() { const { params } = useOptimizationNavigation(); return <Opening key={`${params.enterpriseId}:${params.orderId}`} />; }
function Opening() {
  const { params } = useOptimizationNavigation(), { enterpriseId, orderId } = params, { request, queryKey } = useCoreRequest(), [planId, setPlanId] = useState<string>();
  const query = useQuery({ queryKey: [...queryKey, "plan-eta-source", enterpriseId, orderId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = PlanEtaPreparation.parse(await request(`/enterprises/${enterpriseId}/plan-etas/prepare`, { method: "post", data: { orderId }, signal }));
    if (value.enterpriseId !== enterpriseId || value.orderId !== orderId) throw new Error("原计划来源与当前合同不符"); return value;
  } });
  const source = query.error ? undefined : query.data, plan = source?.plans.find(value => value.planId === planId);
  return <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{source && (plan
    ? <Editor key={`${plan.planId}:${plan.revision}:${source.orderRevision}`} source={source} plan={plan} />
    : <CorePage title="选择生效运输计划" actions={[{ id: "back", kind: "navigate", label: "企业到达观察", slot: "navigation", to: destination("plan-eta-list", { enterpriseId }) }]}>
      {source.issues.length > 0 && <Alert type="warning" title="来源说明" description={source.issues.join("；")} />}
      {source.plans.length ? <Select aria-label="生效运输计划" value={planId} onChange={setPlanId} options={source.plans.map(value => ({ value: value.planId,
        label: `${source.orderNumber} · 计划版本 ${value.version} · ${value.visibility === "coordination" ? "项目全程" : "本合同范围"}` }))} /> : <Alert type="info" title="当前合同没有可读的已确认计划" />}
    </CorePage>)}</QueryState>;
}
function Editor({ source, plan }: { source: PlanEtaPreparation; plan: EtaPlanSource }) {
  const { navigate, can } = useOptimizationNavigation(), { request } = useCoreRequest(), enterpriseId = source.enterpriseId;
  const [form] = Form.useForm<Values>(), operation = useEtaOperation(enterpriseId, source.orderId, plan.planId), [preview, setPreview] = useState<PlanEtaPreview>(), [mode, setMode] = useState<"observe" | "save">("observe");
  const disabled = !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, disabled, permissions: permit(mode === "observe" ? "optimization:read" : "optimization:manage"), onSave: async values => {
    const timing = values.timing as { choice?: string; bufferMinutes?: number; evidence?: string }[];
    const input = PreviewPlanEta.parse({ orderId: source.orderId, expectedOrderRevision: source.orderRevision, planId: plan.planId, expectedPlanRevision: plan.revision,
      timing: plan.segments.map((segment, index) => {
        const value = timing?.[index], choice = segment.timingChoices.find(choice => choiceKey(choice) === value?.choice);
        if (!choice) throw new Error(`请选择${segment.title}的原线路作业依据`);
        return { segmentId: segment.id, route: choice.route, legIndex: choice.legIndex, bufferMinutes: value?.bufferMinutes, evidence: value?.evidence };
      }) });
    if (mode === "observe") {
      const value = PlanEtaPreview.parse(await request(`/enterprises/${enterpriseId}/plan-etas/preview`, { method: "post", data: input }));
      if (value.enterpriseId !== enterpriseId || JSON.stringify(value.request) !== JSON.stringify(input)) throw new Error("到达观察返回范围不符");
      setPreview(value); return value;
    }
    if (!preview || JSON.stringify(preview.request) !== JSON.stringify(input)) throw new Error("请先观察当前原计划");
    return operation.execute(`/enterprises/${enterpriseId}/plan-etas`, { request: input, observedBasisHash: preview.basisHash, evidence: values.evidence });
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业到达观察", slot: "navigation", to: destination("plan-eta-list", { enterpriseId }) }];
  if (mode === "observe") actions.push({ id: "observe", kind: "save", label: "观察预计到达", form, onSave: editor.submit, disabled, permissions: permit("optimization:read"), emphasis: "primary" });
  else actions.push({ id: "save", kind: "command", label: "保存本次观察", disabled: disabled || !preview, permissions: permit("optimization:manage"),
    confirmation: "确认重新核对当前来源并保存预计到达观察？", execute: async () => { const value = await editor.submit(await form.validateFields()); editor.markClean(); return value; } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原结果", disabled: operation.busy, execute: () => operation.reconcile() });
  return <Form form={form} layout="vertical" initialValues={{ timing: plan.segments.map(() => ({ bufferMinutes: 0 })) }} {...editor.formProps}
    onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); if (Object.keys(changed).some(key => key !== "evidence")) { setPreview(undefined); setMode("observe"); } }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="观察预计到达" summary={`${source.orderNumber} · 计划版本 ${plan.version}`} actions={actions}>
      <EtaFeedback operation={operation} error={editor.error} />
      {source.issues.length > 0 && <Alert type="warning" title="来源说明" description={source.issues.join("；")} />}
      {plan.segments.map((segment, index) => <ListSection key={segment.id} title={`${segment.title} · ${modeLabels[segment.mode]} · ${segment.fromTitle} → ${segment.toTitle}`}>
        <Form.Item name={["timing", index, "choice"]} label="原线路段及作业依据" rules={[{ required: true }]}><Select disabled={disabled || editor.busy} options={segment.timingChoices.map(choice => ({ value: choiceKey(choice),
          label: `${choice.title} · 版本 ${choice.route.version} · 第 ${choice.legIndex + 1} 段 · 作业 ${choice.handlingMinutes ?? "待核"} 分钟 · 运行 ${choice.travelMinutes ?? "待核"} 分钟` }))} /></Form.Item>
        {!segment.timingChoices.length && <Alert type="warning" title="没有匹配原节点版本的已发布线路段" description="须先在运输资源中登记并发布准确作业依据。" />}
        {numericField(["timing", index, "bufferMinutes"], "本次衔接缓冲（分钟）", disabled || editor.busy)}
        {noteField(["timing", index, "evidence"], "作业与缓冲选用说明", disabled || editor.busy)}
      </ListSection>)}
      {noteField(["evidence"], "保存说明", disabled || editor.busy, mode === "save")}
      {preview && <><EtaFacts preview={preview} />{mode === "observe" && can("optimization:manage") && <Button disabled={disabled || editor.busy} onClick={() => setMode("save")}>准备保存</Button>}</>}
      {operation.receipt && <Button onClick={() => navigate("plan-eta-detail", { enterpriseId, etaId: operation.receipt!.etaId })}>查看已保存观察</Button>}
    </CorePage>
  </Form>;
}

/** 项目整模块编辑沿原表单；固定段与合同仅引用，批次和前序数量可编辑，确认仍由各合同企业独立完成。 */
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import type { PlanFlow, PlanSegment } from "../../src/transport-plans/contracts";
import { compare, decimal, exact } from "../../src/billing/decimal";
import { ProjectPlanPreparation, ProjectPlanSchema, ProjectPlansOverview, ProjectPlansReceiptLookup, ProjectPlansReceiptSchema, SaveProjectPlan } from "../../src/transport-plans/project-contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { CargoLinesEditor, dateField, destination, noteField, permit, textField, usePlansNavigation } from "./shared";
type Values = Record<string, unknown>;
export function ProjectPlanEditorPage() {
  const { params } = usePlansNavigation(); return <ProjectPlanEditor key={`${params.enterpriseId}:${params.projectId}:${params.recordId}:${params.mode}`} />;
}
function ProjectPlanEditor() {
  const { params, can } = usePlansNavigation(), { enterpriseId, projectId, recordId, mode } = params, { request, queryKey } = useCoreRequest();
  const editing = mode === "edit", [form] = Form.useForm<Values>(), initialized = useRef(false), prefix = `/enterprises/${enterpriseId}`;
  const operation = useMultimodalOriginalOperation({ module: "project-plans", receipt: ProjectPlansReceiptSchema.parse, lookup: ProjectPlansReceiptLookup.parse,
    identity: receipt => ({ id: receipt.projectId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }) }, projectId, enterpriseId);
  const source = useQuery({ queryKey: [...queryKey, "project-plan-editor", enterpriseId, projectId, recordId, mode], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const overview = ProjectPlansOverview.parse(await request(`${prefix}/transport-projects/${projectId}/plans`, { signal }));
    if (overview.projectId !== projectId || overview.visibility !== "coordination") throw new Error("当前没有共同计划维护范围");
    if (recordId === "new") {
      const preparation = ProjectPlanPreparation.parse(await request(`${prefix}/transport-projects/${projectId}/plan-preparation`, { signal }));
      if (preparation.expectedProjectRevision !== overview.projectRevision || preparation.basePlanId !== null) throw new Error("原项目及首版计划来源已变化，请重读");
      return { overview, original: null, preparation };
    }
    const original = ProjectPlanSchema.parse(await request(`${prefix}/project-plans/${recordId}`, { signal }));
    if (original.projectId !== projectId || (editing ? original.state !== "draft" : original.state !== "confirmed")) throw new Error("原共同计划已变化");
    const preparation = editing ? null : ProjectPlanPreparation.parse(await request(`${prefix}/transport-projects/${projectId}/plan-preparation`, { signal }));
    if (preparation && (preparation.expectedProjectRevision !== overview.projectRevision || preparation.basePlanId !== original.id)) throw new Error("原项目及后继计划来源已变化，请重读");
    return { overview, original, preparation };
  } });
  const data = source.data, unavailable = !data || Boolean(source.error) || source.isFetching;
  const editor = useCoreForm({ form, permissions: permit("plans:manage"), disabled: unavailable || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt), onSave: async () => {
    if (!data || unavailable) throw new Error("原计划来源待核");
    const values = form.getFieldsValue(true), flows = values.flows as PlanFlow[], flowContracts = values.flowContracts as Record<string, string> ?? {};
    const bindings = data.overview.contracts.filter(contract => contract.cargo.some(line => compare(decimal(line.quantity), exact(0n)) > 0)).flatMap(contract => {
      const flowIds = flows.filter(flow => flowContracts[flow.id] === contract.orderId).map(flow => flow.id);
      return flowIds.length ? [{ orderId: contract.orderId, orderRevision: contract.orderRevision, quoteId: contract.quoteId, quoteVersion: contract.quoteVersion,
        scopeId: contract.scopeId, scopeRevision: contract.scopeRevision, flowIds }] : [];
    });
    if (flows.some(flow => !bindings.some(binding => binding.flowIds.includes(flow.id)))) throw new Error("每个计划批次必须选择实际承接合同");
    return operation.execute(`${prefix}/project-plans`, SaveProjectPlan.parse({ operationId: crypto.randomUUID(), projectId, expectedProjectRevision: data.overview.projectRevision,
      ...(editing ? { id: data.original!.id } : {}), expectedRevision: editing ? data.original!.revision : 0,
      basePlanId: editing ? data.original!.basePlanId : data.original?.id ?? null, segments: values.segments, flows, bindings, evidence: values.evidence }));
  } });
  const disabled = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready || !can("plans:manage");
  useEffect(() => {
    if (initialized.current || !data || unavailable) return;
    const original = editing ? data.original! : data.preparation!;
    form.setFieldsValue({ segments: original.segments, flows: original.flows, flowContracts: Object.fromEntries(original.bindings.flatMap(binding => binding.flowIds.map(id => [id, binding.orderId]))),
      evidence: "evidence" in original ? original.evidence : "" }); initialized.current = true; editor.markClean();
  }, [unavailable, data, form]);
  const segments = (Form.useWatch("segments", { form, preserve: true }) ?? []) as PlanSegment[], flows = (Form.useWatch("flows", { form, preserve: true }) ?? []) as PlanFlow[], assignments = (Form.useWatch("flowContracts", { form, preserve: true }) ?? {}) as Record<string, string>;
  const activeContracts = data?.overview.contracts.filter(contract => contract.cargo.some(line => compare(decimal(line.quantity), exact(0n)) > 0)) ?? [],
    cargo = [...new Map(activeContracts.flatMap(contract => contract.cargo).map(line => [line.lineId, line])).values()];
  // 段号、节点和版本由原计划提供，表单只登记时间和作业条件。
  const byId = new Map(segments.map(segment => [segment.id, segment]));
  function upstream(index: number, selected?: number) {
    const flow = flows[index], current = byId.get(flow?.segmentId);
    if (!current?.from) return [];
    const used = new Set(flow.sources?.filter((_, i) => i !== selected).map(source => source.flowId));
    return flows.flatMap((other, i) => {
      const previous = byId.get(other.segmentId);
      if (!other.id || other.id === flow.id || used.has(other.id) || !previous?.to
        || previous.to.id !== current.from.id || previous.to.version !== current.from.version) return [];
      return [{ value: other.id, label: (other.title || "计划批次 " + (i + 1)) + " · " + previous.title }];
    });
  }
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回项目计划", slot: "navigation", to: destination("transport-project-plans", { enterpriseId, projectId }) }];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原保存", execute: async () => { const value = await operation.reconcile(); if (value) editor.markClean(); return value; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看计划并逐方确认", to: destination("transport-project-plans", { enterpriseId, projectId }) });
  else actions.push({ id: "save", kind: "save", intent: "save", label: "保存共同计划草稿", emphasis: "primary", form, onSave: editor.submit, permissions: permit("plans:manage"), disabled });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={editing ? "编辑共同计划" : recordId === "new" ? "准备共同计划" : "准备后继计划"} actions={actions}>
      <QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>{null}</QueryState>
      {operation.receipt && <Alert type="success" title="共同计划草稿已保存" />}{operation.unknown && <Alert type="warning" title="原结果待核，不能重发" />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="保存未完成" description={transportOperationFailure(operation.failure || editor.error)} />}
      <FormSection title="原项目运输段" description="修改批次或承接合同后，各方需重新确认。"><Form.List name="segments">{fields => <>{fields.map(field => <FormSection key={field.key} title={segments[field.name]?.title ?? "原项目段"}>
        {dateField([field.name, "departureFrom"], "最早出发", disabled)}{dateField([field.name, "departureUntil"], "最晚出发", disabled)}{dateField([field.name, "arrivalUntil"], "到达截止", disabled)}
        {noteField([field.name, "handlingEvidence"], "原交接条件与作业安排", disabled)}
      </FormSection>)}</>}</Form.List></FormSection>
      <FormSection title="本次批次与前序来源"><Form.List name="flows">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`计划批次 ${field.name + 1}`}>
        <Form.Item hidden name={[field.name, "id"]}><Input /></Form.Item>{textField([field.name, "title"], "批次名称", 160, disabled)}
        <Form.Item name={[field.name, "segmentId"]} label="原运输段" rules={[{ required: true }]}><Select disabled={disabled || Boolean(flows[field.name]?.sources?.length)
            || flows.some(flow => flow.sources?.some(source => source.flowId === flows[field.name]?.id))}
            options={segments.map(segment => ({ value: segment.id, label: segment.title }))} /></Form.Item>
        <Select aria-label={`批次 ${field.name + 1} 承接合同`} disabled={disabled} value={assignments[flows[field.name]?.id]} options={activeContracts.map(contract => ({ value: contract.orderId, label: `${contract.number} · ${contract.scopeTitle}` }))}
          onChange={value => { form.setFieldValue(["flowContracts", flows[field.name].id], value); editor.formProps.onValuesChange?.({}, form.getFieldsValue(true)); }} />
        <Form.Item name={[field.name, "cargo"]} label="本批货物数量" rules={[{ required: true }]}><CargoLinesEditor source={cargo} disabled={disabled} /></Form.Item>
        <Form.List name={[field.name, "sources"]}>{(sources, controls) => <>{sources.map(source => <FormSection key={source.key} title={`前序来源 ${source.name + 1}`}>
          <Form.Item name={[source.name, "flowId"]} label="前序批次" rules={[{ required: true }]}><Select disabled={disabled} options={upstream(field.name, source.name)} /></Form.Item>
          <Form.Item name={[source.name, "cargo"]} label="从该批次转入量" rules={[{ required: true }]}><CargoLinesEditor source={cargo} disabled={disabled} /></Form.Item>
          <Button disabled={disabled} onClick={() => controls.remove(source.name)}>移除本来源</Button>
        </FormSection>)}<Button disabled={disabled || sources.length >= 100 || !upstream(field.name).length} onClick={() => controls.add({ flowId: undefined, cargo: [] })}>增加前序来源</Button></>}</Form.List>
        <Button disabled={disabled || fields.length < 2 || flows.some(flow => flow.sources?.some(source => source.flowId === flows[field.name]?.id))} onClick={() => remove(field.name)}>移除此计划批次</Button>
      </FormSection>)}<Button disabled={disabled || fields.length >= 500} onClick={() => add({ id: crypto.randomUUID(), title: "", segmentId: undefined, cargo: [], sources: [] })}>增加计划批次</Button></>}</Form.List></FormSection>
      {noteField(["evidence"], "本次计划依据", disabled)}
    </CorePage></Form>;
}

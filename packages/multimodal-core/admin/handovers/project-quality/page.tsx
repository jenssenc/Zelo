/** 原项目保管位置选择、检验与复检草稿；保存和正式登记分开，未知沿原Quality操作恢复。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CoreList, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { Id } from "../../../src/enterprise-contracts";
import { HandoverRecordSchema, SaveQuality } from "../../../src/handovers/contracts";
import { ProjectQualitySourcesPage, type ProjectQualitySourceRow } from "../../../src/handovers/project-quality/contracts";
import { MULTIMODAL_PROJECT_QUALITY_HTTP } from "../../../src/handovers/project-quality/http-contracts";
import { MULTIMODAL_HANDOVERS_HTTP } from "../../../src/handovers/http";
import { dateField, noteField, ObservationFields, QualityStandardSelect, quantityField, SourceRevisionChoice, textField } from "../fields";
import { at, destination, HandoverFeedback, modeLabels, permit, recordPath, unitLabels, useHandoverNavigation, useHandoverOperation } from "../shared";

type Values = Record<string, unknown>;
export function ProjectQualityPage() {
  const { params } = useHandoverNavigation(), { queryKey } = useCoreRequest();
  return <Page key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} orderId={Id.parse(params.orderId)}
    qualityId={params.qualityId ? Id.parse(params.qualityId) : undefined} />;
}
function Page({ enterpriseId, orderId, qualityId }: { enterpriseId: string; orderId: string; qualityId?: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = useHandoverNavigation(), [form] = Form.useForm<Values>(), initialized = useRef(false),
    [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), operation = useHandoverOperation(enterpriseId, "quality"),
    positionId = Form.useWatch("positionId", form) as string | undefined;
  const sources = useQuery({ queryKey: [...queryKey, "project-quality-sources", enterpriseId, orderId, offset, limit], retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const path = MULTIMODAL_PROJECT_QUALITY_HTTP.projectQualitySources.path.replace(":enterpriseId", enterpriseId).replace(":id", orderId),
      value = ProjectQualitySourcesPage.parse(await request(`/${path}`, { signal, params: { offset, limit } }));
    if (value.enterpriseId !== enterpriseId || value.orderId !== orderId) throw new Error("项目检验来源与原合同不符"); return value;
  } });
  const predecessor = useQuery({ queryKey: [...queryKey, "project-quality-recheck", enterpriseId, qualityId], enabled: Boolean(qualityId), retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = HandoverRecordSchema.parse(await request(recordPath(enterpriseId, "quality", qualityId!), { signal }));
    if (record.kind !== "quality" || record.value.id !== qualityId || record.value.orderId !== orderId || record.value.operatorEnterpriseId !== enterpriseId
      || record.value.state !== "recorded" || record.value.evaluation?.outcome === "passed" || !record.value.holdId) throw new Error("须沿本企业同合同未通过的原隔离检验复检");
    return record.value;
  } });
  const page = sources.error || sources.isFetching ? undefined : sources.data, prior = predecessor.error || predecessor.isFetching ? undefined : predecessor.data,
    selected = page?.rows.find(row => row.id === positionId), ready = Boolean(selected?.status === "available") && (!qualityId || Boolean(prior));
  const disabled = !can("handovers:inspect") || !ready || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("handovers:inspect"), disabled, onSave: async (values: Values) => {
    if (disabled || !selected || !page || sources.error || sources.isFetching) throw new Error("请重新核对本企业原项目货物来源");
    const current = { ...form.getFieldsValue(true), ...values };
    if (current.expectedPositionRevision !== selected.revision) throw new Error("请明确核对并采用原位置当前版本");
    if (qualityId && (!prior || predecessor.error || predecessor.isFetching || current.positionId !== prior.positionId)) throw new Error("原复检来源已不可核对");
    const sourceHoldId = prior?.holdId ?? (typeof current.sourceHoldId === "string" ? current.sourceHoldId : null);
    if (!prior && sourceHoldId && !selected.holds.some(value => value.id === sourceHoldId && value.kind === "handover")) throw new Error("已检验隔离须从原复检入口进入");
    const command = SaveQuality.parse({ operationId: crypto.randomUUID(), expectedRevision: 0, orderId, positionId: selected.id,
      expectedPositionRevision: current.expectedPositionRevision, quantity: prior?.quantity ?? current.quantity, mode: current.mode,
      standard: current.standard, observations: current.observations ?? [], performedAt: current.performedAt, performedBy: current.performedBy,
      previousQualityId: prior?.id ?? null, sourceHoldId, evidence: current.evidence });
    return operation.execute(`/${MULTIMODAL_HANDOVERS_HTTP.cargoQualitySave.path.replace(":enterpriseId", enterpriseId)}`, command);
  } });
  useEffect(() => {
    if (initialized.current || qualityId && !prior || operation.unknown) return;
    form.setFieldsValue({ observations: [], sourceHoldId: prior?.holdId ?? null, ...(prior ? { positionId: prior.positionId, quantity: prior.quantity,
      mode: prior.mode, standard: prior.standard } : {}) }); initialized.current = true; editor.markClean();
  }, [prior, operation.unknown]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "交接与场站", slot: "navigation", to: destination("handovers-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原检验办理", execute: async () => { const receipt = await operation.reconcile(); editor.markClean(); return receipt; } });
  else if (!operation.receipt) actions.push({ id: "save", kind: "save", label: "保存检验草稿", emphasis: "primary", form, onSave: editor.submit,
    permissions: permit("handovers:inspect"), disabled: disabled || editor.busy });
  if (!operation.unknown && !operation.receipt) actions.push({ id: "refresh", kind: "command", label: "重新读取原来源", disabled: editor.busy || operation.busy || sources.isFetching,
    execute: async () => { await sources.refetch({ throwOnError: true }); if (qualityId) await predecessor.refetch({ throwOnError: true }); } });
  return <Form form={form} layout="vertical" disabled={operation.busy || operation.unknown || editor.busy || Boolean(operation.receipt)} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={qualityId ? "原项目货物复检" : "项目货物检验"} summary={page ? `合同 ${page.orderNumber} · 本企业实际保管货物；草稿保存后再独立登记检验。` : "读取本企业原项目保管位置与检验依据。"} actions={actions}>
      <HandoverFeedback operation={operation} error={editor.error} />
      {qualityId && <QueryState loading={predecessor.isPending || predecessor.isFetching} error={predecessor.error} onRetry={() => predecessor.refetch({ throwOnError: true })}>
        {prior && <Alert type="info" title="沿原隔离复检" description={`本次量 ${prior.quantity}，原隔离 ${prior.holdId}。使用新的实际采样时间和样本，原检验记录保留。`} />}</QueryState>}
      <QueryState loading={sources.isPending || sources.isFetching} error={sources.error} onRetry={() => sources.refetch({ throwOnError: true })}>
        {page && !operation.receipt && <><FormSection title="本企业项目保管位置"><CoreList<ProjectQualitySourceRow> query={sources} queryKey={[...queryKey, "project-quality-sources", enterpriseId, orderId, offset, limit]} rowKey="id"
          pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
            { title: "货物", dataIndex: "title", key: "title" }, { title: "原实存", key: "quantity", render: (_, row) => `${row.quantity} ${unitLabels[row.unit]}` },
            { title: "原可用", dataIndex: "available", key: "available" }, { title: "原隔离", dataIndex: "frozen", key: "frozen" },
            { title: "来源", key: "source", render: (_, row) => row.status === "available" ? "原接收依据可核" : row.reasons.join("；") }
          ]} /><Form.Item name="positionId" label="实际在库货物" rules={[{ required: true }]}>
          <Select disabled={editor.busy || operation.busy || operation.unknown || Boolean(qualityId)} options={page.rows.map(row => ({ value: row.id,
            label: `${row.title} · 实存 ${row.quantity} ${unitLabels[row.unit]} · 可用 ${row.available} · 版本 ${row.revision}`, disabled: row.status !== "available" }))}
            onChange={identity => { const row = page.rows.find(value => value.id === identity); if (!row) return;
              form.setFieldsValue({ expectedPositionRevision: row.revision, quantity: undefined, sourceHoldId: null, mode: row.modes.length === 1 ? row.modes[0] : undefined }); }} />
        </Form.Item><Form.Item name="expectedPositionRevision" label="已采用位置版本" rules={[{ required: true }]}>
          <SourceRevisionChoice currentRevision={selected?.revision} disabled={editor.busy || operation.busy || operation.unknown} /></Form.Item>
        {selected && <RecordFacts items={[{ key: "quantity", label: "原实存", value: `${selected.quantity} ${unitLabels[selected.unit]}` },
          { key: "reserved", label: "原有效预留", value: selected.reserved }, { key: "frozen", label: "原隔离", value: selected.frozen },
          { key: "received", label: "实际接收时间", value: at(selected.receivedAt) }]} />}
        {selected?.status === "needs_reconciliation" && <Alert type="warning" title="原接收依据待核" description={selected.reasons.join("；")} />}
        {positionId && !selected && <Alert type="warning" title="请定位原货物所在页" description="保留当前输入；当前页没有该原位置，不能借其他货物提交。" />}
        {!qualityId && <Form.Item name="sourceHoldId" label="本次原交接隔离"><Select allowClear disabled={editor.busy || operation.busy || operation.unknown}
          options={(selected?.holds ?? []).filter(hold => hold.kind === "handover").map(hold => ({ value: hold.id, label: `原隔离 ${hold.quantity} ${selected ? unitLabels[selected.unit] : ""}` }))} /></Form.Item>}
        {!qualityId && selected?.holds.filter(hold => hold.kind === "quality").map(hold => <Button key={hold.id} disabled={editor.busy || operation.busy || editor.dirty}
          onClick={() => navigate("project-quality-recheck", { enterpriseId, orderId, qualityId: hold.qualityId! })}>沿原检验复检</Button>)}
        </FormSection><FormSection title="本次实际检验">{quantityField(["quantity"], "本次检验量", editor.busy || Boolean(qualityId))}
          <Form.Item name="mode" label="原接收方式" rules={[{ required: true }]}><Select disabled={editor.busy || operation.busy || operation.unknown}
            options={(selected?.modes ?? []).map(value => ({ value, label: modeLabels[value] }))} /></Form.Item>
          <Form.Item name="standard" label="适用检验标准" rules={[{ required: true }]}><QualityStandardSelect enterpriseId={enterpriseId} disabled={editor.busy || operation.busy || operation.unknown} /></Form.Item>
          {dateField(["performedAt"], "本次实际采样时间", editor.busy)}{textField(["performedBy"], "实际检验人", 160, editor.busy)}
        </FormSection><ObservationFields disabled={editor.busy || operation.busy || operation.unknown} />{noteField(["evidence"], "本次真实检验依据", editor.busy)}</>}
      </QueryState>
    </CorePage>
  </Form>;
}

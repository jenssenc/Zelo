/** 完整逆向后继先保存原MM09提案草稿，再由原企业和货主确认；未知保存持久保留完整原命令，只查原收据。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { ExceptionRecordSchema, ExceptionsReceiptLookup, ExceptionsReceiptSchema } from "../../src/exceptions/contracts";
import { SaveTransportChange, TransportChangeImpact } from "../../src/exceptions/change-contracts";
import { ReversePlanChangePreparation } from "../../src/exceptions/reverse-plan-preparation-contracts";
import { reversePlanProposalInput, type ReversePlanProposalInput, type ReversePlanProposalValues } from "./reverse-proposal-input";
import { PlanStructureFields } from "./structure-fields";
import { ExceptionsFeedback, exceptionReceiptPath, ReversePlanProposalFacts } from "../exceptions/shared";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { dateField, destination, noteField, permit, quantityField, ReferenceSelect, textField, usePlansNavigation } from "./shared";

function useReverseProposalOperation(enterpriseId: string, planId: string, requestId?: string) {
  const original = useRef<ReturnType<typeof SaveTransportChange.parse> | undefined>(undefined);
  const operation = useMultimodalOriginalOperation({ module: `reverse-proposal-${planId}`, receipt: input => {
    const result = ExceptionsReceiptSchema.parse(input), command = original.current, record = result.records[0];
    if (!command || result.action !== "save_change_request" || result.records.length !== 1 || record.kind !== "change_request"
      || record.state !== "draft" || record.revision !== command.expectedRevision + 1 || command.id && record.id !== command.id
      || result.orderId !== command.orderId || result.actorEnterpriseId !== enterpriseId || result.enterpriseId !== enterpriseId)
      throw new Error("原结果与本次完整逆向提案、合同及修订不符");
    return result;
  }, lookup: ExceptionsReceiptLookup.parse, identity: result => ({ id: result.records[0].id, tenantId: result.tenantId,
    enterpriseId: result.actorEnterpriseId }),
  recovery: { command: input => {
    const command = SaveTransportChange.parse(input);
    if (command.id !== requestId || command.proposal.reversePlan?.sourcePlan.planId !== planId)
      throw new Error("原保存命令不属于本逆向父计划和草稿");
    original.current = command; return command;
  }, lookup: (request, operationId) => request(exceptionReceiptPath(enterpriseId, operationId), { retryAuthentication: false }) } }, requestId, enterpriseId);
  return { ...operation, original: original.current };
}

export function ReversePlanProposalPage() {
  const { params } = usePlansNavigation();
  return <ProposalEditor key={`${params.enterpriseId}:${params.reversePlanId}:${params.recordId}:${params.mode}`} />;
}
function ProposalEditor() {
  const { params, can, navigate } = usePlansNavigation(), { enterpriseId, reversePlanId: planId, recordId, mode } = params,
    { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<ReversePlanProposalValues>();
  const editing = mode === "edit", requestId = editing ? recordId : undefined,
    operation = useReverseProposalOperation(enterpriseId, planId, requestId),
    [preview, setPreview] = useState<{ command: ReversePlanProposalInput; impact: TransportChangeImpact }>(),
    [previewBusy, setPreviewBusy] = useState(false), [previewError, setPreviewError] = useState<unknown>();
  const query = useQuery({ queryKey: [...queryKey, "reverse-proposal", enterpriseId, planId, requestId],
    enabled: operation.ready && !operation.unknown && !operation.receipt, meta: { liveRefresh: false }, staleTime: Infinity,
    refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      if (!planId || !["new", "edit"].includes(mode) || !editing && recordId !== "new" || editing && recordId === "new") throw new Error("原逆向提案编辑入口不符");
      const source = ReversePlanChangePreparation.parse(await request(`/enterprises/${enterpriseId}/reverse-transport-plans/${planId}/change-preparation`, { signal }));
      if (source.sourcePlan.planId !== planId || source.enterpriseId !== enterpriseId) throw new Error("原逆向准备来源不属于本责任企业");
      const previous = requestId ? ExceptionRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-exceptions/change_request/${requestId}`, { signal })) : undefined;
      if (previous && (previous.kind !== "change_request" || previous.value.id !== requestId || previous.value.enterpriseId !== enterpriseId
        || previous.value.requesterEnterpriseId !== enterpriseId || previous.value.createdBy !== session.data?.subjectId || previous.value.orderId !== source.orderId || previous.value.state !== "draft"
        || previous.value.proposal.reversePlan?.sourcePlan.planId !== planId)) throw new Error("只能沿本企业原完整逆向草稿继续编辑");
      return { source, previous: previous?.kind === "change_request" ? previous.value : undefined };
    } });
  const source = query.data?.source, previous = query.data?.previous,
    blocked = !can("exceptions:manage") || !can("plans:read") || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt)
      || !source || Boolean(query.error) || query.isFetching || previewBusy;
  const editor = useCoreForm({ form, permissions: permit("exceptions:manage"), disabled: blocked || !preview, onSave: () => {
    if (blocked || !source || !preview || preview.command.orderId !== source.orderId || preview.command.expectedOrderRevision !== source.orderRevision)
      throw new Error("须先核对本版本完整逆向提案及原结果");
    return operation.execute(`/enterprises/${enterpriseId}/transport-change-requests`, SaveTransportChange.omit({ operationId: true }).parse({
      ...preview.command, ...(requestId ? { id: requestId } : {}), expectedRevision: previous?.revision ?? 0 }));
  } });
  useEffect(() => {
    if (!source || editor.dirty || operation.unknown || operation.receipt) return;
    const proposal = previous?.proposal, reverse = proposal?.reversePlan;
    form.setFieldsValue({ kind: proposal?.kind as ReversePlanProposalValues["kind"] | undefined, description: proposal?.description, evidence: proposal?.evidence,
      requestedArrivalAt: proposal?.requestedArrivalAt ?? undefined, segments: reverse?.segments ?? [], flows: reverse?.flows ?? [], roots: reverse?.roots ?? [],
      pending: source.pending.map(value => ({ positionId: value.id, destination: reverse?.pending.find(original => original.positionId === value.id)?.destination })),
      receiver: reverse?.receiver ?? { node: undefined, name: "", authorityEvidence: "" } });
    editor.markClean(); setPreview(undefined);
  }, [source, previous, form, editor.markClean, operation.unknown, operation.receipt]);
  const segments = (Form.useWatch("segments", form) ?? []) as ReversePlanProposalValues["segments"],
    flows = (Form.useWatch("flows", form) ?? []) as ReversePlanProposalValues["flows"], kind = Form.useWatch("kind", form),
    pendingSelections = (Form.useWatch("pending", form) ?? []) as ReversePlanProposalValues["pending"],
    receiver = Form.useWatch("receiver", form) as ReversePlanProposalValues["receiver"] | undefined, disabled = blocked || editor.busy;
  const refresh = () => {
    if (editor.dirty || editor.busy || operation.busy || operation.unknown) throw new Error("请先保留本草稿或核对原保存结果");
    setPreview(undefined); return query.refetch({ throwOnError: true });
  };
  const back = destination("transport-reverse-plan-detail", { enterpriseId, recordId: planId }), actions: CoreAdminPageAction<ReversePlanProposalValues>[] = [
    { id: "back", kind: "navigate", slot: "navigation", label: "原逆向计划", to: back }
  ];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", intent: "review", label: "核对原草稿保存", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看原草稿并提交", to: destination("exceptions-detail", {
    enterpriseId, kind: "change_request", recordId: operation.receipt.records[0].id }) });
  else actions.push({ id: "refresh", kind: "command", intent: "refresh", label: "重读原实物", disabled: disabled || editor.dirty, execute: refresh },
    { id: "preview", kind: "command", intent: "review", label: "核对完整提案", disabled, pending: previewBusy, execute: async () => {
      const values = await form.validateFields(); if (!source) throw new Error("原逆向实物尚未读取");
      setPreview(undefined); setPreviewError(undefined); setPreviewBusy(true);
      try {
        const command = reversePlanProposalInput(source, values), impact = TransportChangeImpact.parse(await request(`/enterprises/${enterpriseId}/transport-change-requests/preview`, {
          method: "post", data: command, retryAuthentication: false }));
        if (impact.orderId !== source.orderId || impact.orderRevision !== source.orderRevision || !impact.reversePlan
          || JSON.stringify(impact.reversePlan.sourcePlan) !== JSON.stringify(source.sourcePlan)) throw new Error("完整提案预览不对应原合同和父计划");
        setPreview({ command, impact }); return impact;
      } catch (error) { setPreviewError(error); throw error; } finally { setPreviewBusy(false); }
    } }, { id: "save", kind: "command", intent: "save", emphasis: "primary", label: "保存完整提案草稿", permissions: permit("exceptions:manage"),
      disabled: disabled || !preview, pending: editor.busy,
      execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} name="reverse-plan-proposal" layout="vertical" onValuesChange={(changed, values) => {
    editor.formProps.onValuesChange?.(changed, values); setPreview(undefined); setPreviewError(undefined);
  }}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy || previewBusy} />
    <RecordDetailLayout title="完整逆向后继提案" onBack={() => navigate("transport-reverse-plan-detail", { enterpriseId, recordId: planId })}
      header={<CorePage<ReversePlanProposalValues> actions={actions}>{null}</CorePage>}>
      <ExceptionsFeedback operation={operation} error={editor.error || previewError} />
      {operation.unknown && operation.original?.proposal.reversePlan && <ReversePlanProposalFacts proposal={operation.original.proposal.reversePlan} />}
      {!operation.unknown && !operation.receipt && <QueryState loading={query.isPending} error={query.error} onRetry={refresh}>{source && <>
        <ListSection title="原同批实物及剩余义务"><Alert type="info" title="先确认方案，再分别实施" description="原已退回和损失不再次安排。原运单保管量须先实到交接；未解除的预留与异企保管另留待办，草稿不移动货物。" />
          <RecordFacts items={[{ key: "version", label: "原确认计划", value: `版本 ${source.sourcePlan.planVersion}，修订 ${source.sourcePlan.confirmedRevision}` },
            { key: "receiver", label: "原最终接收人", value: source.receiver.name }, { key: "node", label: "原最终接收地", value: `${source.receiver.node.id} v${source.receiver.node.version}` }]} />
          <Table rowKey="lineId" dataSource={source.cargo} pagination={false} columns={[{ title: "同批货物", dataIndex: "title" },
            { title: "剩余原量", dataIndex: "quantity" }, { title: "单位", dataIndex: "unit" }]} />
          <Table rowKey="id" dataSource={source.positions} pagination={false} columns={[{ title: "原节点位置", dataIndex: "id" },
            { title: "节点版本", key: "node", render: (_, value) => `${value.node.id} v${value.node.version}` }, { title: "单位", dataIndex: "unit" },
            { title: "原位置量", dataIndex: "quantity" }, { title: "当前可用", dataIndex: "available" }, { title: "预留", dataIndex: "reserved" },
            { title: "冻结", dataIndex: "frozen" }, { title: "真实保管企业", dataIndex: "custodianEnterpriseId" }]} />
        </ListSection>
        <FormSection title="本次拟变更"><Form.Item name="kind" label="申请类型" rules={[{ required: true }]}><Select disabled={disabled} options={[
          { value: "reroute", label: "改线" }, { value: "rebatch", label: "调整分批" }, { value: "delay", label: "调整交付时间" }]} /></Form.Item>
          {kind === "delay" && dateField(["requestedArrivalAt"], "拟交付时间", disabled)}
          {noteField(["description"], "变更原因及本次安排", disabled)}{noteField(["evidence"], "原提案依据", disabled)}
        </FormSection>
        <PlanStructureFields segments={segments} flows={flows} source={source.cargo} disabled={disabled} previousFlows={source.pending
          .filter(value => pendingSelections.find(selected => selected.positionId === value.id)?.destination === "future_flow")
          .filter((value, index, values) => values.findIndex(original => original.flowId === value.flowId) === index)
          .map(value => ({ id: value.flowId, title: `原运单 ${value.waybillId} 实到交接后` }))} />
        <FormSection title="新起运批次的逐位置分配"><Form.List name="roots">{(fields, controls) => <>{fields.map(field => <FormSection key={field.key} title={`节点分配 ${field.name + 1}`}>
          <Form.Item name={[field.name, "flowId"]} label="新起运批次" rules={[{ required: true }]}><Select disabled={disabled} options={flows.filter(flow => !flow.sources?.length)
            .map(flow => ({ value: flow.id, label: flow.title || flow.id }))} /></Form.Item>
          <Form.List name={[field.name, "positions"]}>{(positions, positionControls) => <>{positions.map(position => <FormSection key={position.key} title={`原位置 ${position.name + 1}`}>
            <Form.Item name={[position.name, "positionId"]} label="准确原节点位置" rules={[{ required: true }]}><Select disabled={disabled} options={source.positions
              .map(value => ({ value: value.id, label: `${value.id} · ${value.quantity} ${value.unit} · ${value.node.id}` }))} /></Form.Item>
            {quantityField([position.name, "quantity"], "从本位置分配的原量", disabled)}<Button disabled={disabled} onClick={() => positionControls.remove(position.name)}>移除此位置分配</Button>
          </FormSection>)}<Button disabled={disabled || positions.length >= 10000} onClick={() => positionControls.add({ positionId: undefined, quantity: "" })}>添加原位置分配</Button></>}</Form.List>
          <Button disabled={disabled} onClick={() => controls.remove(field.name)}>移除此批次分配</Button>
        </FormSection>)}<Button disabled={disabled || fields.length >= 500} onClick={() => controls.add({ flowId: undefined, positions: [] })}>添加起运批次分配</Button></>}</Form.List></FormSection>
        <FormSection title="原运单保管及实际去向"><Form.List name="pending">{fields => <>{fields.map(field => {
          const original = source.pending[field.name], terminal = original?.originalTerminalReceiver,
            allowTerminal = terminal && receiver && terminal.name === receiver.name && terminal.authorityEvidence === receiver.authorityEvidence
              && original.to.id === receiver.node?.id && original.to.version === receiver.node?.version;
          return <FormSection key={field.key} title={`保留原运单 ${original?.waybillId ?? "来源待核"}`}>
            <Form.Item hidden name={[field.name, "positionId"]}><Input /></Form.Item>
            <RecordFacts items={[{ key: "quantity", label: "原实际量", value: original ? `${original.quantity} ${original.unit}` : "原量未取得" },
              { key: "state", label: "原状态", value: original ? ({ loaded: "已装待发", departed: "在途", arrived: "已到待交接" }[original.state]) : "原状态未取得" },
              { key: "node", label: "原实到节点", value: original ? `${original.to.id} v${original.to.version}` : "原节点未取得" }]} />
            <Form.Item name={[field.name, "destination"]} label="本位置后续安排" rules={[{ required: true }]}><Select disabled={disabled} options={[
              { value: "future_flow", label: "原运单实到交接后供新段领用" },
              { value: "original_terminal", label: "沿原末段及原接收人办理最终退回", disabled: !allowTerminal }]} /></Form.Item>
          </FormSection>;
        })}</>}</Form.List></FormSection>
        <FormSection title="拟最终接收地点和接收人"><Form.Item name={["receiver", "node"]} label="最终接收节点版本" rules={[{ required: true }]}><ReferenceSelect kind="node" label="最终接收地" disabled={disabled} /></Form.Item>
          {textField(["receiver", "name"], "明确接收人", 160, disabled)}{noteField(["receiver", "authorityEvidence"], "最终接收授权依据", disabled)}
        </FormSection>
        {(source.requiredReleases.length > 0 || source.requiredCustodyContinuations.length > 0) && <ListSection title="待分别核定的原事项"><RecordFacts items={[
          ...source.requiredReleases.map(value => ({ key: `release-${value.kind}-${value.id}`, label: "原占用待解除", value: `${value.kind} ${value.id}，修订 ${value.revision}`, wide: true })),
          ...source.requiredCustodyContinuations.map(id => ({ key: `custody-${id}`, label: "原保管接续待核", value: id, wide: true }))
        ]} /></ListSection>}
        {preview?.command.proposal.reversePlan && <ReversePlanProposalFacts proposal={preview.command.proposal.reversePlan} impact={preview.impact.reversePlan} />}
      </>}</QueryState>}
    </RecordDetailLayout>
  </Form>;
}

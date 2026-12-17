/** 后继草稿只消费原双方确认的完整方案；未知锁同一命令，计划确认仍在原详情办理。 */
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { PlanRecordSchema, SaveReverseTransportPlan } from "../../src/transport-plans/contracts";
import { ReversePlanSuccessorPreparation } from "../../src/transport-plans/reverse-change-contracts";
import { useReversePlanOperation } from "./reverse";
import { destination, noteField, permit, PlanFacts, PlansFeedback, usePlansNavigation } from "./shared";

type Values = { evidence?: string };
export function ReversePlanChangeEditorPage() {
  const { params } = usePlansNavigation();
  return <Editor key={`${params.enterpriseId}:${params.orderId}:${params.pickupId}:${params.changeRequestId}:${params.recordId}:${params.mode}`} />;
}
function Editor() {
  const { params, can, navigate } = usePlansNavigation(), { enterpriseId, orderId, pickupId, changeRequestId, recordId, mode } = params,
    { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), editing = mode === "edit", originalId = editing ? recordId : undefined;
  const operation = useReversePlanOperation(enterpriseId, "save_reverse_plan", originalId, pickupId, changeRequestId);
  const query = useQuery({ queryKey: [...queryKey, "reverse-change-editor", enterpriseId, orderId, pickupId, changeRequestId, recordId, mode],
    enabled: operation.ready && !operation.unknown && !operation.receipt, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!["new", "edit"].includes(mode) || !changeRequestId || (editing ? recordId === "new" : recordId !== "new")) throw new Error("后继草稿入口缺少准确原变更或对象");
      const prepared = ReversePlanSuccessorPreparation.parse(await request(`/enterprises/${enterpriseId}/reverse-transport-plan-change-sources/${changeRequestId}`, { signal }));
      if (prepared.source.enterpriseId !== enterpriseId || prepared.source.orderId !== orderId || prepared.source.pickupId !== pickupId
        || prepared.continuation.requestId !== changeRequestId || prepared.continuation.sourcePlan.pickupId !== pickupId
        || prepared.continuation.sourcePlan.sourceHash !== prepared.source.sourceHash) throw new Error("原双方确认与本次合同、接回或父计划不符");
      const previous = editing ? PlanRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-plans/reverse_plan/${recordId}`, { signal })) : undefined;
      if (previous && (previous.kind !== "reverse_plan" || previous.value.id !== recordId || previous.value.enterpriseId !== enterpriseId
        || previous.value.orderId !== orderId || previous.value.state !== "draft" || previous.value.continuation?.requestId !== changeRequestId
        || previous.value.basePlanId !== prepared.continuation.sourcePlan.planId)) throw new Error("仅可编辑同一原变更的后继草稿");
      return { prepared, previous: previous?.kind === "reverse_plan" ? previous.value : undefined };
    } });
  const value = query.data, blocked = !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt)
    || !can("plans:manage") || !value || Boolean(query.error) || query.isFetching;
  const editor = useCoreForm({ form, permissions: permit("plans:manage"), disabled: blocked, onSave: values => {
    if (blocked || !value) throw new Error("请先核对同一原确认及完整后继方案");
    return operation.execute(`/enterprises/${enterpriseId}/reverse-transport-plans`, SaveReverseTransportPlan.omit({ operationId: true }).parse({
      ...(originalId ? { id: originalId } : {}), expectedRevision: editing ? value.previous!.revision : 0, pickupId, changeRequestId,
      sourceHash: value.prepared.source.sourceHash, basePlanId: value.prepared.continuation.sourcePlan.planId, evidence: values.evidence }));
  } });
  useEffect(() => {
    if (!value || editor.dirty || operation.unknown || operation.receipt) return;
    form.setFieldsValue({ evidence: value.previous?.evidence }); editor.markClean();
  }, [value, form, editor.markClean, operation.unknown, operation.receipt]);
  const back = destination("exceptions-detail", { enterpriseId, kind: "change_request", recordId: changeRequestId }),
    actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "原已确认变更", slot: "navigation", to: back }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原保存结果", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "command", label: "查看原草稿并确认", execute: async () =>
    navigate("transport-reverse-plan-detail", { enterpriseId, recordId: operation.receipt!.records[0].id }) });
  else actions.push({ id: "save", kind: "command", label: "保存本方案后继草稿", permissions: permit("plans:manage"), emphasis: "primary",
    disabled: blocked || editor.busy, pending: editor.busy, execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  const refresh = () => {
    if (editor.dirty || editor.busy || operation.busy || operation.unknown) throw new Error("请先保存当前依据或核对原结果");
    return query.refetch({ throwOnError: true });
  };
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="准备已确认变更的逆向后继" actions={actions}><PlansFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={refresh}>{value && <>
        <ListSection title="原确认及本次接收"><RecordFacts items={[
          { key: "parent", label: "原父计划", value: `版本 ${value.prepared.continuation.sourcePlan.planVersion} · 修订 ${value.prepared.continuation.sourcePlan.confirmedRevision}` },
          { key: "agreement", label: "双方确认的原申请", value: changeRequestId },
          { key: "receiver", label: "本方案最终接收人", value: value.prepared.continuation.receiver.name },
          { key: "node", label: "最终接收节点", value: `${value.prepared.continuation.receiver.node.id} v${value.prepared.continuation.receiver.node.version}` },
          { key: "authority", label: "接收授权依据", value: value.prepared.continuation.receiver.authorityEvidence, wide: true }
        ]} /></ListSection>
        <PlanFacts plan={value.prepared} origin="本次双方已确认的剩余实物，沿准确位置或原在途交接领用" />
        <ListSection title="节点起运的准确来源"><Table rowKey={line => `${line.flowId}:${line.positionId}`}
          dataSource={value.prepared.continuation.roots.flatMap(root => root.positions.map(position => ({ ...position, flowId: root.flowId })))} pagination={false} columns={[
            { title: "本次起运批次", key: "flow", render: (_, line) => value.prepared.flows.find(flow => flow.id === line.flowId)?.title ?? line.flowId },
            { title: "原位置", dataIndex: "positionId" }, { title: "原修订", dataIndex: "expectedRevision" }, { title: "批准领用量", dataIndex: "quantity" }
          ]} /></ListSection>
        <ListSection title="原在途及待交接安排"><Table rowKey="positionId" dataSource={value.prepared.continuation.pending} pagination={false} columns={[
          { title: "原运单", dataIndex: "waybillId" }, { title: "原保管量", dataIndex: "quantity" },
          { title: "后续安排", key: "destination", render: (_, line) => line.destination === "future_flow" ? "原运单实到交接后接新段" : "继续原末段及原接收人" }
        ]} /></ListSection>
        {(value.prepared.requiredReleases.length > 0 || value.prepared.requiredCustodyContinuations.length > 0) && <ListSection title="确认前仍须办理">
          <Alert type="warning" title="原占用与保管接续尚未核齐" description="本页仅保存后继草稿；各原动作形成可核结果后再重新核定，不能凭保存或方案确认放行发运。" />
          <Table rowKey={line => `${line.kind}:${line.id}`} dataSource={value.prepared.requiredReleases} pagination={false} columns={[
            { title: "原占用", key: "kind", render: (_, line) => ({ cargo_reservation: "货物预留", capacity: "运输容量", commission: "原采购委托" })[line.kind] },
            { title: "原记录", dataIndex: "id" }, { title: "修订", dataIndex: "revision" }
          ]} />
          {value.prepared.requiredCustodyContinuations.length > 0 && <RecordFacts items={[{ key: "custody", label: "待接续原保管位置",
            value: value.prepared.requiredCustodyContinuations.join("；"), wide: true }]} />}
        </ListSection>}
        <ListSection title="本次草稿依据">{noteField(["evidence"], "本企业后继组织依据", blocked || editor.busy)}</ListSection>
      </>}</QueryState>
    </CorePage>
  </Form>;
}

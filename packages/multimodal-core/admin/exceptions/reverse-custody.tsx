/** 本方原委托进入保管答复；未知结果保留完整命令，只读核对原号。 */
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { Select } from "@rental-os/platform-admin/ui";
import { DeliveryProxyObservation, ExceptionsReceiptSchema } from "../../src/exceptions/contracts";
import { RespondReverseCustody, ReverseCustodyChoices, ReverseCustodyPreparation } from "../../src/exceptions/reverse-custody-contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { destination, noteField, permit, useExceptionsNavigation } from "./shared";

const units = { tonne: "吨", piece: "件", m3: "立方米", container: "箱", kg: "千克", vehicle: "辆" } as const;
export function ReverseCustodyChoicesPage() {
  const { params, navigate } = useExceptionsNavigation(), { enterpriseId, commissionId } = params, { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "reverse-custody-choices", enterpriseId, commissionId], queryFn: async ({ signal }) =>
    ReverseCustodyChoices.parse(await request(`/enterprises/${enterpriseId}/received-commissions/${commissionId}/reverse-custody-changes`, { signal })) });
  return <CorePage title="本方保管接续" summary="只办理本企业已实际接收的货物。原委托、运输和交接分别办理。">
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {query.data && <ListSection title="已确认的后继方案"><Table rowKey="requestId" dataSource={query.data.rows} pagination={false} columns={[
        { title: "原变更", dataIndex: "requestId" }, { title: "保管位置", dataIndex: "positions" },
        { title: "本方答复", key: "state", render: (_, value) => ({ awaiting: "待答复", accepted: "接受继续保管", rejected: "已拒绝" })[value.state] },
        { title: "办理", key: "action", render: (_, value) => <Button onClick={() => navigate("exceptions-reverse-custody", { enterpriseId, recordId: value.requestId, commissionId })}>核对保管方案</Button> }
      ]} /></ListSection>}
    </QueryState>
  </CorePage>;
}
type Values = { decision: "accept" | "reject"; evidence: string };
export function ReverseCustodyPage() { const { params } = useExceptionsNavigation(); return <ReverseCustodyEditor key={`${params.enterpriseId}:${params.recordId}`} />; }
function ReverseCustodyEditor() {
  const { params, can } = useExceptionsNavigation(), { enterpriseId, recordId, commissionId } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), original = useRef<ReturnType<typeof RespondReverseCustody.parse> | undefined>(undefined);
  const prefix = `/enterprises/${enterpriseId}/transport-change-requests/${recordId}/reverse-custody`;
  const operation = useMultimodalOriginalOperation({ module: "reverse-custody", receipt: input => {
    const receipt = ExceptionsReceiptSchema.parse(input), command = original.current, target = receipt.records[0];
    if (!command || receipt.action !== "respond_reverse_custody" || receipt.actorEnterpriseId !== enterpriseId || receipt.records.length !== 1
      || target.kind !== "change_request" || target.id !== recordId || target.revision !== command.expectedRevision + 1 || target.state !== "agreement_accepted")
      throw new Error("原保管答复与本次命令不符"); return receipt;
  }, lookup: input => { const value = DeliveryProxyObservation.parse(input); return value.status === "recorded" ? value : { status: "unavailable" as const }; },
    identity: receipt => ({ id: receipt.records[0].id, tenantId: receipt.tenantId, enterpriseId: receipt.actorEnterpriseId }),
    recovery: { command: input => { const command = RespondReverseCustody.parse(input); original.current = command; return command; },
      lookup: (send, _operationId, command) => send(`${prefix}/observe`, { method: "post", data: RespondReverseCustody.parse(command), retryAuthentication: false }) }
  }, recordId, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "reverse-custody", enterpriseId, recordId], enabled: operation.ready && !operation.unknown && !operation.receipt,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => { const value = ReverseCustodyPreparation.parse(await request(prefix, { signal }));
      if (value.enterpriseId !== enterpriseId || value.requestId !== recordId) throw new Error("原保管范围不符"); return value; } });
  const source = query.data, blocked = !source || !!query.error || query.isFetching || !operation.ready || operation.unknown || operation.busy || !!operation.receipt || !!source.decision;
  const editor = useCoreForm({ form, permissions: permit("exceptions:confirm"), disabled: blocked, onSave: values => {
    if (blocked || !source) throw new Error("须先核对当前原保管方案");
    return operation.execute(`${prefix}/respond`, RespondReverseCustody.parse({ operationId: crypto.randomUUID(), expectedRevision: source.requestRevision,
      expectedPreparationHash: source.preparationHash, decision: values.decision, evidence: values.evidence }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "本方保管待办", slot: "navigation",
    to: destination("exceptions-reverse-custody-choices", { enterpriseId, commissionId }) }];
  if (operation.unknown) actions.push({ id: "observe", kind: "command", label: "核对原答复", pending: operation.busy,
    execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (!operation.receipt && !source?.decision) actions.push({ id: "respond", kind: "command", label: "提交明确答复", emphasis: "primary", intent: "confirm",
    disabled: blocked || editor.busy, pending: editor.busy, permissions: permit("exceptions:confirm"),
    confirmation: "按所选决定提交？接受仅同意继续保管，费用、运输委托和实际移交仍分别办理。",
    execute: async () => { const value = await editor.submit(await form.validateFields()); editor.markClean(); return value; } });
  return <Form form={form} layout="vertical" name="reverse-custody-response" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="核对原保管接续" actions={actions} summary="不改变货物数量、位置或原委托。新运输须另有接受依据。">
      {operation.unknown && <Alert type="warning" title="原答复结果待核" description="保留本次操作号，只核对原结果。" />}
      {operation.receipt && <Alert type="success" title="原保管答复已记录" description="原委托、货物与费用仍分别办理。" />}
      {!!operation.failure && <Alert type="error" title="办理或核对失败" description={operation.failure instanceof Error ? operation.failure.message : "请保留原操作信息核对。"} />}
      {!operation.unknown && !operation.receipt && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {source && <><ListSection title="本方原保管"><Table rowKey="id" dataSource={source.positions} pagination={false} columns={[
          { title: "原位置", dataIndex: "id" }, { title: "原委托", dataIndex: "receivingCommissionId" },
          { title: "保管量", key: "quantity", render: (_, value) => `${value.quantity} ${units[value.unit]}` },
          { title: "冻结", dataIndex: "frozen" }, { title: "预留", dataIndex: "reserved" }
        ]} /></ListSection><ListSection title="本方货物后继分配"><Table rowKey="flowId" dataSource={source.allocations} pagination={false} columns={[
          { title: "运输段", key: "title", render: (_, value) => value.segment.title },
          { title: "计划起运", key: "time", render: (_, value) => value.segment.departureFrom },
          { title: "分配", key: "positions", render: (_, value) => value.positions.map(position => `${position.positionId}：${position.quantity}`).join("；") }
        ]} /></ListSection>{source.decision ? <Alert type="info" title={source.decision.decision === "accept" ? "已接受继续保管" : "已拒绝本次接续"} description={source.decision.evidence} />
          : can("exceptions:confirm") && <ListSection title="本次保管决定">
            <Form.Item name="decision" label="明确答复" rules={[{ required: true }]}><Select disabled={blocked || editor.busy} options={[
              { value: "accept", label: "接受继续保管" }, { value: "reject", label: "拒绝本次接续" }
            ]} /></Form.Item>{noteField(["evidence"], "本次答复依据", blocked || editor.busy)}
          </ListSection>}</>}
      </QueryState>}
    </CorePage>
  </Form>;
}

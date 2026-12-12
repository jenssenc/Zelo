/** 本企业人工答复原协调授权；未接受只看获邀范围，未知结果保留完整原命令并只读同号收据。 */
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { OrdersReceiptLookup, OrdersReceiptSchema } from "../../src/orders/contracts";
import { ProjectCoordinationView, RespondProjectCoordinator, type ProjectCoordinationStatus } from "../../src/orders/project-contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { OrderOperationFeedback } from "../orders/shared";
import { at, destination, noteField, permit, unitLabels, usePlansNavigation } from "./shared";

type Values = { decision: "accept" | "decline" | "withdraw"; evidence: string };
export const coordinationStatusLabels: Record<ProjectCoordinationStatus, string> = {
  unverified: "原接受依据待核", pending: "待企业接受", accepted: "企业已接受", declined: "企业已拒绝", withdrawn: "企业已退出", expired: "授权已过期"
};
function useCoordinationOperation(enterpriseId: string, projectId: string) {
  const original = useRef<ReturnType<typeof RespondProjectCoordinator.parse> | undefined>(undefined);
  const operation = useMultimodalOriginalOperation({ module: "project-coordination", receipt: input => {
    const receipt = OrdersReceiptSchema.parse(input), command = original.current, response = receipt.coordinationResponse;
    if (!command || receipt.action !== "respond_project_coordinator" || receipt.enterpriseId !== enterpriseId || receipt.projects?.length !== 1
      || receipt.projects[0].id !== projectId || receipt.projects[0].revision !== command.expectedRevision + 1
      || receipt.records.length !== 1 || receipt.records[0].kind !== "share" || !response || response.operationId !== command.operationId
      || response.projectRevision !== command.expectedRevision + 1 || response.decision !== command.decision || response.evidence !== command.evidence
      || response.authorization.operationId !== command.authorization.operationId || response.authorization.projectRevision !== command.authorization.projectRevision)
      throw new Error("原协调答复不对应本次企业、项目版本与所确认授权");
    return receipt;
  }, lookup: OrdersReceiptLookup.parse, identity: receipt => ({ id: projectId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }),
  recovery: { command: input => { const command = RespondProjectCoordinator.parse(input); original.current = command; return command; },
    lookup: (request, operationId) => request(`/enterprises/${enterpriseId}/transport-projects/${projectId}/coordination/operations/${operationId}`, { retryAuthentication: false }) }
  }, projectId, enterpriseId);
  return { ...operation, original: original.current };
}

export function ProjectCoordinationPage() {
  const { params } = usePlansNavigation(); return <CoordinationEditor key={`${params.enterpriseId}:${params.projectId}`} />;
}
function CoordinationEditor() {
  const { params, can, navigate } = usePlansNavigation(), { enterpriseId, projectId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const operation = useCoordinationOperation(enterpriseId, projectId), prefix = `/enterprises/${enterpriseId}/transport-projects/${projectId}/coordination`;
  const query = useQuery({ queryKey: [...queryKey, "project-coordination", enterpriseId, projectId], enabled: operation.ready && !operation.unknown && !operation.receipt && can("orders:read"),
    meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const result = ProjectCoordinationView.parse(await request(prefix, { signal }));
      if (result.projectId !== projectId || result.coordinator.enterpriseId !== enterpriseId) throw new Error("受邀企业及原项目范围不符"); return result;
    } });
  const source = query.data, choices: Array<{ value: Values["decision"]; label: string }> = !source || source.status === "unverified" ? []
    : source.coordinator.response?.decision === "accept" ? [{ value: "withdraw", label: "退出本次协调授权" }]
      : source.coordinator.response ? [] : source.status === "expired" ? [{ value: "decline", label: "拒绝本次授权" }]
        : [{ value: "accept", label: "接受协调授权" }, { value: "decline", label: "拒绝本次授权" }];
  const blocked = !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt) || !can("orders:manage")
    || !source?.coordinator.authorization || Boolean(query.error) || query.isFetching || !choices.length;
  const editor = useCoreForm({ form, permissions: permit("orders:manage"), disabled: blocked, onSave: values => {
    if (blocked || !source?.coordinator.authorization || !choices.some(choice => choice.value === values.decision)) throw new Error("须先核对当前原授权与企业答复状态");
    return operation.execute(`${prefix}/respond`, RespondProjectCoordinator.parse({ operationId: crypto.randomUUID(), expectedRevision: source.projectRevision,
      authorization: source.coordinator.authorization, decision: values.decision, evidence: values.evidence }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: "企业参与项目", to: destination("transport-plans-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原答复", intent: "review", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "current", kind: "command", label: "读取当前协调状态", intent: "refresh", disabled: operation.busy || editor.busy,
    execute: async () => { operation.prepareNext(); const result = await query.refetch({ throwOnError: true }); form.resetFields(); editor.markClean(); return result; } });
  else actions.push({ id: "refresh", kind: "command", label: "重读原授权", intent: "refresh", disabled: query.isFetching || editor.dirty || editor.busy || operation.busy,
    execute: () => query.refetch({ throwOnError: true }) },
    { id: "respond", kind: "command", label: "确认本企业答复", intent: "confirm", emphasis: "primary", permissions: permit("orders:manage"), disabled: blocked || editor.busy,
      pending: editor.busy, confirmation: "登记所选企业答复？接受仅在原授权期限内取得计划与进度协调权；拒绝或退出停止本授权的新提案，已确认合同、计划及货物保管继续保留。",
      execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (source?.active && !operation.unknown) actions.push({ id: "plans", kind: "navigate", label: "共同计划与货物", permissions: permit("plans:read"),
    disabled: operation.busy || editor.busy || editor.dirty, to: destination("transport-project-plans", { enterpriseId, projectId }) });
  return <Form form={form} name="project-coordination-response" layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={source?.number ?? "项目协调授权"} status={source ? coordinationStatusLabels[source.status] : undefined}
      onBack={() => navigate("transport-plans-enterprise", { enterpriseId })} header={<CorePage<Values> actions={actions}>{null}</CorePage>}>
      <OrderOperationFeedback operation={operation} error={editor.error} />
      {operation.unknown && operation.original && <ListSection title="待核对的原答复"><RecordFacts items={[
        { key: "decision", label: "本企业原答复", value: ({ accept: "接受", decline: "拒绝", withdraw: "退出" })[operation.original.decision] },
        { key: "version", label: "原项目修订", value: operation.original.expectedRevision }, { key: "evidence", label: "原答复依据", value: operation.original.evidence, wide: true }
      ]} /></ListSection>}
      {!operation.unknown && !operation.receipt && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {source && <><ListSection title="协调责任与有效期"><RecordFacts items={[
          { key: "scope", label: "协调范围", value: "共同计划和运输进度；各企业继续独立签约、收款和开票。", wide: true },
          { key: "from", label: "生效起点", value: at(source.coordinator.validFrom) }, { key: "until", label: "有效截止", value: at(source.coordinator.validUntil) },
          { key: "authority", label: "货主原授权", value: source.coordinator.evidence, wide: true },
          { key: "current", label: "当前协调权", value: source.active ? "当前有效" : "当前不能新增共同计划提案" },
          ...(source.coordinator.response ? [{ key: "response", label: "企业已登记答复", value: `${coordinationStatusLabels[source.status]}；${source.coordinator.response.evidence}`, wide: true }] : [])
        ]} /></ListSection>
          {source.status === "unverified" && <Alert type="warning" title="原授权尚缺可核接受依据" description="由货主重新确认协调授权后，本企业再按原范围接受；历史合同与计划保留。" />}
          <ListSection title="原项目货物"><Table rowKey="lineId" dataSource={source.cargo} pagination={false} columns={[
            { title: "货物", dataIndex: "title" }, { title: "原数量", key: "quantity", render: (_, line) => `${line.quantity} ${line.unit === "container" ? "箱" : unitLabels[line.unit]}` }
          ]} /></ListSection><ListSection title="全程衔接范围"><Table rowKey="id" dataSource={source.segments} pagination={false} columns={[
            { title: "运输段", dataIndex: "title" }, { title: "计划时段", key: "window", render: (_, segment) => `${at(segment.fromAt)} 至 ${at(segment.untilAt)}` },
            { title: "责任和交接依据", dataIndex: "boundaryEvidence" }
          ]} /></ListSection>{choices.length > 0 && <ListSection title="本企业答复"><Form.Item name="decision" label="答复" rules={[{ required: true, message: "请选择本企业答复" }]}>
            <Select options={choices} disabled={blocked || editor.busy} /></Form.Item>{noteField(["evidence"], "答复及接手安排依据", blocked || editor.busy)}</ListSection>}
        </>}
      </QueryState>}
    </RecordDetailLayout>
  </Form>;
}

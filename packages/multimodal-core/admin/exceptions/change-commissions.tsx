/** 普通取消办理沿原计划动作；完整父命令包含原子操作号，unknown固定原结果，表单回车不执行业务。 */
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout } from "@rental-os/platform-admin/ui";
import { ExceptionsReceiptLookup, ExceptionsReceiptSchema } from "../../src/exceptions/contracts";
import { TransportChangeCommissionsPreparation, TransportChangeCommissionsStatus } from "../../src/exceptions/change-contracts";
import { ApplyTransportChangeCommissions, type TransportChangeCommissionChoice } from "../../src/exceptions/change-commission-contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { destination, ExceptionFacts, ExceptionsFeedback, exceptionReceiptPath, exceptionState, noteField, permit, useExceptionsNavigation } from "./shared";

type Values = { commissions: string[]; evidence: string };
const commissionStates: Record<string, string> = { draft: "草稿", pending: "待接受", accepted: "已接受", rejected: "已拒绝", change_requested: "待变更",
  cancel_pending: "待对方确认取消", cancelled: "已取消" };
const stateLabel = (state: string) => commissionStates[state] ?? state;
function CommissionSelection({ value = [], onChange, choices, disabled }: { value?: string[]; onChange?: (value: string[]) => void;
  choices: TransportChangeCommissionChoice[]; disabled: boolean }) {
  return <Table rowKey={choice => choice.source.id} dataSource={choices} pagination={false}
    rowSelection={{ selectedRowKeys: value, onChange: keys => onChange?.(keys.map(String)), getCheckboxProps: choice => ({ disabled: disabled || choice.availability !== "available" }) }}
    columns={[{ title: "委托段", dataIndex: "title" }, { title: "承接方", key: "supplier", render: (_, choice) => choice.supplierName ?? "自营" },
      { title: "原版本", key: "version", render: (_, choice) => choice.source.version }, { title: "当前状态", key: "state", render: (_, choice) => stateLabel(choice.currentState) },
      { title: "取消范围及条件", key: "conditions", render: (_, choice) => `${choice.cargo.map(line => `${line.title} ${line.quantity} ${line.unit}`).join("、")}；${choice.availability === "available"
        ? choice.currentState === "accepted" && choice.arrangement === "delegated" ? "发起后仍须对方确认取消" : "未执行，可按原委托撤回" : choice.reasons.join(" ")}` }]} />;
}
function useCommissionCancellationOperation(enterpriseId: string, id: string) {
  const original = useRef<ReturnType<typeof ApplyTransportChangeCommissions.parse> | undefined>(undefined);
  const operation = useMultimodalOriginalOperation({ module: "change-commissions-apply", receipt: input => {
    const receipt = ExceptionsReceiptSchema.parse(input), command = original.current, results = receipt.commissionCancellations, record = receipt.records[0];
    if (!command || receipt.action !== "apply_change_commissions" || receipt.records.length !== 1 || record.kind !== "change_request" || record.id !== id
      || record.revision !== command.expectedRevision + 1 || !results || results.length !== command.commissions.length
      || new Set(results.map(value => value.commissionId)).size !== results.length || new Set(results.map(value => value.operationId)).size !== results.length
      || results.some(result => { const item = command.commissions.find(value => value.commissionId === result.commissionId);
        return !item || result.requestId !== id || result.requestRevision !== command.expectedRevision || result.agreementHash !== command.expectedAgreementHash
          || result.operationId !== item.operationId || result.sourceRevision !== item.expectedRevision || result.resultRevision !== item.expectedRevision + 1;
      })) throw new Error("原委托取消收据不对应本次确认方案与原命令");
    return receipt;
  }, lookup: ExceptionsReceiptLookup.parse, identity: receipt => ({ id, tenantId: receipt.tenantId, enterpriseId: receipt.actorEnterpriseId }),
  recovery: { command: input => { const command = ApplyTransportChangeCommissions.parse(input); original.current = command; return command; },
    lookup: (request, operationId) => request(exceptionReceiptPath(enterpriseId, operationId), { retryAuthentication: false }) } }, id, enterpriseId);
  return { ...operation, original: original.current };
}
export function ChangeCommissionsPage() { const { params } = useExceptionsNavigation(); return <CommissionCancellationEditor key={`${params.enterpriseId}:${params.recordId}`} />; }
function CommissionCancellationEditor() {
  const { params, can, navigate } = useExceptionsNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const operation = useCommissionCancellationOperation(enterpriseId, recordId), prefix = `/enterprises/${enterpriseId}/transport-change-requests/${recordId}`;
  const query = useQuery({ queryKey: [...queryKey, "change-commissions-preparation", enterpriseId, recordId], enabled: operation.ready && !operation.unknown && !operation.receipt && can("plans:read"),
    meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const value = TransportChangeCommissionsPreparation.parse(await request(`${prefix}/commissions-preparation`, { signal }));
      if (value.request.id !== recordId || value.request.enterpriseId !== enterpriseId || value.current.orderId !== value.request.orderId
        || value.request.agreement?.customerDecision?.decision !== "accept") throw new Error("原已确认方案及取消范围不符"); return value;
    } });
  const source = query.data, references = operation.receipt?.commissionCancellations ?? source?.request.agreement?.commissionExecutions ?? [],
    orderId = operation.receipt?.orderId ?? source?.request.orderId,
    requestRevision = operation.receipt?.records[0].revision ?? source?.request.revision;
  const status = useQuery({ queryKey: [...queryKey, "change-commissions-status", enterpriseId, recordId, requestRevision],
    enabled: operation.ready && !operation.unknown && !operation.busy && references.length > 0 && can("exceptions:read"),
    meta: { liveRefresh: false }, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const value = TransportChangeCommissionsStatus.parse(await request(`${prefix}/commissions-status`, { signal }));
      if (value.requestId !== recordId || value.orderId !== orderId || requestRevision === undefined || value.requestRevision < requestRevision
        || !operation.receipt && value.requestRevision !== requestRevision
        || new Set(value.rows.map(row => row.commissionId)).size !== value.rows.length) throw new Error("当前取消状态不对应本申请原结果");
      for (const reference of references) {
        const row = value.rows.find(row => row.commissionId === reference.commissionId);
        if (!row || row.originalOperationId !== reference.operationId || row.originalResultRevision !== reference.resultRevision || row.originalState !== reference.state)
          throw new Error("当前状态缺少准确原委托取消关联");
        if (row.availability === "unavailable" ? row.currentRevision !== null || row.currentState !== null
          : row.currentRevision === null || row.currentState === null || row.currentRevision < row.originalResultRevision)
          throw new Error("待核结果不能显示为当前已知状态");
      }
      return { ...value, rows: value.rows.filter(row => references.some(reference => reference.commissionId === row.commissionId)) };
    } });
  const blocked = !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt) || !can("exceptions:confirm")
    || !can("plans:read") || !can("plans:confirm") || !source || Boolean(query.error) || query.isFetching || !source.choices.some(choice => choice.availability === "available");
  const editor = useCoreForm({ form, permissions: permit("exceptions:confirm"), disabled: blocked, onSave: values => {
    if (blocked || !source || !source.request.agreement) throw new Error("须先核原方案与当前委托取消条件");
    return operation.execute(`${prefix}/commissions-apply`, ApplyTransportChangeCommissions.parse({ operationId: crypto.randomUUID(), expectedRevision: source.request.revision,
      expectedOrderRevision: source.current.orderRevision, expectedAgreementHash: source.request.agreement.previewHash, expectedPreviewHash: source.previewHash,
      evidence: values.evidence, commissions: values.commissions.map(id => { const choice = source.choices.find(value => value.source.id === id);
        if (!choice || choice.availability !== "available") throw new Error("所选委托当前不可取消");
        return { commissionId: id, expectedRevision: choice.source.revision, operationId: crypto.randomUUID() }; }) }));
  } });
  const back = destination("exceptions-detail", { enterpriseId, recordId, kind: "change_request" }), actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: "原变更申请", slot: "navigation", to: back }
  ];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原取消结果", intent: "review", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看申请及后续办理", to: back });
  else actions.push({ id: "refresh", kind: "command", label: "重读原委托状态", intent: "refresh", disabled: query.isFetching || editor.busy || editor.dirty || operation.busy,
    execute: () => query.refetch({ throwOnError: true }) },
    { id: "apply", kind: "command", label: "办理所选委托取消", intent: "confirm", emphasis: "primary", permissions: permit("exceptions:confirm"), disabled: blocked || editor.busy,
      pending: editor.busy, confirmation: "按已确认方案办理所选未执行委托取消？已接受外委仍须对方确认；外部订舱、实际货物、费用和退款继续分别办理。",
      execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (!operation.unknown && references.length > 0 && can("exceptions:read")) actions.push({ id: "refresh-current", kind: "command", label: "核当前取消结果", intent: "refresh",
    disabled: !operation.ready || status.isFetching || operation.busy || editor.busy || editor.dirty, execute: () => status.refetch({ throwOnError: true }) });
  if (!operation.unknown && orderId && can("plans:read")) actions.push({ id: "plans", kind: "navigate", label: "运输计划与重新安排", slot: "navigation",
    to: destination("transport-plans-order", { enterpriseId, orderId }) });
  const currentStatus = status.data;
  return <Form form={form} name="transport-change-commissions" layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="取消未执行委托" status={source ? exceptionState({ kind: "change_request", value: source.request }) : undefined}
      onBack={() => navigate("exceptions-detail", { enterpriseId, recordId, kind: "change_request" })} header={<CorePage<Values> actions={actions}>{null}</CorePage>}>
      <ExceptionsFeedback operation={operation} error={editor.error} />
      {operation.unknown && <Alert type="warning" title="原取消结果待核对" description="完整原命令已保留，核清前不能重新提交；待对方确认不表示取消已生效。" />}
      {operation.receipt?.commissionCancellations && (!currentStatus || Boolean(status.error)) && <ListSection title="本次原委托取消结果"><Table rowKey="commissionId" dataSource={operation.receipt.commissionCancellations}
        pagination={false} columns={[{ title: "原委托", dataIndex: "commissionId" }, { title: "结果修订", dataIndex: "resultRevision" },
          { title: "办理结果", key: "state", render: (_, value) => stateLabel(value.state) }]} />
        <Alert type="info" title="继续核对方决定和后续事项" description="本次原结果保留，外部占用、运输重排、货物和资金仍须分别核收。" /></ListSection>}
      {!operation.unknown && references.length > 0 && can("exceptions:read") && <ListSection title="原取消与当前结果">
        <QueryState loading={status.isPending} error={status.error} onRetry={() => status.refetch({ throwOnError: true })}>
          {currentStatus && <Table rowKey="commissionId" dataSource={currentStatus.rows} pagination={false} columns={[
            { title: "委托", key: "commission", render: (_, row, index) => source?.choices.find(choice => choice.source.id === row.commissionId)?.title ?? `原委托 ${index + 1}` },
            { title: "原办理", key: "original", render: (_, row) => stateLabel(row.originalState) },
            { title: "当前结果", key: "current", render: (_, row) => row.availability === "known" ? stateLabel(row.currentState!) : "待核" },
            { title: "后续事项", dataIndex: "note" },
            { title: "操作", key: "actions", render: (_, row) => <>{can("plans:read") && <Button disabled={status.isFetching || operation.busy || editor.busy}
              onClick={() => navigate("transport-plans-detail", { enterpriseId, kind: "commission", recordId: row.commissionId })}>核原委托</Button>}
              {can("plans:manage") && can("plans:read") && row.availability === "known" && row.currentState === "cancelled" && <Button
                disabled={status.isFetching || operation.busy || editor.busy} onClick={() => navigate("transport-plans-commission-edit",
                  { enterpriseId, orderId: currentStatus.orderId, recordId: row.commissionId, mode: "successor" })}>准备后继委托</Button>}</> }
          ]} />}
        </QueryState>
      </ListSection>}
      {!operation.unknown && !operation.receipt && !can("plans:read") && <Alert type="info" title="当前需要委托读取权限" />}
      {!operation.unknown && !operation.receipt && can("plans:read") && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {source && <><ExceptionFacts record={{ kind: "change_request", value: source.request }} /><ListSection title="已确认范围中的原委托">
          <Alert type="info" title="核当前状态后选择办理" description={source.reasons.join(" ")} />
          {!can("plans:confirm") && <Alert type="info" title="还须当前委托确认权限" />}
          <Form.Item name="commissions" label="本次取消范围" rules={[{ type: "array", required: true, min: 1, message: "请选择可取消的原委托" }]}>
            <CommissionSelection choices={source.choices} disabled={blocked || editor.busy} />
          </Form.Item>
          {noteField(["evidence"], "本次办理依据", blocked || editor.busy)}
        </ListSection></>}
      </QueryState>}
    </RecordDetailLayout>
  </Form>;
}

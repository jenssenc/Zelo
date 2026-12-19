/** 已接受但未执行的同批方案重新协商；原范围固定，客户重新决定后才接续旧方案，未知结果只按原命令恢复。 */
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DispositionOptionsSchema, DispositionPreparationSchema, ExceptionRecordSchema, ExceptionsReceiptLookup, ExceptionsReceiptSchema,
  isReversePickupKind, ProposeDisposition, type Disposition } from "../../src/exceptions/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { ReverseArrangementFields } from "./reverse-arrangement";
import { destination, ExceptionFacts, ExceptionsFeedback, noteField, permit, useExceptionsNavigation } from "./shared";

type Values = Record<string, unknown>;
export function supportsDispositionReplacement(value: Disposition) {
  return value.state === "accepted" && value.customerDecision?.decision === "accept" && Boolean(value.customerDecision.operationId)
    && !value.movementId && !value.occurredAt && !value.targetPositionIds.length && !value.executionEvidence && !value.counterpartyReceipt
    && !value.withdrawal && !value.supersededBy && value.kind !== "confirmed_return"
    && (!isReversePickupKind(value.kind) || Boolean(value.reverseArrangement));
}
function useReplacementOperation(enterpriseId: string, id: string) {
  const original = useRef<ReturnType<typeof ProposeDisposition.parse> | undefined>(undefined);
  return useMultimodalOriginalOperation({ module: "disposition-replacement", receipt: input => {
    const receipt = ExceptionsReceiptSchema.parse(input), command = original.current,
      proposal = receipt.records.find(value => value.kind === "disposition"), incident = receipt.records.find(value => value.kind === "incident");
    if (!command || command.supersedes?.id !== id || receipt.action !== "propose_disposition" || receipt.records.length !== 2
      || !proposal || proposal.id === id || proposal.revision !== 1 || proposal.state !== "proposed" || !incident || incident.id !== command.incidentId
      || incident.revision !== command.expectedIncidentRevision + 1 || incident.state !== "open")
      throw new Error("原新方案结果不对应本次异常版本及同批接续命令");
    return receipt;
  }, lookup: ExceptionsReceiptLookup.parse, identity: receipt => ({ id, tenantId: receipt.tenantId, enterpriseId: receipt.actorEnterpriseId }),
  recovery: { command: input => {
    const command = ProposeDisposition.parse(input); if (command.supersedes?.id !== id) throw new Error("原接续命令的方案来源不符");
    original.current = command; return command;
  }, lookup: (request, operationId, input) => {
    const command = ProposeDisposition.parse(input);
    if (command.operationId !== operationId || command.supersedes?.id !== id) throw new Error("原接续命令或操作号不符");
    return request(`/enterprises/${enterpriseId}/transport-dispositions/observe`, { method: "post", data: command, retryAuthentication: false });
  } } }, id, enterpriseId);
}
export function DispositionReplacementPage() {
  const { params } = useExceptionsNavigation(); return <ReplacementEditor key={`${params.enterpriseId}:${params.recordId}`} />;
}
function ReplacementEditor() {
  const { params, can, navigate } = useExceptionsNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const operation = useReplacementOperation(enterpriseId, recordId), prefix = `/enterprises/${enterpriseId}`;
  const query = useQuery({ queryKey: [...queryKey, "disposition-replacement", enterpriseId, recordId], enabled: can("exceptions:confirm") && operation.ready && !operation.unknown && !operation.receipt,
    meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const preparation = DispositionPreparationSchema.parse(await request(`${prefix}/transport-dispositions/${recordId}/preparation`, { signal })), previous = preparation.disposition;
      if (previous.id !== recordId || previous.enterpriseId !== enterpriseId || !supportsDispositionReplacement(previous)) throw new Error("原版本当前不能准备接续；请核原确认与实际办理结果");
      const incident = ExceptionRecordSchema.parse(await request(`${prefix}/transport-exceptions/incident/${previous.incidentId}`, { signal }));
      if (incident.kind !== "incident" || incident.value.id !== previous.incidentId || incident.value.orderId !== previous.orderId
        || incident.value.enterpriseId !== enterpriseId || incident.value.state !== "open") throw new Error("原异常已变化或不属于本合同企业");
      const ledger = DispositionOptionsSchema.parse(await request(`${prefix}/transport-incidents/${previous.incidentId}/disposition-options`, { signal }));
      if (ledger.incidentId !== incident.value.id || ledger.incidentRevision !== incident.value.revision || ledger.orderId !== previous.orderId
        || previous.lines.some(line => !ledger.positions.some(position => position.id === line.positionId))) throw new Error("原同批位置或异常修订已变化，请重新核对");
      return { preparation, incident: incident.value, ledger };
    } });
  const source = query.data, previous = source?.preparation.disposition;
  const blocked = !can("exceptions:confirm") || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt) || !source || Boolean(query.error) || query.isFetching;
  const editor = useCoreForm({ form, permissions: permit("exceptions:confirm"), disabled: blocked, onSave: values => {
    if (blocked || !source || !previous) throw new Error("请先核对原已确认方案及当前同批数量");
    const lines = previous.lines.map(line => ({ ...line, expectedRevision: source.ledger.positions.find(position => position.id === line.positionId)!.revision }));
    return operation.execute(`${prefix}/transport-dispositions`, ProposeDisposition.parse({ operationId: crypto.randomUUID(),
      incidentId: source.incident.id, expectedIncidentRevision: source.incident.revision, supersedes: { id: previous.id, revision: previous.revision },
      kind: previous.kind, lines, reason: values.reason, evidence: values.evidence, node: previous.node, reversePlanId: previous.reversePlanId,
      reverseWaybillId: previous.reverseWaybillId, ...(isReversePickupKind(previous.kind) ? {
        reverseArrangement: { ...(values.reverseArrangement as Record<string, unknown>), carrierEnterpriseId: enterpriseId }
      } : {}) }));
  } });
  useEffect(() => {
    if (!previous || editor.dirty || operation.unknown || operation.receipt) return;
    const arrangement = previous.reverseArrangement;
    form.setFieldsValue(structuredClone({ reason: undefined, evidence: undefined, reverseArrangement: arrangement ? {
      pickupSignerName: arrangement.pickupSignerName, pickupAuthorityEvidence: arrangement.pickupAuthorityEvidence,
      receiver: arrangement.receiver, fees: arrangement.fees, segments: arrangement.segments, flows: arrangement.flows
    } : undefined })); editor.markClean();
  }, [previous, form, editor.markClean, operation.unknown, operation.receipt]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: "原已确认方案",
    to: destination("exceptions-detail", { enterpriseId, kind: "disposition", recordId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原新方案结果", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "command", label: "查看新方案", execute: async () => {
    const result = operation.receipt!.records.find(value => value.kind === "disposition")!;
    navigate("exceptions-detail", { enterpriseId, kind: "disposition", recordId: result.id });
  } });
  else actions.push({ id: "refresh", kind: "command", label: "重读原范围", intent: "refresh", disabled: operation.busy || editor.busy || editor.dirty || query.isFetching,
    execute: () => query.refetch({ throwOnError: true }) }, { id: "save", kind: "command", label: "提交同批新方案", permissions: permit("exceptions:confirm"),
    disabled: blocked || editor.busy, pending: editor.busy, emphasis: "primary", confirmation: "原同批数量保持不变。客户接受新方案后才接续旧方案；拒绝新方案时旧方案继续保留。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="重新协商同批处置方案" actions={actions}><ExceptionsFeedback operation={operation} error={editor.error} />
      <Alert type="info" title="新方案须由原客户重新确认" description="保留原已确认方案、同批数量和原确认依据；接回安排、时间窗口、接收人与费用依据可重新协商。" />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{source && previous && <>
        <ExceptionFacts record={{ kind: "disposition", value: previous }} lines={source.preparation.lines} />
        {isReversePickupKind(previous.kind) && <ReverseArrangementFields form={form} positions={source.ledger.positions} fixedLines={previous.lines} disabled={blocked || editor.busy} retained={previous.kind === "reverse_uncollected"} />}
        <ListSection title="本次重新协商依据">{noteField(["reason"], "重新协商理由", blocked || editor.busy)}{noteField(["evidence"], "本次方案依据", blocked || editor.busy)}</ListSection>
      </>}</QueryState>
    </CorePage>
  </Form>;
}

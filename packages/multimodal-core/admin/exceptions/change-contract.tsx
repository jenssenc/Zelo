/** 责任企业实施已确认的原合同调整；保存完整原命令，未知结果只能核原号。 */
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { ExceptionsReceiptLookup, ExceptionsReceiptSchema } from "../../src/exceptions/contracts";
import { ApplyTransportChangeContract, TransportChangeContractPreparation } from "../../src/exceptions/change-contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { destination, ExceptionFacts, ExceptionsFeedback, exceptionReceiptPath, exceptionState, noteField, permit, useExceptionsNavigation } from "./shared";

type Values = { evidence: string };
function useContractAdjustmentOperation(enterpriseId: string, id: string) {
  const original = useRef<ReturnType<typeof ApplyTransportChangeContract.parse> | undefined>(undefined);
  const operation = useMultimodalOriginalOperation({ module: "change-contract-apply", receipt: input => {
    const receipt = ExceptionsReceiptSchema.parse(input), command = original.current, result = receipt.contractAdjustment, record = receipt.records[0];
    if (!command || receipt.action !== "apply_change_contract" || receipt.records.length !== 1 || record.kind !== "change_request" || record.id !== id
      || record.revision !== command.expectedRevision + 1 || !result || result.orderId !== receipt.orderId || result.requestId !== id
      || result.requestRevision !== command.expectedRevision || result.orderRevision !== command.expectedOrderRevision + 1 || result.agreementHash !== command.expectedAgreementHash)
      throw new Error("原合同调整收据不对应本次确认方案与原合同版本");
    return receipt;
  }, lookup: ExceptionsReceiptLookup.parse, identity: receipt => ({ id, tenantId: receipt.tenantId, enterpriseId: receipt.actorEnterpriseId }),
  recovery: { command: input => { const command = ApplyTransportChangeContract.parse(input); original.current = command; return command; },
    lookup: (request, operationId) => request(exceptionReceiptPath(enterpriseId, operationId), { retryAuthentication: false }) } }, id, enterpriseId);
  return { ...operation, original: original.current };
}
export function ChangeContractPage() { const { params } = useExceptionsNavigation(); return <ContractAdjustmentEditor key={`${params.enterpriseId}:${params.recordId}`} />; }
function ContractAdjustmentEditor() {
  const { params, can, navigate } = useExceptionsNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const operation = useContractAdjustmentOperation(enterpriseId, recordId), prefix = `/enterprises/${enterpriseId}/transport-change-requests/${recordId}`;
  const query = useQuery({ queryKey: [...queryKey, "change-contract-preparation", enterpriseId, recordId], enabled: operation.ready && !operation.unknown && !operation.receipt,
    meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const value = TransportChangeContractPreparation.parse(await request(`${prefix}/contract-preparation`, { signal }));
      if (value.request.id !== recordId || value.request.enterpriseId !== enterpriseId || value.request.operatorEnterpriseId !== enterpriseId
        || value.current.orderId !== value.request.orderId || value.request.agreement?.customerDecision?.decision !== "accept") throw new Error("原已确认方案及合同范围不符");
      return value;
    } });
  const source = query.data, agreement = source?.request.agreement, blocked = !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt)
    || !can("exceptions:confirm") || !can("orders:manage") || !source || Boolean(query.error) || query.isFetching || source.availability !== "available"
    || !source.basisAccepted;
  const returned = source?.businessEffect === "terminate_returned_delivery_obligation" || Boolean(operation.receipt?.contractAdjustment?.returnedDelivery);
  const editor = useCoreForm({ form, permissions: permit("exceptions:confirm"), disabled: blocked, onSave: values => {
    if (blocked || !source || !agreement) throw new Error("须先核对当前已确认方案、原合同版本及实施接点");
    return operation.execute(`${prefix}/contract-apply`, ApplyTransportChangeContract.parse({ operationId: crypto.randomUUID(), expectedRevision: source.request.revision,
      expectedOrderRevision: source.current.orderRevision, expectedAgreementHash: agreement.previewHash, evidence: values.evidence }));
  } });
  const back = destination("exceptions-detail", { enterpriseId, recordId, kind: "change_request" }), actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", slot: "navigation", label: "原变更申请", to: back }
  ];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原调整结果", intent: "review", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看申请及后续办理", to: back });
  else actions.push({ id: "refresh", kind: "command", label: "重读当前合同影响", intent: "refresh", disabled: query.isFetching || editor.busy || editor.dirty || operation.busy,
    execute: () => query.refetch({ throwOnError: true }) },
    { id: "apply", kind: "command", label: returned ? "实施本批交付终止" : "实施本次未履行减量", intent: "confirm", emphasis: "primary", permissions: permit("exceptions:confirm"), disabled: blocked || editor.busy,
      pending: editor.busy, confirmation: returned ? "按双方已确认的方案，终止原实退批次尚未履行的交付？已实收、已完成运输和费用依据保留。"
        : "按货主已确认的逐行方案减少未履行义务？已实收责任、原签约量和旧账票保留；本动作不释放运输资源、不移动货物、不退款，后续事项仍须分别办理。",
      execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  const released = operation.receipt?.contractAdjustment?.releasedShare ?? agreement?.contractExecution?.releasedShare;
  if (released && !operation.unknown) actions.push({ id: "released-project", kind: "navigate", label: "查看原项目后继安排", permissions: permit("plans:read"),
    disabled: operation.busy || editor.busy || editor.dirty, to: destination("transport-project-plans", { enterpriseId, projectId: released.projectId }) });
  return <Form form={form} name="transport-change-contract" layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={returned ? "实施本批交付终止" : "实施原合同调整"} status={source ? exceptionState({ kind: "change_request", value: source.request }) : undefined}
      onBack={() => navigate("exceptions-detail", { enterpriseId, recordId, kind: "change_request" })} header={<CorePage<Values> actions={actions}>{null}</CorePage>}>
      <ExceptionsFeedback operation={operation} error={editor.error} />
      {operation.unknown && operation.original && <ListSection title="待核对的原调整"><RecordFacts items={[
        { key: "order", label: "原合同修订", value: operation.original.expectedOrderRevision }, { key: "request", label: "已确认方案修订", value: operation.original.expectedRevision },
        { key: "evidence", label: "原办理依据", value: operation.original.evidence, wide: true }
      ]} /></ListSection>}
      {operation.receipt?.contractAdjustment && <ListSection title="已形成原合同调整"><Alert type="info" title={returned ? "本批未履行交付已终止" : "未履行义务已按本方案调整"}
        description={returned ? "原实收和已完成运输仍可查；其他批次、费用及资金状态分别核对。" : "继续核后续运输、实物及资金事项；本结果不表示整单完成。"} />
        <RecordFacts items={[{ key: "revision", label: "原合同结果修订", value: operation.receipt.contractAdjustment.orderRevision },
          ...(released ? [{ key: "released", label: "未执行份额重订", value: "原项目已形成重订份额；货主沿原份额重询价，新成交后逐方确认共同计划后继，货物不重新首接。", wide: true }] : [])]} /></ListSection>}
      {!operation.unknown && !operation.receipt && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {source && agreement && <><ExceptionFacts record={{ kind: "change_request", value: source.request }} />

          {source.current.waybills.length > 0 && can("waybills:read") && <ListSection title="本次影响涉及的原运单">
            <Alert type="info" title="沿原运单核对实际运输" description={returned ? "原发运及退运仍是已发生运输；本次只生效已确认的未完成交付。"
              : "已装未发须先真实卸回，再取消原运单并核对预留和运力释放；实际发到继续沿异常处置。返回后重读当前合同影响，运输处置不替代双方确认或合同减量。"} />
            <Table rowKey="id" dataSource={source.current.waybills} pagination={false} columns={[
              { title: "原运单", dataIndex: "number" }, { title: "修订", dataIndex: "revision" }, { title: "状态", dataIndex: "state" },
              { title: "操作", key: "actions", render: (_, row) => <Button disabled={query.isFetching || operation.busy || operation.unknown || editor.busy || editor.dirty}
                onClick={() => navigate("waybills-detail", { enterpriseId, kind: "waybill", recordId: row.id })}>核对原运单处置</Button> }
            ]} />
          </ListSection>}
          <ListSection title="本次合同调整"><Alert type={source.availability === "available" ? "info" : "warning"}
            title={source.availability === "available" ? returned ? "仅终止已实退的本批未履行交付" : "仅实施已确认的未履行量"
              : source.availability === "already_applied" ? "本方案已有原调整结果" : "当前实施条件尚未齐备"}
            description={source.reasons.join(" ")} />
            {agreement.obligations.length > 0 && <Table rowKey="lineId" dataSource={agreement.obligations} pagination={false} columns={[
              { title: "货物", dataIndex: "title" }, { title: "单位", dataIndex: "unit" }, { title: "调整前有效量", dataIndex: "currentContracted" },
              { title: "已实收", dataIndex: "alreadyReceived" }, { title: "调整后义务", dataIndex: "remainingContracted" }
            ]} />}
            {!can("orders:manage") && <Alert type="info" title="实施还须当前原订单办理权限" />}
            {noteField(["evidence"], "本次正式实施依据", blocked || editor.busy)}
          </ListSection>
        </>}
      </QueryState>}
    </RecordDetailLayout>
  </Form>;
}

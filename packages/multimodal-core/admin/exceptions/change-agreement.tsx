/** 原合同企业核对并提出变更方案；完整命令沿原持久操作恢复，未知时不重提，Form回车不发布方案。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { ExceptionsReceiptLookup, ExceptionsReceiptSchema } from "../../src/exceptions/contracts";
import { OfferTransportChangeAgreement, PreviewTransportChangeAgreement, TransportChangeAgreementPreparation, TransportChangeAgreementPreview } from "../../src/exceptions/change-contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { destination, ExceptionFacts, ExceptionsFeedback, exceptionReceiptPath, exceptionState, noteField, permit, quantityField, useExceptionsNavigation } from "./shared";

type Values = { costBasis: string; implementationBasis: string; noExternalCommitmentsEvidence?: string; evidence: string; remainingObligations: { remainingContracted: string }[] };
function useAgreementOfferOperation(enterpriseId: string, id: string) {
  const original = useRef<ReturnType<typeof OfferTransportChangeAgreement.parse> | undefined>(undefined);
  const operation = useMultimodalOriginalOperation({ module: "change-agreement-offer", receipt: input => {
    const receipt = ExceptionsReceiptSchema.parse(input), command = original.current, record = receipt.records.find(value => value.kind === "change_request" && value.id === id);
    if (!command || receipt.action !== "offer_change_agreement" || !record || record.revision !== command.expectedRevision + 1 || record.state !== "agreement_offered")
      throw new Error("原变更方案收据不对应本次准确申请版本");
    return receipt;
  }, lookup: ExceptionsReceiptLookup.parse, identity: receipt => ({ id, tenantId: receipt.tenantId, enterpriseId: receipt.actorEnterpriseId }),
  recovery: { command: input => { const command = OfferTransportChangeAgreement.parse(input); original.current = command; return command; },
    lookup: (request, operationId) => request(exceptionReceiptPath(enterpriseId, operationId), { retryAuthentication: false }) } }, id, enterpriseId);
  return { ...operation, original: original.current };
}
export function ChangeAgreementPage() { const { params } = useExceptionsNavigation(); return <AgreementEditor key={`${params.enterpriseId}:${params.recordId}`} />; }
function AgreementEditor() {
  const { params, can, navigate } = useExceptionsNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const operation = useAgreementOfferOperation(enterpriseId, recordId), [preview, setPreview] = useState<TransportChangeAgreementPreview>(),
    [previewBusy, setPreviewBusy] = useState(false), [previewError, setPreviewError] = useState<unknown>();
  const prefix = `/enterprises/${enterpriseId}/transport-change-requests/${recordId}`;
  const query = useQuery({ queryKey: [...queryKey, "change-agreement", enterpriseId, recordId], enabled: operation.ready && !operation.unknown && !operation.receipt,
    meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const value = TransportChangeAgreementPreparation.parse(await request(`${prefix}/agreement-preparation`, { signal }));
      if (value.request.id !== recordId || value.request.enterpriseId !== enterpriseId || value.request.operatorEnterpriseId !== enterpriseId
        || value.current.orderId !== value.request.orderId) throw new Error("本次方案不属于原合同责任企业及准确申请"); return value;
    } });
  const source = query.data, quantityChange = source && ["cancel", "cargo"].includes(source.request.proposal.kind),
    lines = quantityChange ? source.current.cargo.filter(line => source.request.proposal.lineIds.includes(line.lineId)) : [];
  const blocked = !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt) || !can("exceptions:confirm") || !source || Boolean(query.error) || query.isFetching || previewBusy;
  const editor = useCoreForm({ form, permissions: permit("exceptions:confirm"), disabled: blocked || !preview, onSave: () => {
    if (blocked || !preview || !source || preview.requestId !== recordId || preview.requestRevision !== source.request.revision) throw new Error("请先核对本版本方案与原操作");
    return operation.execute(`${prefix}/agreement-offer`, OfferTransportChangeAgreement.parse({ operationId: crypto.randomUUID(), expectedRevision: preview.requestRevision,
      remainingObligations: preview.obligations.map(({ lineId, remainingContracted }) => ({ lineId, remainingContracted })), costBasis: preview.costBasis,
      implementationBasis: preview.implementationBasis, evidence: preview.evidence, expectedPreviewHash: preview.previewHash,
      ...(preview.noExternalCommitmentsEvidence ? { noExternalCommitmentsEvidence: preview.noExternalCommitmentsEvidence } : {}) }));
  } });
  useEffect(() => {
    if (!source || editor.dirty || operation.unknown || operation.receipt) return;
    form.setFieldsValue({ costBasis: source.request.agreement?.costBasis, implementationBasis: source.request.agreement?.implementationBasis,
      noExternalCommitmentsEvidence: source.request.agreement?.noExternalCommitmentsEvidence,
      evidence: undefined, remainingObligations: (quantityChange ? source.current.cargo.filter(line => source.request.proposal.lineIds.includes(line.lineId)) : []).map(line => ({
        remainingContracted: source.request.agreement?.obligations.find(value => value.lineId === line.lineId)?.remainingContracted
          ?? source.request.proposal.requestedCargo.find(value => value.lineId === line.lineId)?.quantity ?? line.contracted })) });
    editor.markClean();
  }, [source, form, editor.markClean, operation.unknown, operation.receipt, quantityChange]);
  const back = destination("exceptions-detail", { enterpriseId, recordId, kind: "change_request" }), actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", slot: "navigation", label: "原变更申请", to: back }
  ];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原方案结果", intent: "review", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看申请当前版本", to: back });
  else actions.push({ id: "refresh", kind: "command", label: "重读当前影响", intent: "refresh", disabled: blocked || editor.busy || editor.dirty,
    execute: async () => { const value = await query.refetch({ throwOnError: true }); setPreview(undefined); return value; } },
    { id: "preview", kind: "command", label: "核对本方案", intent: "review", disabled: blocked || editor.busy, pending: previewBusy,
      execute: async () => {
        const values = await form.validateFields(); if (!source) throw new Error("原申请影响未取得"); setPreview(undefined); setPreviewError(undefined); setPreviewBusy(true);
        try {
          const command = PreviewTransportChangeAgreement.parse({ expectedRevision: source.request.revision, costBasis: values.costBasis,
            implementationBasis: values.implementationBasis, evidence: values.evidence,
            ...(values.noExternalCommitmentsEvidence?.trim() ? { noExternalCommitmentsEvidence: values.noExternalCommitmentsEvidence.trim() } : {}),
            remainingObligations: lines.map((line, index) => ({ lineId: line.lineId, remainingContracted: values.remainingObligations?.[index]?.remainingContracted })) }),
            result = TransportChangeAgreementPreview.parse(await request(`${prefix}/agreement-preview`, { method: "post", data: command, retryAuthentication: false }));
          if (result.requestId !== recordId || result.requestRevision !== source.request.revision || result.impact.orderId !== source.request.orderId) throw new Error("原方案预览范围已变化");
          setPreview(result); return result;
        } catch (error) { setPreviewError(error); throw error; } finally { setPreviewBusy(false); }
      } },
    { id: "offer", kind: "command", intent: "confirm", emphasis: "primary", label: "向货主提出本方案", permissions: permit("exceptions:confirm"),
      disabled: blocked || editor.busy || !preview, pending: editor.busy,
      confirmation: source?.current.uncollectedReturn ? "向原货主提出终止本批尚未完成的交付？已发生运输及费用保留，本次仅提出待确认方案。"
        : "向原货主提出所示范围、拟剩余合同量、费用依据及后续安排？本次仅保存方案待确认，合同、货物、资源和退款均另行办理。",
      execute: async () => { const value = await editor.submit(await form.validateFields()); editor.markClean(); return value; } });
  const disabled = blocked || editor.busy;
  return <Form form={form} name="transport-change-agreement" layout="vertical" onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); setPreview(undefined); setPreviewError(undefined); }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy || previewBusy} />
    <RecordDetailLayout title="提出变更方案" status={source ? exceptionState({ kind: "change_request", value: source.request }) : undefined}
      onBack={() => navigate("exceptions-detail", { enterpriseId, recordId, kind: "change_request" })} header={<CorePage<Values> actions={actions}>{null}</CorePage>}>
      <ExceptionsFeedback operation={operation} error={editor.error || previewError} />
      {operation.unknown && operation.original && <ListSection title="原方案命令"><RecordFacts items={[
        { key: "revision", label: "原申请修订", value: operation.original.expectedRevision }, { key: "cost", label: "原费用依据", value: operation.original.costBasis, wide: true },
        { key: "next", label: "原后续安排", value: operation.original.implementationBasis, wide: true },
        ...(operation.original.noExternalCommitmentsEvidence ? [{ key: "external", label: "原外部订约核查依据", value: operation.original.noExternalCommitmentsEvidence, wide: true }] : [])
      ]} /></ListSection>}
      {!operation.unknown && !operation.receipt && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {source && <><ExceptionFacts record={{ kind: "change_request", value: source.request }} />
          <ListSection title="本次方案"><Alert type="info" title="方案确认与原合同实施分开" description="已实收和已履行责任保留；原合同调整、外部取消、货物处置与费用办理仍须各自形成原结果。" />
            {quantityChange && <Form.List name="remainingObligations">{fields => <>{fields.map(field => <FormSection key={field.key} title={lines[field.name]?.title ?? "本范围货物"}>
              <RecordFacts items={[{ key: "original", label: "当前约定量", value: `${lines[field.name]?.contracted} ${lines[field.name]?.unit}` },
                { key: "received", label: "已实收量", value: `${lines[field.name]?.received} ${lines[field.name]?.unit}` }]} />
              {quantityField([field.name, "remainingContracted"], "拟变更后约定量（含已实收量）", disabled)}
            </FormSection>)}</>}</Form.List>}
            {noteField(["costBasis"], "原费用条款、实际证据及待核项", disabled)}{noteField(["implementationBasis"], "后续计划、货物去向及责任安排", disabled)}
            {quantityChange && source.current.projectId && <>
              {noteField(["noExternalCommitmentsEvidence"], "本合同无已订外部资源的核查依据", disabled, false)}
              <Alert type="info" title="只释放双方确认减少的未履行量" description="多直接合同只释放未接量。已装未发的本企业公路首段，先实际卸回、取消原运单并核预留和运力释放，再提交减量。已发运、已交接或有未决占用时，先核实际处置。" />
            </>}
            {noteField(["evidence"], "本企业提出方案的真实依据", disabled)}
          </ListSection>
          {preview && <ListSection title="待提出的准确方案"><RecordFacts items={[{ key: "cost", label: "费用依据", value: preview.costBasis, wide: true },
            { key: "next", label: "实施安排", value: preview.implementationBasis, wide: true },
            ...(preview.noExternalCommitmentsEvidence ? [{ key: "external", label: "外部订约核查依据", value: preview.noExternalCommitmentsEvidence, wide: true }] : [])]} />
            {preview.obligations.length > 0 && <Table rowKey="lineId" dataSource={preview.obligations} pagination={false} columns={[
              { title: "货物", dataIndex: "title" }, { title: "单位", dataIndex: "unit" }, { title: "原约定", dataIndex: "currentContracted" },
              { title: "已实收", dataIndex: "alreadyReceived" }, { title: "拟变更后约定", dataIndex: "remainingContracted" }
            ]} />}
          </ListSection>}
        </>}
      </QueryState>}
    </RecordDetailLayout>
  </Form>;
}

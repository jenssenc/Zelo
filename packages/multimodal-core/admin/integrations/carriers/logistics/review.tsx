/** 原操作查询与差异受理沿公共表单及未知收据恢复；不执行外部请求或重新办理运输。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, FormSection, RecordDetailLayout, SaveButton } from "@rental-os/platform-admin/ui";
import { Id } from "../../../../src/enterprise-contracts";
import { CommunicationReceipt, CommunicationReceiptLookup } from "../../../../src/communications/contracts";
import { ExchangeIntake, ExchangePage, ExchangeQuery, ExchangeReview, ExchangeReviewRequest, LogisticsOriginal, LogisticsOriginalQuery, LogisticsResultRequest,
  type LogisticsAnchor } from "../../../../src/integrations/carrier-logistics/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../../../transport-resources/operation";
import { confirmedLogisticsRead, currentLogisticsAllows, destination, familyLabels, LogisticsAnchorSelect, LogisticsBusinessResultView, logisticsPath, LogisticsRecords, permit, useCarrierNavigation, useLogisticsCatalog } from "./shared";
import { CarrierOutboundPanel } from "./outbound";
export function CarrierLogisticsReviewPage() {
  const { params } = useCarrierNavigation(), { queryKey } = useCoreRequest();
  return <Page key={JSON.stringify([params, queryKey])} enterpriseId={Id.parse(params.enterpriseId)} connectionId={Id.parse(params.connectionId)}
    originalOperationId={params.operationId === undefined ? undefined : Id.parse(params.operationId)} />;
}
export function CarrierLogisticsReviewPanel(props: { enterpriseId: string; connectionId: string; anchor?: LogisticsAnchor; originalOperationId?: string }) {
  const { queryKey } = useCoreRequest(); return <Page key={JSON.stringify([queryKey, props])} {...props} />;
}
function Page({ enterpriseId, connectionId, anchor, originalOperationId }: { enterpriseId: string; connectionId: string; anchor?: LogisticsAnchor; originalOperationId?: string }) {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = useCarrierNavigation(), catalog = useLogisticsCatalog(enterpriseId, connectionId), [form] = Form.useForm(),
    [originalInput, setOriginalInput] = useState<ReturnType<typeof LogisticsResultRequest.parse>>(), [exchangeInput, setExchangeInput] = useState<ReturnType<typeof ExchangeQuery.parse>>(),
    [reviewInput, setReviewInput] = useState<ReturnType<typeof ExchangeReviewRequest.parse>>();
  const current = catalog.error ? undefined : catalog.data, fields = current?.capabilities.find(value => value.operation === "logistics.result.read")?.fields;
  const original = useQuery({ queryKey: [...queryKey, "carrier-logistics-original", enterpriseId, connectionId, originalInput], enabled: Boolean(originalInput), retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = LogisticsOriginal.parse(await request(`${logisticsPath(enterpriseId, connectionId)}/original`, { method: "post", data: originalInput, signal }));
    if (result.operationId !== originalInput?.query.operationId) throw new Error("返回的收据不是本次查询的原操作");
    return result;
  } });
  const confirmedCatalog = confirmedLogisticsRead(catalog);
  const outboundReadAllowed = Boolean(confirmedCatalog && can("carrier-integrations:read")
    && confirmedCatalog.capabilities.some(value => value.operation === "logistics.result.read" && value.fields.includes("result")));
  const originalAllowed = originalInput && currentLogisticsAllows(confirmedCatalog, "logistics.result.read", originalInput);
  const originalData = originalAllowed ? confirmedLogisticsRead(original) : undefined;
  const exchanges = useQuery({ queryKey: [...queryKey, "carrier-logistics-exchanges", enterpriseId, connectionId, exchangeInput], enabled: Boolean(exchangeInput), retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    ExchangePage.parse(await request(`${logisticsPath(enterpriseId, connectionId)}/exchanges`, { method: "post", data: exchangeInput, signal })) });
  const exchangeData = confirmedLogisticsRead(exchanges);
  const review = useQuery({ queryKey: [...queryKey, "carrier-logistics-review", enterpriseId, connectionId, reviewInput], enabled: Boolean(reviewInput), retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    ExchangeReview.parse(await request(`${logisticsPath(enterpriseId, connectionId)}/review`, { method: "post", data: reviewInput, signal })) });
  const operation = useMultimodalOriginalOperation({ module: `carrier-logistics-intake:${connectionId}`, receipt: CommunicationReceipt.parse, lookup: CommunicationReceiptLookup.parse,
    identity: value => ({ id: value.communications.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, undefined, enterpriseId);
  const reviewData = confirmedLogisticsRead(review), checked = reviewData && current && current.revision === reviewInput?.connectionRevision ? reviewData : undefined;
  const busy = catalog.isFetching || original.isFetching || exchanges.isFetching || review.isFetching || operation.busy;
  const editor = useCoreForm({ form, permissions: permit("carrier-integrations:operate"), disabled: busy || !checked || checked.intake !== "available" || operation.unknown || !operation.ready || Boolean(operation.receipt),
    onSave: async (values: Record<string, unknown>) => {
      if (!checked || !reviewInput || !current || current.revision !== reviewInput.connectionRevision) throw new Error("先核清当前原交换结果");
      const body = ExchangeIntake.parse({ ...reviewInput, operationId: crypto.randomUUID(), evidenceDigest: checked.evidenceDigest, note: values.note });
      return operation.execute(`${logisticsPath(enterpriseId, connectionId)}/intake`, body);
    } });
  const queryBasis = async () => {
    if (!current || !fields || busy) throw new Error("原连接结果能力未获权");
    const values = await form.validateFields(["anchor", "family", "operationId"]);
    return LogisticsOriginalQuery.parse({ anchor: values.anchor, family: values.family, operationId: values.operationId, offset: 0, limit: 99 });
  };
  const actions = [
    { id: "back", kind: "navigate" as const, label: "运输查询", slot: "navigation" as const, to: destination("carrier-logistics", { enterpriseId, connectionId }) },
    { id: "original", kind: "command" as const, label: "查询原操作", disabled: busy || !fields || operation.unknown || editor.dirty, execute: async () => {
      const query = await queryBasis(), next = { connectionRevision: current!.revision, fields: fields!, query }; setReviewInput(undefined);
      if (JSON.stringify(next) === JSON.stringify(originalInput)) await original.refetch({ throwOnError: true }); else setOriginalInput(next);
    } },
    { id: "exchange", kind: "command" as const, label: "读取原交换历史", disabled: busy || !fields || operation.unknown || editor.dirty, execute: async () => {
      const values = await form.validateFields(["anchor"]), next = ExchangeQuery.parse({ anchor: values.anchor, limit: 20 });
      if (JSON.stringify(next) === JSON.stringify(exchangeInput)) await exchanges.refetch({ throwOnError: true }); else setExchangeInput(next);
    } }
  ];
  return <><Form form={form} layout="vertical" initialValues={{ anchor, family: originalOperationId ? undefined : "waybills", operationId: originalOperationId }} onFinish={editor.formProps.onFinish} onValuesChange={(changed, all) => {
    if ("note" in changed) editor.formProps.onValuesChange?.(changed, all);
    else { setOriginalInput(undefined); setReviewInput(undefined); setExchangeInput(undefined); editor.markClean(); }
  }}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={operation.busy || editor.busy} />
    <RecordDetailLayout title="承运接口原号核对" onBack={() => navigate("carrier-logistics", { enterpriseId, connectionId })} header={<CorePage title="承运接口原号核对" actions={actions}>{null}</CorePage>}>
      <QueryState loading={catalog.isPending || catalog.isFetching} error={catalog.error} onRetry={() => catalog.refetch({ throwOnError: true })}>{current && <p>当前连接版本 {current.revision} · {fields ? "已获原结果读取能力" : "原结果能力未配置"}</p>}</QueryState>
      {originalOperationId && <Alert type="info" title="已带入原操作号" description="请选择此原操作实际所属的业务，以及准确的原合同或受托段后查询。原号不会自动授予读取范围，也不会重新办理或发送。" />}
      <FormSection title="原业务范围"><Form.Item name="anchor" label="原合同或受托段" rules={[{ required: true }]}><LogisticsAnchorSelect enterpriseId={enterpriseId} connectionId={connectionId} disabled={busy || operation.unknown || editor.dirty} /></Form.Item>
        <Form.Item name="family" label="原操作所属业务" rules={[{ required: true }]}><Select disabled={busy || operation.unknown || editor.dirty} options={Object.entries(familyLabels).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Form.Item name="operationId" label="原操作号" rules={[{ required: true }]}><Input disabled={busy || operation.unknown || editor.dirty} /></Form.Item>
      </FormSection>
      {originalInput && confirmedCatalog && !originalAllowed && <Alert type="warning" title="连接版本或原结果读取范围已变化" description="保留原操作号，请按当前连接重新查询。" />}
      {originalInput && <QueryState loading={original.isPending || original.isFetching} error={original.error} onRetry={() => original.refetch({ throwOnError: true })}>{originalData && <>
        <Alert type={originalData.status === "recorded" ? "info" : "warning"} title={originalData.status === "recorded" ? "已找到原办理收据" : "尚未取得原结果"}
          description={`原操作 ${originalData.operationId} · 动作 ${originalData.action ?? "未知"} · 时间 ${originalData.recordedAt ?? "未知"}。此动作已记录不等于整单运输完成；不要换号重做。`} />
        <LogisticsRecords rows={originalData.rows} originalTransport={!busy && !operation.unknown && !editor.dirty
          && originalData.status === "recorded" ? { enterpriseId, anchor: originalInput.query.anchor } : undefined} />
        <Button disabled={busy || originalData.nextOffset === null} onClick={() => {
          const offset = originalData.nextOffset;
          if (offset !== null) setOriginalInput(value => value && ({ ...value, query: { ...value.query, offset } }));
        }}>继续读取原结果</Button>
      </>}</QueryState>}
      {exchangeInput && <QueryState loading={exchanges.isPending || exchanges.isFetching} error={exchanges.error} onRetry={() => exchanges.refetch({ throwOnError: true })}>{exchangeData && <FormSection title="原交换历史">
        <p>截止 {exchangeData.cutoffAt} · {exchangeData.complete ? "已到当前持久历史末页" : "仍有后续原记录"}；技术收到不代表业务接受。</p>
        {exchangeData.rows.map(row => <p key={row.id}>{row.operationId} · {row.disposition} · {row.reason ?? "无原差异码"} · {row.receivedAt}
          <ActionButton label="核对原收据" variant="secondary" disabled={busy || operation.unknown || editor.dirty || !fields} onAction={async () => {
            if (operation.receipt) operation.prepareNext();
            form.setFieldValue("note", undefined);
            form.setFieldValue("operationId", row.operationId); const query = await queryBasis();
            setReviewInput(ExchangeReviewRequest.parse({ connectionRevision: current!.revision, anchor: query.anchor, exchangeOperationId: row.operationId, expectedDigest: row.digest, original: query }));
            editor.markClean();
          }} /></p>)}
        <Button disabled={busy || !exchangeData.next || editor.dirty || operation.unknown} onClick={() => setExchangeInput(value => value && ({ ...value, after: exchangeData.next!, cutoffAt: exchangeData.cutoffAt }))}>下一页交换历史</Button>
      </FormSection>}</QueryState>}
      {reviewInput && <QueryState loading={review.isPending || review.isFetching} error={review.error} onRetry={() => review.refetch({ throwOnError: true })}>{checked && <FormSection title="历史差异核对">
        <Alert type={checked.comparison === "consistent" ? "info" : "warning"} title={checked.comparison === "consistent" ? "本次可见原结果相符" : checked.comparison === "different" ? "原结果存在待核差异" : "尚不能完成比较"}
          description={[checked.reasons.join("；"), `${checked.closure === "ready" ? "交换关闭依据已核齐，工单仍须原客服核准" : "交换关闭依据待核"}：${checked.closureReasons.join("；")}`].filter(Boolean).join("。")} />
        <LogisticsBusinessResultView label="原交换业务结果" value={checked.businessResult} />
        <LogisticsRecords rows={checked.original.rows} />
        {checked.intake === "not_connected" && <Alert type="info" title="当前范围暂不能受理" description="请由具备原业务和客服权限的责任企业办理。" />}
        <Form.Item name="note" label="本次核对说明" rules={[{ required: true }]}><Input.TextArea maxLength={1000} disabled={busy || editor.busy || operation.unknown || checked.intake !== "available" || Boolean(operation.receipt)} /></Form.Item>
        {checked.intake === "available" && can("carrier-integrations:operate") && can("support:create") && can("support:read") && !operation.receipt && !operation.unknown && <SaveButton label="交原客服受理" form={form} disabled={busy || editor.busy || !operation.ready} onSave={editor.submit} />}
      </FormSection>}</QueryState>}
      {operation.unknown && <><Alert type="warning" title="原受理结果待核" description={`保留原操作 ${operation.operationId}，只能查原收据。`} /><ActionButton label="核对原受理" disabled={operation.busy} onAction={async () => { await operation.reconcile(); editor.markClean(); }} /></>}
      {Boolean(editor.error || operation.failure) && <Alert type="error" title="办理未完成" description={transportOperationFailure(editor.error || operation.failure)} />}
      {operation.receipt && <><Alert type="success" title="原客服已受理" description={`原工单 ${operation.receipt.communications.id}；接口差异仍待核。`} /><Button onClick={() => navigate("support-detail", { recordId: operation.receipt!.communications.id })}>打开原工单</Button></>}
    </RecordDetailLayout>
  </Form>{current && fields?.includes("result") && !operation.unknown && !editor.dirty && <>
    <CarrierOutboundPanel key={`events:${connectionId}:${current.revision}`} enterpriseId={enterpriseId} connectionId={connectionId} revision={current.revision} anchor={anchor} readAllowed={outboundReadAllowed} />
    <CarrierOutboundPanel key={`commands:${connectionId}:${current.revision}`} mode="commands" enterpriseId={enterpriseId} connectionId={connectionId} revision={current.revision} anchor={anchor} readAllowed={outboundReadAllowed} />
  </>}</>;
}

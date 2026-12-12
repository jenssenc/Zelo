/** 原纸签异体核验页；确认只消费所示版本，未知结果保留完整原命令并只读观察，Form回车不执行业务。 */
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { DeliveryProxyObservation, DeliveryProxyVerificationPreview, ExceptionsReceiptSchema, VerifyDeliveryProxy } from "../../src/exceptions/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { destination, ExceptionFacts, ExceptionsFeedback, exceptionState, noteField, permit, useExceptionsNavigation } from "./shared";

type Values = Record<string, unknown>;
function useProxyVerificationOperation(enterpriseId: string, id: string) {
  const original = useRef<ReturnType<typeof VerifyDeliveryProxy.parse> | undefined>(undefined);
  const operation = useMultimodalOriginalOperation({ module: "delivery-proxy-verification", receipt: input => {
    const receipt = ExceptionsReceiptSchema.parse(input), command = original.current, delivery = receipt.records.find(value => value.kind === "delivery" && value.id === id);
    if (!command || receipt.action !== "verify_delivery_proxy" || !delivery || delivery.revision !== command.expectedRevision + 1
      || delivery.state !== (command.decision === "verify" ? "confirmed" : "proxy_disputed")) throw new Error("原纸签核验收据与本次完整命令不符");
    return receipt;
  }, lookup: input => {
    const observation = DeliveryProxyObservation.parse(input); return observation.status === "unknown" ? { status: "unavailable" } as const : observation;
  }, identity: receipt => ({ id, tenantId: receipt.tenantId, enterpriseId: receipt.actorEnterpriseId }),
  recovery: { command: input => { const command = VerifyDeliveryProxy.parse(input); original.current = command; return command; },
    lookup: (request, operationId, input) => {
      const command = VerifyDeliveryProxy.parse(input);
      if (command.operationId !== operationId) throw new Error("原纸签核验号与恢复命令不符");
      return request(`/enterprises/${enterpriseId}/transport-deliveries/${id}/proxy-verification/observe`, { method: "post", data: command, retryAuthentication: false });
    } } }, id, enterpriseId);
  return { ...operation, original: original.current };
}
export function DeliveryProxyVerificationPage() {
  const { params } = useExceptionsNavigation();
  return <ProxyVerification key={`${params.enterpriseId}:${params.recordId}`} />;
}
function ProxyVerification() {
  const { params, can, navigate } = useExceptionsNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const operation = useProxyVerificationOperation(enterpriseId, recordId), decision = Form.useWatch("decision", form) ?? "verify";
  const query = useQuery({ queryKey: [...queryKey, "delivery-proxy-verification", enterpriseId, recordId], enabled: operation.ready && !operation.unknown && !operation.receipt,
    meta: { liveRefresh: false }, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, queryFn: async ({ signal }) => {
      const preview = DeliveryProxyVerificationPreview.parse(await request(`/enterprises/${enterpriseId}/transport-deliveries/${recordId}/proxy-verification`, { signal }));
      if (preview.delivery.id !== recordId || preview.delivery.enterpriseId !== enterpriseId) throw new Error("原代录批次与本次合同企业不符"); return preview;
    } });
  const blocked = !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt) || !can("exceptions:confirm") || !query.data || Boolean(query.error)
    || query.isFetching || decision === "verify" && (!query.data.authorities.length || query.data.document.status !== "available");
  const editor = useCoreForm({ form, permissions: permit("exceptions:confirm"), disabled: blocked, onSave: values => {
    if (blocked || !query.data) throw new Error("请先核清原纸签、授权与未决操作");
    const authority = values.decision === "verify" ? query.data.authorities.find(value => value.id === values.authorityId) : null;
    if (values.decision === "verify" && !authority) throw new Error("请选择覆盖原签署人、时间及全部货物的授权依据");
    return operation.execute(`/enterprises/${enterpriseId}/transport-deliveries/${recordId}/proxy-verification/decide`, VerifyDeliveryProxy.parse({
      operationId: crypto.randomUUID(), expectedRevision: query.data.delivery.revision, previewHash: query.data.previewHash,
      decision: values.decision, authorityId: authority?.id ?? null, expectedAuthorityRevision: authority?.revision ?? null, evidence: values.evidence }));
  } });
  const back = destination("exceptions-detail", { enterpriseId, recordId, kind: "delivery" }), actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: "原交付批次", slot: "navigation", to: back }
  ];
  if (operation.unknown) actions.push({ id: "observe", kind: "command", label: "核对原核验结果", intent: "review", pending: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看当前批次", to: back });
  else actions.push({ id: "refresh", kind: "command", label: "重读核验依据", intent: "refresh", disabled: !operation.ready || editor.busy || editor.dirty,
    execute: () => query.refetch({ throwOnError: true }) }, { id: "decide", kind: "command", intent: "confirm", emphasis: "primary",
    label: decision === "verify" ? "核验通过，登记原实收" : "退回原录入人补证", permissions: permit("exceptions:confirm"), disabled: blocked || editor.busy, pending: editor.busy,
    confirmation: decision === "verify" ? "确认本纸签的签署、授权、时间和逐行数量？核验通过后按原件登记实收与差异，责任和尾款条件仍分别核定。"
      : "对所示原纸签提出争议并要求原录入人补证？本次不移动货物或释放原冻结。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} name="delivery-proxy-verification" layout="vertical" initialValues={{ decision: "verify" }} onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="核验纸质回单" status={query.data ? exceptionState({ kind: "delivery", value: query.data.delivery }) : undefined}
      onBack={() => navigate("exceptions-detail", { enterpriseId, recordId, kind: "delivery" })} header={<CorePage<Values> actions={actions}>{null}</CorePage>}>
      <ExceptionsFeedback operation={operation} error={editor.error} />
      {operation.unknown && operation.original && <ListSection title="原核验依据"><RecordFacts items={[
        { key: "revision", label: "原批次修订", value: operation.original.expectedRevision }, { key: "decision", label: "原决定", value: operation.original.decision === "verify" ? "核验通过" : "退回补证" },
        { key: "evidence", label: "原核验说明", value: operation.original.evidence, wide: true }
      ]} /></ListSection>}
      {!operation.unknown && !operation.receipt && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {query.data && <><ExceptionFacts record={{ kind: "delivery", value: query.data.delivery }} lines={query.data.lines} />
          <ListSection title="本次核验"><Form.Item name="decision" label="核验决定" rules={[{ required: true }]}><Select disabled={editor.busy || operation.busy}
            options={[{ value: "verify", label: "核验所示原纸签通过" }, { value: "dispute", label: "有争议，退回原录入人补证" }]} /></Form.Item>
            {decision === "verify" && <Form.Item name="authorityId" label="原签署时的收货授权" rules={[{ required: true }]}><Select disabled={blocked || editor.busy}
              options={query.data.authorities.map(value => ({ value: value.id, label: `${value.signerName} · 授权修订 ${value.revision}` }))} /></Form.Item>}
            {!query.data.authorities.length && <Alert type="warning" title="缺少覆盖原纸签的收货授权" description="可提出争议并要求补证，暂不能核验计入交付。" />}
            {query.data.document.status !== "available" && <Alert type="warning" title="纸签原件尚未核实" description={query.data.document.evidence} />}
            {noteField(["evidence"], decision === "verify" ? "异体核验的真实依据" : "争议与需补证事项", blocked || editor.busy)}
          </ListSection></>}
      </QueryState>}
    </RecordDetailLayout>
  </Form>;
}

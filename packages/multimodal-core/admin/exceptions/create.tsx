/** 收货授权、真实批次交付与异常报告共用办理页；只提交原DTO，未知结果沿原号核对。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DeliveryOptionsSchema, DispositionPreparationSchema, FulfillmentStatusSchema, GrantReceiptAuthority, OfferDelivery, ReportIncident } from "../../src/exceptions/contracts";
import { SaveTransportChange, TRANSPORT_CHANGE_LABELS } from "../../src/exceptions/change-contracts";
import { OrderDocumentSchema } from "../../src/orders/contracts";
import { WaybillsPage } from "../../src/waybills/contracts";
import { AuthorityFields } from "./fields";
import { InsuranceEditor } from "./insurance";
import { EmergencyEditor } from "./emergency";
import { SupplierChangeEditor } from "./supplier-change";
import { IncidentDraftEditorPage } from "./incident-drafts";
import { WholeBoxFields, wholeBoxObservationsInput } from "../handovers/fields";
import { dateField, destination, ExceptionsFeedback, incidentKinds, noteField, options, permit, quantityField, useExceptionAccess, useExceptionOperation, useExceptionsNavigation } from "./shared";
type Values = Record<string, unknown>;
export function ExceptionCreatePage() { const { params } = useExceptionsNavigation(); return params.mode === "incident-draft" ? <IncidentDraftEditorPage /> : params.mode === "insurance"
  ? <InsuranceEditor key={`${params.enterpriseId}:${params.orderId}`} /> : params.mode === "emergency-plan"
    ? <EmergencyEditor key={`${params.enterpriseId}:${params.orderId}`} /> : params.mode === "change" && params.side === "supplier"
      ? <SupplierChangeEditor key={`${params.enterpriseId}:${params.orderId}`} /> : <Create key={`${params.enterpriseId}:${params.orderId}:${params.mode}:${params.side}`} />; }
export function DeliveryFromWaybillPage() {
  const { params } = useExceptionsNavigation();
  return <Create key={`${params.enterpriseId}:${params.orderId}:${params.side}:${params.waybillId}`} mode="offer" />;
}
export function UncollectedReturnChangePage() {
  const { params } = useExceptionsNavigation();
  return <Create key={`${params.enterpriseId}:${params.orderId}:${params.recordId}`} mode="terminate-returned-delivery" />;
}
function Create({ mode: requestedMode }: { mode?: string } = {}) {
  const { params, can, navigate } = useExceptionsNavigation(), { enterpriseId, orderId, side } = params, mode = requestedMode ?? params.mode,
    sourceWaybillId = requestedMode === "offer" ? params.waybillId : undefined, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const returnCloseout = requestedMode === "terminate-returned-delivery", sourceReturnId = returnCloseout ? params.recordId : undefined;
  const allowed = useExceptionAccess(enterpriseId, can);
  const [waybillOffset, setWaybillOffset] = useState(0), [selectedWaybill, setSelectedWaybill] = useState<{ value: string; label: string }>();
  const permission = mode === "authority" ? "exceptions:confirm" : "exceptions:manage", operation = useExceptionOperation(orderId, enterpriseId, true), waybillId = Form.useWatch("waybillId", form) as string | undefined;
  const order = useQuery({ queryKey: [...queryKey, "exception-order", enterpriseId, orderId], enabled: mode === "authority" || mode === "change" || returnCloseout, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = OrderDocumentSchema.parse(await request(`/enterprises/${enterpriseId}/orders/order/${orderId}`, { signal }));
    if (record.kind !== "order" || record.value.id !== orderId || record.value.enterpriseId !== enterpriseId || record.value.payload.kind !== "transport") throw new Error("原运输合同不符"); return record.value;
  } });
  const returnSource = useQuery({ queryKey: [...queryKey, "exception-return-closeout", enterpriseId, orderId, sourceReturnId],
    enabled: Boolean(sourceReturnId) && side === "owner" && allowed("exceptions:manage"), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const [details, status] = await Promise.all([
        request(`/enterprises/${enterpriseId}/transport-dispositions/${sourceReturnId}/preparation`, { signal }).then(DispositionPreparationSchema.parse),
        request(`/enterprises/${enterpriseId}/transport-fulfillment`, { signal, params: { orderId } }).then(FulfillmentStatusSchema.parse)
      ]), { disposition } = details;
      if (status.orderId !== orderId || !status.pendingUncollectedReturnDispositionIds?.includes(disposition.id)
        || disposition.id !== sourceReturnId || disposition.orderId !== orderId || disposition.enterpriseId !== enterpriseId
        || disposition.kind !== "confirmed_return" || disposition.state !== "executed" || !disposition.reverseReturnConfirmation)
        throw new Error("本合同没有这笔待处置的末段实际退回");
      return details;
    } });
  const offers = useQuery({ queryKey: [...queryKey, "exception-offers", enterpriseId, orderId, sourceWaybillId], enabled: mode === "offer", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = DeliveryOptionsSchema.parse(await request(`/enterprises/${enterpriseId}/transport-delivery-options`, {
      signal, params: sourceWaybillId ? { orderId, waybillId: sourceWaybillId } : { orderId }
    }));
    if (result.orderId !== orderId) throw new Error("原交付选择不属于当前合同");
    if (sourceWaybillId && (result.rows.length !== 1 || result.rows[0].waybillId !== sourceWaybillId))
      throw new Error("本运单当前没有可交付货物；中转交接请返回原运单办理");
    return result;
  } });
  const waybills = useQuery({ queryKey: [...queryKey, "exception-report-waybills", enterpriseId, orderId, waybillOffset], enabled: mode === "report" && can("waybills:read"), meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, { signal, params: { kind: "waybill", orderId, offset: waybillOffset, limit: 20 } })) });
  const waybillChoices = waybills.data?.rows.flatMap(record => record.kind === "waybill" ? [{ value: record.value.id, label: record.value.number }] : []) ?? [];
  if (selectedWaybill && !waybillChoices.some(value => value.value === selectedWaybill.value)) waybillChoices.push(selectedWaybill);
  const offer = offers.data?.rows.find(value => value.waybillId === waybillId), source = mode === "authority" || mode === "change" || returnCloseout ? order : mode === "offer" ? offers : null;
  const offerMode = Form.useWatch("deliveryMode", form), sealed = Boolean(offer?.boxes?.length && (!offer.positions.length || offerMode === "sealed"));
  const changeKind = Form.useWatch("changeKind", form) as string | undefined;
  const customerPickup = order.data?.acceptedQuote?.terms.deliveryMethod === "customer_pickup";
  const paymentCheck = mode === "offer" ? offers.data?.paymentCheck : undefined;
  const unavailable = !allowed(permission) || !returnCloseout && !["authority", "offer", "report", "change"].includes(mode) || Boolean(source && (!source.data || source.error || source.isFetching))
    || returnCloseout && (!returnSource.data || !!returnSource.error || returnSource.isFetching || side !== "owner")
    || Boolean(paymentCheck && paymentCheck !== "cleared")
    || operation.unknown || !operation.ready || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: unavailable, onSave: async values => {
    if (unavailable) throw new Error("原资料当前不可办理"); const operationId = crypto.randomUUID(), prefix = `/enterprises/${enterpriseId}`;
    if (returnCloseout) {
      if (!order.data || !returnSource.data) throw new Error("原合同和实际退回未取得");
      const { disposition, lines } = returnSource.data;
      return operation.execute(`${prefix}/transport-change-requests`, SaveTransportChange.parse({ operationId, expectedRevision: 0, orderId, expectedOrderRevision: order.data.revision,
        proposal: { kind: "terminate_returned_delivery", lineIds: [...new Set(lines.map(line => line.lineId))], waybillId: null, targetNode: null,
          proposedCarrierEnterpriseId: null, requestedArrivalAt: null, requestedCargo: [], uncollectedReturn: { dispositionId: disposition.id, revision: disposition.revision },
          description: values.description, evidence: values.evidence } }));
    }
    if (mode === "change") {
      if (!order.data) throw new Error("原合同未取得");
      return operation.execute(`${prefix}/transport-change-requests`, SaveTransportChange.parse({ operationId, expectedRevision: 0, orderId, expectedOrderRevision: order.data.revision,
        proposal: { kind: values.changeKind, lineIds: values.lineIds, waybillId: null, targetNode: null, proposedCarrierEnterpriseId: null,
          requestedArrivalAt: values.changeKind === "delay" ? values.requestedArrivalAt : null, requestedCargo: values.changeKind === "cargo" ? values.requestedCargo : [],
          description: values.description, evidence: values.evidence } }));
    }
    if (mode === "authority") {
      if (!order.data) throw new Error("原合同未取得");
      return operation.execute(`${prefix}/receipt-authorities`, GrantReceiptAuthority.parse({ operationId, orderId, expectedOrderRevision: order.data.revision,
        signerName: values.signerName, signerUserId: values.signerMode === "customer" ? order.data.customerUserId : null, basis: values.basis,
        lineIds: values.lineIds, validFrom: values.validFrom, validUntil: values.validUntil, customerSignedBy: values.customerSignedBy,
        customerSignedAt: values.customerSignedAt, authorityEvidence: values.authorityEvidence, identityEvidence: values.identityEvidence,
        ...(customerPickup ? { pickup: values.pickup } : {}) }));
    }
    if (mode === "offer") {
      if (!offer || offers.error || offers.isFetching || sourceWaybillId && waybillId !== sourceWaybillId) throw new Error("请选择当前实际到达的原交付运单");
      const amounts = (values.amounts ?? {}) as Record<string, unknown>;
      const sealedBoxes = sealed ? wholeBoxObservationsInput(values.sealedBoxes) : undefined;
      if (sealedBoxes?.some(box => !offer.boxes?.some(row => row.registry === box.registry && row.identifier === box.identifier)))
        throw new Error("现场箱号须对应本运单当前完整可交付原箱");
      return operation.execute(`${prefix}/transport-deliveries`, OfferDelivery.parse({ operationId, waybillId, expectedWaybillRevision: offer.waybillRevision,
        occurredAt: values.occurredAt, evidence: values.evidence, ...(sealedBoxes ? { lines: [], sealedBoxes }
          : { lines: offer.positions.filter(value => amounts[value.positionId] !== undefined && amounts[value.positionId] !== null && amounts[value.positionId] !== "")
            .map(value => ({ positionId: value.positionId, expectedRevision: value.revision, quantity: amounts[value.positionId] })) }) }));
    }
    if (side === "supplier" && !waybillId) throw new Error("受托企业须选择本方原运单");
    return operation.execute(`${prefix}/transport-incidents`, ReportIncident.parse({ operationId, orderId, waybillId: waybillId ?? null,
      category: values.category, occurredAt: values.occurredAt, description: values.description, evidence: values.evidence }));
  } });
  const disabled = unavailable || editor.busy, title = returnCloseout ? "准备终止本批未履行交付" : mode === "authority" ? "登记客户收货授权" : mode === "offer" ? "提出本批交付" : mode === "change" ? "保存本合同变更申请草稿" : "报告运输异常";
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: sourceReturnId ? "原退回记录" : sourceWaybillId ? "原到达运单" : "签收与异常", slot: "navigation", to: sourceReturnId
    ? destination("exceptions-detail", { enterpriseId, kind: "disposition", recordId: sourceReturnId }) : sourceWaybillId
      ? destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: sourceWaybillId }) : destination("exceptions-order", { enterpriseId, orderId, side }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "command", label: "查看已记录结果", execute: async () => {
    const record = operation.receipt!.records[0]; navigate("exceptions-detail", { enterpriseId, kind: record.kind, recordId: record.id });
  } });
  else if (allowed(permission)) actions.push({ id: "save", kind: "command", label: returnCloseout ? "保存变更草稿" : title, permissions: permit(permission), disabled, pending: editor.busy, emphasis: "primary",
    confirmation: "请核对当前合同、实际数量与原件。提交后保留本次原办理记录。", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" initialValues={sourceWaybillId ? { waybillId: sourceWaybillId } : undefined} {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={title} actions={actions}><ExceptionsFeedback operation={operation} error={editor.error} />
      {source && <QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>{null}</QueryState>}
      {returnCloseout && <QueryState loading={returnSource.isPending} error={returnSource.error} onRetry={() => returnSource.refetch({ throwOnError: true })}>
        {returnSource.data && <ListSection title="原货主已核实收回的货物">
          <Alert type="info" title="本次仅准备终止尚未完成的交付" description={returnSource.data.lines.map(line => `${line.title} ${line.quantity} ${line.unit}`).join("；")} />
          {noteField(["description"], "终止原因与拟安排", disabled)}{noteField(["evidence"], "申请依据", disabled)}
        </ListSection>}
      </QueryState>}
      {mode === "offer" && offers.data?.deliveryMethod === "door_delivery" && <Alert type="info" title="本合同约定送达门点"
        description="途中到站请先在原运单办理交接，并按计划完成末端配送；只有原合同约定地点的实际到达批次可办理交付。" />}
      {paymentCheck && <Alert type={paymentCheck === "cleared" ? "info" : "warning"}
        title={paymentCheck === "cleared" ? "交付前付款条件已核齐" : paymentCheck === "pending_payment" ? "原已核收款未达到交付前付款条件" : "缺少可信的原收款结果"}
        description={paymentCheck === "cleared" ? "继续按本批货物和原收货授权办理。" : "请由本合同责任企业财务核对原收款，核清后刷新本页。"} />}
      {mode === "authority" && <AuthorityFields disabled={disabled} customerPickup={customerPickup} cargo={order.data?.payload.kind === "transport" ? order.data.payload.cargo.filter(line => order.data!.allocations.some(value => value.lineId === line.lineId)) : []} />}
      {mode === "change" && <ListSection title="拟变更安排，保存后另核对影响再提交">
        <Form.Item name="changeKind" label="申请类型" rules={[{ required: true }]}><Select disabled={disabled} options={options(TRANSPORT_CHANGE_LABELS)} /></Form.Item>
        <Form.Item name="lineIds" label="本次货物" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled} options={order.data?.payload.kind === "transport" ? order.data.payload.cargo.filter(line => order.data!.allocations.some(value => value.lineId === line.lineId)).map(line => ({ value: line.lineId, label: `${line.title}（${line.unit}）` })) : []} /></Form.Item>
        {changeKind === "delay" && dateField(["requestedArrivalAt"], "拟交付时间", disabled)}
        {changeKind === "cargo" && <Form.List name="requestedCargo">{(fields, controls) => <>{fields.map(field => <ListSection key={field.key} title={`拟改货物 ${field.name + 1}`}>
          <Form.Item name={[field.name, "lineId"]} label="原货物行" rules={[{ required: true }]}><Select disabled={disabled} options={order.data?.payload.kind === "transport" ? order.data.payload.cargo.map(line => ({ value: line.lineId, label: line.title })) : []} /></Form.Item>
          {quantityField([field.name, "quantity"], "拟改合同量（沿原单位）", disabled)}{noteField([field.name, "description"], "具体变更内容", disabled)}
          <Button disabled={disabled} onClick={() => controls.remove(field.name)}>移除本行</Button>
        </ListSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => controls.add()}>添加拟改货物</Button></>}</Form.List>}
        {noteField(["description"], "变更原因与拟安排", disabled)}{noteField(["evidence"], "申请依据", disabled)}
      </ListSection>}
      {mode === "offer" && <ListSection title="实际到达的最终运输段"><Form.Item name="waybillId" label="本批交付运单" rules={[{ required: true }]}>
        <Select disabled={disabled || Boolean(sourceWaybillId)} options={offers.data?.rows.filter(value => !sourceWaybillId || value.waybillId === sourceWaybillId).map(value => ({ value: value.waybillId, label: value.number }))} onChange={() => {
          form.setFieldValue("amounts", {}); form.setFieldValue("sealedBoxes", []); form.setFieldValue("deliveryMode", undefined);
        }} /></Form.Item>
        {Boolean(offer?.boxes?.length && offer.positions.length) && <Form.Item name="deliveryMode" label="本批交付方式" rules={[{ required: true }]}>
          <Select disabled={disabled} options={[{ value: "sealed", label: "未开箱整箱交付" }, { value: "measured", label: "逐行计量交付" }]} /></Form.Item>}
        {sealed ? <><p>可按原清单交付的完整整箱：{offer?.boxes?.map(row => `${row.registry} ${row.identifier}（${row.containerType}）`).join("、")}。</p>
          <WholeBoxFields disabled={disabled} /></> : offer?.positions.map(value => quantityField(["amounts", value.positionId], `${value.title}（本次最多 ${value.available} ${value.unit}，不交付留空）`, disabled))}
      </ListSection>}
      {mode === "report" && <ListSection title="异常范围"><Form.Item name="category" label="异常类别" rules={[{ required: true }]}><Select options={options(incidentKinds)} disabled={disabled} /></Form.Item>
        <Form.Item name="waybillId" label="关联本方运单" rules={[{ required: side === "supplier" }]}><Select allowClear disabled={disabled || !can("waybills:read") || Boolean(waybills.error)}
          options={waybillChoices} onChange={id => setSelectedWaybill(waybillChoices.find(value => value.value === id))} /></Form.Item>
        {can("waybills:read") && <><Button disabled={disabled || !waybillOffset || waybills.isFetching} onClick={() => setWaybillOffset(waybillOffset - 20)}>上一页运单</Button>
          <Button disabled={disabled || waybills.isFetching || waybillOffset + 20 >= (waybills.data?.total ?? 0)} onClick={() => setWaybillOffset(waybillOffset + 20)}>下一页运单</Button></>}
        {can("waybills:read") && <QueryState loading={waybills.isPending} error={waybills.error} onRetry={() => waybills.refetch({ throwOnError: true })}>{null}</QueryState>}
        {noteField(["description"], "异常情况", disabled)}
      </ListSection>}
      {mode !== "authority" && mode !== "change" && <ListSection title="实际发生与证据">{dateField(["occurredAt"], "实际发生时间", disabled)}{noteField(["evidence"], "真实依据与来源", disabled)}</ListSection>}
    </CorePage>
  </Form>;
}

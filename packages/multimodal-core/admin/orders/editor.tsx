/** 企业报价编辑沿原询价和计费规则；保存草稿、原计价观察与提交审核分开，不能用页面计算冒充成交金额。 */
import { useEnterpriseWorkAccess } from "../directory-shared";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, Switch } from "@rental-os/platform-admin/ui";
import { BillingCalculationSchema, CalculateBilling, type BillingCalculation } from "../../src/billing/contracts";
import { ContractLinePricing } from "../../src/billing/contract-line-pricing";
import { CONTRACT_DELIVERY_LABELS, OrderDocumentSchema, QuoteCollectionChoices, SaveQuote } from "../../src/orders/contracts";
import { TrunkFormationChoices, TrunkFormationCondition } from "../../src/orders/trunk-formation-contracts";
import { ReferenceSelect } from "../transport-resources/fields";
import { readInquiry, InquiryFacts, demandUnit, dateField, destination, noteField, options, OrderChoice, OrderOperationFeedback, permit, quantityField, textField, useOrderOperation, useOrdersNavigation } from "./shared";
import { MeasurementToleranceFields } from "./measurement-tolerances";

type Values = Record<string, unknown>;
const measurements = () => ({ quantity: null, weightTonnes: null, actualWeightKg: null, volumeCubicMetres: null, distanceKm: null, storageStart: null, storageEnd: null, evidence: "" });
function pricingInput(input: unknown) {
  const fields = input as Record<string, unknown> | undefined;
  const { kind, evidence, dueAt, quantityReduction, unresolved, responsibleParty, formalQuoteDueAt } = fields ?? {};
  if (kind === undefined || kind === null || kind === "") return undefined;
  if (kind === "fixed_total") return ContractLinePricing.parse({ kind, evidence, dueAt, quantityReduction });
  if (kind === "measured") return ContractLinePricing.parse({ kind, evidence, dueAt, basis: "first_receipt_net_weight" });
  return ContractLinePricing.parse({ kind, evidence, unresolved, responsibleParty, formalQuoteDueAt });
}

function QuotePricingFields({ index, transport, disabled }: { index: number; transport: boolean; disabled: boolean }) {
  const name = [index, "contractPricing"] as const;
  const kind = Form.useWatch(["lines", ...name, "kind"]);
  return <>
    <Form.Item name={[...name, "kind"]} label="结算价格类型">
      <Select disabled={disabled} allowClear placeholder="草稿可稍后补定" options={options({ fixed_total: "固定包干", ...(transport ? { measured: "按首接实测净重计费" } : {}), reference_estimate: "待核参考估价" })} />
    </Form.Item>
    {(kind === "fixed_total" || kind === "measured") && dateField([...name, "dueAt"], "本费用到期时间", disabled)}
    {kind === "fixed_total" && <Form.Item name={[...name, "quantityReduction"]} label="合同减量后的总价处理" rules={[{ required: true }]}>
      <Select disabled={disabled} options={options({ keep_original_total: "按约定保留原包干价", review_price: "减量后双方另行核价" })} />
    </Form.Item>}
    {kind === "reference_estimate" && <>
      {noteField([...name, "unresolved"], "仍需核实的价格事项", disabled)}
      {textField([...name, "responsibleParty"], "正式报价责任方", 160, disabled)}
      {dateField([...name, "formalQuoteDueAt"], "正式报价提供期限", disabled)}
    </>}
    {kind && noteField([...name, "evidence"], kind === "reference_estimate" ? "估价范围与依据" : "本费用定价范围与约定", disabled)}
  </>;
}
export function OrderQuoteEditorPage() {
  const { params, can } = useOrdersNavigation();
  const access = useEnterpriseWorkAccess(params.enterpriseId, "orders");
  if (!access.allowed || !access.active || !can("orders:manage")) return <CorePage actions={[{
    id: "back", kind: "navigate", slot: "navigation", label: params.quoteId === "new" ? "返回询价" : "返回原报价",
    to: destination("orders-detail", { enterpriseId: params.enterpriseId, recordId: params.quoteId === "new" ? params.inquiryId : params.quoteId, kind: params.quoteId === "new" ? "inquiry" : "quote" })
  }]}>
    <QueryState loading={access.pending} error={access.error} onRetry={access.retry}>
      <Alert type="info" title={access.allowed && !access.active ? "该企业已暂停新增业务" : "请由物流企业获权业务人员办理报价"} />
    </QueryState>
  </CorePage>;
  return <QuoteEditor key={`${params.enterpriseId}:${params.inquiryId}:${params.quoteId}:${params.mode}`} />;
}
function QuoteEditor() {
  const { params, can } = useOrdersNavigation(), { enterpriseId, inquiryId, quoteId, mode } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), initialized = useRef(false), [calculation, setCalculation] = useState<BillingCalculation>(), [previewError, setPreviewError] = useState<unknown>();
  const hasTrunkFormation = Form.useWatch("hasTrunkFormation", form);
  const inquiry = useQuery({ queryKey: [...queryKey, "orders-inquiry", enterpriseId, inquiryId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => readInquiry(await request(`/enterprises/${enterpriseId}/inquiries/${inquiryId}`, { signal }), enterpriseId, inquiryId) });
  const formations = useQuery({ queryKey: [...queryKey, "orders-trunk-choices", enterpriseId, inquiryId], enabled: Boolean(inquiry.data?.share.projectScope), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => TrunkFormationChoices.parse(await request(`/enterprises/${enterpriseId}/inquiries/${inquiryId}/trunk-formation-choices`, { signal })) });
  const original = useQuery({ queryKey: [...queryKey, "orders-quote-edit", enterpriseId, quoteId], enabled: quoteId !== "new", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const document = OrderDocumentSchema.parse(await request(`/enterprises/${enterpriseId}/orders/quote/${quoteId}`, { signal }));
    if (document.kind !== "quote" || document.value.enterpriseId !== enterpriseId || document.value.inquiryId !== inquiryId) throw new Error("原报价关系不符"); return document.value;
  } });
  const previous = original.data, editing = quoteId !== "new" && mode === "edit", operation = useOrderOperation(editing ? quoteId : undefined, enterpriseId);
  const choices = useQuery({ queryKey: [...queryKey, "quote-collection", enterpriseId, inquiryId], meta: { liveRefresh: false },
    enabled: !!inquiry.data && !inquiry.error && !operation.receipt && !operation.unknown, gcTime: 0, refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const result = QuoteCollectionChoices.parse(await request(`/enterprises/${enterpriseId}/inquiries/${inquiryId}/collection-choices`, { signal }));
      if (result.enterpriseId !== enterpriseId || result.inquiryId !== inquiryId) throw new Error("收款选项与原询价不符");
      return result.accounts;
    } });
  const accounts = choices.isSuccess && choices.isFetchedAfterMount && !choices.isFetching && !choices.isPlaceholderData ? choices.data : [];
  const hasAccountSource = accounts.length > 0;
  const source = inquiry.error || inquiry.isPlaceholderData || inquiry.isFetching ? undefined : inquiry.data;
  const available = source?.inquiry.state === "invited" && source.inquiry.customerPartyId && source.share.state === "open"
    && (!source.share.projectScope || Boolean(source.range))
    && (quoteId === "new" || previous && !original.error && !original.isFetching && !original.isPlaceholderData
      && previous.id === quoteId && previous.shareId === source.share.id && previous.demandId === source.inquiry.demandId
      && previous.customerId === source.inquiry.customerPartyId && previous.customerUserId === source.requesterUserId);
  const unavailable = !available;
  const editor = useCoreForm({ form, permissions: permit("orders:manage"), disabled: unavailable || !hasAccountSource || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt), onSave: async values => {
    if (!inquiry.data || !hasAccountSource || unavailable || editing && previous?.state !== "draft") throw new Error("原询价或报价版本不可编辑");
    const { hasTrunkFormation: enabled, trunkFormationScopeId, trunkFormationDeadline, trunkFormationEvidence, ...complete } = form.getFieldsValue(true);
    const { trunkFormation: _originalCondition, containerReturnTerms, ...terms } = complete.terms as Record<string, unknown>;
    const measurementTolerances = Array.isArray(terms.measurementTolerances) ? terms.measurementTolerances.map((value: { lineId: string; maximumDifference: string; evidence: string }) => ({
      lineId: value.lineId, cargoTitle: inquiry.data!.payload.kind === "transport" ? inquiry.data!.payload.cargo.find(line => line.lineId === value.lineId)?.title : undefined,
      basis: "goods_net_mass", method: "origin_net_absolute_delta_v1", unit: "permille", maximumDifference: value.maximumDifference, evidence: value.evidence
    })) : undefined;
    const selected = formations.data?.choices.find(value => value.reference.scopeId === trunkFormationScopeId);
    if (enabled && (!selected || formations.error || formations.isFetching)) throw new Error("请重新核对本询价可关联的原干线范围");
    const condition = enabled ? TrunkFormationCondition.parse({ trunk: selected!.reference, deadline: trunkFormationDeadline,
      failureDisposition: "release_unstarted_without_liability", prepaymentDisposition: "refund_original_payment", evidence: trunkFormationEvidence }) : undefined;
    const lines = (complete.lines as Array<Record<string, unknown>>).map(line => ({ ...line, contractPricing: pricingInput(line.contractPricing),
      routeReferences: line.routeReferences ?? [], billingInput: { ...line.billingInput as object, lineId: line.lineId } }));
    const body = SaveQuote.parse({ ...complete, terms: { ...terms, ...(measurementTolerances ? { measurementTolerances } : {}), ...(condition ? { trunkFormation: condition } : {}),
      ...(Array.isArray(containerReturnTerms) && containerReturnTerms.length ? { containerReturnTerms } : {}) }, lines, promisedArrivalAt: inquiry.data.payload.kind === "service" ? null : complete.promisedArrivalAt,
      operationId: crypto.randomUUID(), expectedRevision: editing ? previous!.revision : 0,
      ...(editing ? { id: previous!.id } : {}), baseQuoteId: editing ? previous!.baseQuoteId : previous?.id ?? null,
      inquiryId, customerId: inquiry.data.inquiry.customerPartyId, customerUserId: inquiry.data.requesterUserId });
    if (!accounts.some(row => row.id === body.collectionAccountId)) throw new Error("请重新选择本企业已核验的收款账户");
    return operation.execute(`/enterprises/${enterpriseId}/quotes`, body);
  } });
  const disabled = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready || !can("orders:manage");
  useEffect(() => {
    if (initialized.current || unavailable || operation.unknown || !inquiry.data) return;
    const demandLines = inquiry.data.payload.kind === "transport" ? inquiry.data.payload.cargo : inquiry.data.payload.services;
    form.setFieldsValue({ hasTrunkFormation: Boolean(previous?.terms.trunkFormation), trunkFormationScopeId: previous?.terms.trunkFormation?.trunk.scopeId,
      trunkFormationDeadline: previous?.terms.trunkFormation?.deadline ?? null, trunkFormationEvidence: previous?.terms.trunkFormation?.evidence ?? "",
      ...(previous ? { validUntil: previous.validUntil, planSummary: previous.planSummary, promisedArrivalAt: previous.promisedArrivalAt,
      terms: previous.terms, lines: previous.lines, collectionAccountId: previous.collectionAccount.id } : {
      validUntil: null, planSummary: "", promisedArrivalAt: null, collectionAccountId: null,
      terms: { paymentMode: "monthly", paymentMilestones: [{ code: "balance", title: "合同尾款", gate: "due", amount: "", dueAt: null, terms: "" }],
        invoiceAgreement: "", lossAndCompensation: "", insuranceArrangement: "", customerSignatureRequired: true, enterpriseSignatureRequired: true, completionCondition: "" },
      lines: demandLines.map(line => ({ lineId: crypto.randomUUID(), title: line.title, demandLineIds: [line.lineId], routeReferences: [], billingInput: { ruleId: undefined, measurements: measurements() } }))
    }) }); initialized.current = true; editor.markClean();
  }, [unavailable, previous, inquiry.data, operation.unknown]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: quoteId === "new" ? "返回询价" : "返回原报价", slot: "navigation",
    to: destination("orders-detail", { enterpriseId, kind: quoteId === "new" ? "inquiry" : "quote", recordId: quoteId === "new" ? inquiryId : quoteId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原保存", pending: operation.busy, execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看报价并提交审核", emphasis: "primary", to: destination("orders-detail", { enterpriseId, kind: "quote", recordId: operation.receipt.records[0].id }) });
  else actions.push({ id: "save", kind: "save", label: "保存报价草稿", intent: "save", form, onSave: editor.submit, disabled: disabled || !hasAccountSource, emphasis: "primary", permissions: permit("orders:manage") },
    { id: "preview", kind: "command", label: "核对原计价", disabled, permissions: permit("billing:calculate"), execute: async () => {
      setPreviewError(undefined); try {
        const values = form.getFieldsValue(true), lines = (values.lines as Array<{ lineId: string; billingInput: object }>).map(line => ({ ...line.billingInput, lineId: line.lineId }));
        setCalculation(BillingCalculationSchema.parse(await request(`/enterprises/${enterpriseId}/billing/calculate`, { method: "post", data: CalculateBilling.parse({ direction: "sales", lines }) })));
      } catch (error) { setPreviewError(error); throw error; }
    } });
  const demandLines = inquiry.data ? inquiry.data.payload.kind === "transport" ? inquiry.data.payload.cargo : inquiry.data.payload.services : [];
  return <Form form={form} layout="vertical" {...editor.formProps} onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); setCalculation(undefined); }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={editing ? "编辑报价草稿" : "创建报价版本"} actions={actions}>
      <QueryState loading={inquiry.isPending || quoteId !== "new" && original.isPending} error={inquiry.error || original.error} onRetry={async () => { await inquiry.refetch({ throwOnError: true }); if (quoteId !== "new") await original.refetch({ throwOnError: true }); }}>{null}</QueryState>
      <OrderOperationFeedback operation={operation} error={editor.error} />
      {source && <InquiryFacts source={source} />}
      {source && !available && !original.isFetching && !original.error && !operation.receipt && !operation.unknown &&
        <Alert type="warning" title="当前询价不可报价" description="请返回原询价，核对客户受理状态、份额及报价版本。" />}
      {!operation.receipt && !operation.unknown && !unavailable && <QueryState loading={choices.isPending || choices.isFetching} error={choices.error} onRetry={() => choices.refetch({ throwOnError: true })}>
        {choices.isSuccess && !hasAccountSource && <Alert type="info" title="暂无可用收款账户" description="请财务核实本企业名下的人民币收款账户。" />}
      </QueryState>}
      {calculation && <Alert type={calculation.status === "ready" ? "info" : "warning"} title={calculation.status === "ready" ? `本次原计价含税 ${calculation.totals!.gross} 元` : "计价依据尚不完整"}
        description="本观察未保存报价或占用优惠。请明确付款节点；提交审核时服务端重新核原规则、价税及权益。" />}
      {Boolean(previewError) && <Alert type="error" title="未取得原计价" description="请核对已发布规则、计量资料与当前计费权限。" />}
      <FormSection title="销售方案" description="报价通过内部审核后，客户才能查看。">{dateField(["validUntil"], "报价有效截止", disabled)}{noteField(["planSummary"], "方案摘要", disabled)}
        {inquiry.data?.payload.kind === "transport" && dateField(["promisedArrivalAt"], source?.range?.mode === "MULTI_DIRECT" ? "本段承诺到达" : "承诺到达", disabled)}
        <Form.Item name="collectionAccountId" label="签约企业收款账户" rules={[{ required: true }]}><Select disabled={disabled || !hasAccountSource} placeholder="选择本企业已核验的收款账户"
          options={accounts.map(row => ({ value: row.id, label: row.bankName + " · 尾号" + row.lastFour }))} /></Form.Item>
      </FormSection>
      {inquiry.data?.payload.kind === "transport" && <MeasurementToleranceFields cargo={inquiry.data.payload.cargo} disabled={disabled} />}
      {inquiry.data?.payload.kind === "transport" && <FormSection title="用箱与归还约定" description="仅在客户有本单还箱责任或约定费用时填写，由客户随原报价确认。实际归还和收费分别核对。">
        <Form.List name={["terms", "containerReturnTerms"]}>{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`用箱约定 ${field.name + 1}`}>
          {textField([field.name, "reference"], "原约定编号", 160, disabled)}{textField([field.name, "version"], "原约定版本", 160, disabled)}
          <Form.Item name={[field.name, "responsibility"]} label="客户约定范围" rules={[{ required: true }]}>
            <Select disabled={disabled} options={options({ return: "还箱责任", expense: "约定用箱费用", return_and_expense: "还箱责任与约定用箱费用" })} />
          </Form.Item>{noteField([field.name, "evidence"], "客户可见的约定说明", disabled)}
          <Button disabled={disabled} onClick={() => remove(field.name)}>移除此项</Button>
        </FormSection>)}<Button disabled={disabled || fields.length >= 20} onClick={() => add({ reference: "", version: "", evidence: "" })}>添加用箱约定</Button></>}</Form.List>
      </FormSection>}
      <FormSection title="费用与计量"><Form.List name="lines">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`费用 ${field.name + 1}`}>
        <Form.Item hidden name={[field.name, "lineId"]}><Input /></Form.Item>{textField([field.name, "title"], "费用名称", 160, disabled)}
        <Form.Item name={[field.name, "demandLineIds"]} label="对应货物或服务" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled} options={demandLines.map(line => ({ value: line.lineId, label: `${line.title} · ${line.quantity} ${demandUnit(line.unit)}` }))} /></Form.Item>
        <Form.Item name={[field.name, "billingInput", "ruleId"]} label="原已发布销售规则" rules={[{ required: true }]}><OrderChoice kind="rule" enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
        <QuotePricingFields index={field.name} transport={inquiry.data?.payload.kind === "transport"} disabled={disabled} />
        {[["quantity", "计费数量"], ["weightTonnes", "重量（吨）"], ["actualWeightKg", "实际重量（千克）"], ["volumeCubicMetres", "体积（立方米）"], ["distanceKm", "距离（千米）"]].map(([key, label]) => quantityField([field.name, "billingInput", "measurements", key], label, disabled))}
        {dateField([field.name, "billingInput", "measurements", "storageStart"], "仓储起算", disabled, false)}{dateField([field.name, "billingInput", "measurements", "storageEnd"], "仓储截止", disabled, false)}
        {noteField([field.name, "billingInput", "measurements", "evidence"], "计量依据", disabled)}
        {inquiry.data?.payload.kind === "transport" && <Form.List name={[field.name, "routeReferences"]}>{(routes, controls) => <>{routes.map(route => <Form.Item key={route.key} name={route.name} label={`方案线路 ${route.name + 1}`}>
          <ReferenceSelect kind="service_route" label="本企业服务线路" enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>)}
          <Button disabled={disabled || routes.length >= 30} onClick={() => controls.add(null)}>添加原线路版本</Button><Button disabled={disabled || !routes.length} onClick={() => controls.remove(routes.length - 1)}>移除末条线路</Button></>}</Form.List>}
        <Button disabled={disabled || fields.length === 1} onClick={() => remove(field.name)}>移除费用行</Button>
      </FormSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add({ lineId: crypto.randomUUID(), title: "", demandLineIds: [], routeReferences: [], billingInput: { ruleId: undefined, measurements: measurements() } })}>增加费用行</Button></>}</Form.List></FormSection>
      <FormSection title="合同条款"><Form.Item name={["terms", "paymentMode"]} label="付款方式" rules={[{ required: true }]}><Select disabled={disabled} options={options({ prepaid: "先款后运", deposit_balance: "预付加尾款", monthly: "月结" })} /></Form.Item>
        {inquiry.data?.payload.kind === "transport" && <Form.Item name={["terms", "deliveryMethod"]} label="约定交付方式">
          <Select allowClear disabled={disabled} options={options(CONTRACT_DELIVERY_LABELS)} />
        </Form.Item>}
        {Boolean(inquiry.data?.share.projectScope) && <><Form.Item name="hasTrunkFormation" label="等待关联干线成团后生效" valuePropName="checked">
          <Switch disabled={disabled || formations.isFetching || Boolean(formations.error) || !formations.data?.choices.length} /></Form.Item>
          <QueryState loading={formations.isPending} error={formations.error} onRetry={() => formations.refetch({ throwOnError: true })}>{null}</QueryState>
          {hasTrunkFormation && <><Form.Item name="trunkFormationScopeId" label="关联干线范围" rules={[{ required: true }]}>
            <Select disabled={disabled} options={formations.data?.choices.map(value => ({ value: value.reference.scopeId, label: value.title }))} /></Form.Item>
            {dateField(["trunkFormationDeadline"], "成团截止时间", disabled)}{noteField(["trunkFormationEvidence"], "成团与失败处置约定", disabled)}
            <Alert type="info" title="条款随报价由货主接受" description="未成团不放行；约定关联干线失败时，未发运短驳无责解除、释放预留并按原支付退预付款。实际解除和退款结果须分别核对。" />
          </>}
        </>}
        <Form.List name={["terms", "paymentMilestones"]}>{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`付款节点 ${field.name + 1}`}>
          {textField([field.name, "code"], "节点编号", 64, disabled)}{textField([field.name, "title"], "节点名称", 160, disabled)}
          <Form.Item name={[field.name, "gate"]} label="约定门槛" rules={[{ required: true }]}><Select disabled={disabled} options={options({ contract: "合同生效前", dispatch: "发运前", due: "到期应付" })} /></Form.Item>
          <Form.Item name={[field.name, "preDeliveryRequired"]} label="交付前须核到账" valuePropName="checked" extra="仅用于预付加尾款的运输合同中约定的正额尾款。"><Switch disabled={disabled} /></Form.Item>
          <Form.Item name={[field.name, "amount"]} label="金额（元）" rules={[{ required: true }, { pattern: /^(0|[1-9]\d*)\.\d{2}$/, message: "填写两位小数金额" }]}><Input inputMode="decimal" disabled={disabled} /></Form.Item>
          {dateField([field.name, "dueAt"], "到期时间", disabled, false)}{noteField([field.name, "terms"], "付款条件", disabled)}<Button disabled={disabled || fields.length === 1} onClick={() => remove(field.name)}>移除此节点</Button>
        </FormSection>)}<Button disabled={disabled || fields.length >= 20} onClick={() => add({ code: "", title: "", gate: "due", amount: "", dueAt: null, terms: "" })}>添加付款节点</Button></>}</Form.List>
        {[["invoiceAgreement", "开票约定"], ["lossAndCompensation", "损耗与赔偿"], ["insuranceArrangement", "保险安排"], ["completionCondition", "履约完成条件"]].map(([key, label]) => noteField(["terms", key], label, disabled))}
        <Form.Item name={["terms", "customerSignatureRequired"]} label="约定客户签署后生效" valuePropName="checked"><Switch disabled={disabled} /></Form.Item>
        <Form.Item name={["terms", "enterpriseSignatureRequired"]} label="约定企业签署后生效" valuePropName="checked"><Switch disabled={disabled} /></Form.Item>
      </FormSection>
    </CorePage>
  </Form>;
}

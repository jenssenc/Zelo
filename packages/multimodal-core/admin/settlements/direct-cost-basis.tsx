/** 财务核准原费用后从已读依据办理原成本入账；两笔原操作分开恢复，页面不重算金额或授予业务范围。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, Input, QueryState, Select, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { OrdersPage } from "../../src/orders/contracts";
import { AllocateDirectCost, CostAllocationSchema, type BusinessReference, type CostAllocation } from "../../src/settlements/contracts";
import { SettlementReceiptSchema, type SettlementReceipt } from "../../src/settlements/receipt-contracts";
import { ConfirmDirectCostBasis, DirectCostBasisFields, DirectCostBasisHistory, DirectCostBasisPreparation,
  DirectCostBasisReceipt, DirectCostBasisReceiptLookup, DirectCostBasisView, PrepareDirectCostBasis,
  type DirectCostBasisPublicRecord } from "../../src/settlements/direct-cost-basis/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";

const createPage = "settlement-direct-cost-basis-create", viewPage = "settlement-direct-cost-basis", postingPage = "settlement-direct-cost-post";
const categoryLabels = { labour: "人工", fuel: "燃油", toll: "通行", handling: "装卸", other: "其他直接成本" };
const basisLabels = { ratio: "经确认固定比例", weight: "实际重量", volume: "实际体积", distance: "实际里程" };
type Values = { externalReference: string; description: string; category: keyof typeof categoryLabels; grossAmount: string;
  inputTax?: string; deductibleTax?: string; taxStatus: "verified" | "estimated"; taxEvidence?: string; occurredAt?: Dayjs;
  evidence: string; basis: keyof typeof basisLabels; measurementUnit?: "kg" | "tonne" | "m3" | "km";
  items: Array<{ business: BusinessReference; weight: string; sourceReference?: string; measuredAt?: Dayjs; measurementEvidence?: string }>;
  remainderBusinessId: string };
const fieldsOf = (value: Partial<Values>) => DirectCostBasisFields.parse({ externalReference: value.externalReference,
  description: value.description, currency: "CNY", category: value.category, grossAmount: value.grossAmount,
  inputTax: value.inputTax?.trim() || null, deductibleTax: value.deductibleTax?.trim() || null, taxStatus: value.taxStatus,
  taxEvidence: value.taxEvidence?.trim() || null, basis: value.basis,
  items: value.items?.map(({ business, weight }) => ({ business, weight })), remainderBusinessId: value.remainderBusinessId,
  ...(value.basis && value.basis !== "ratio" ? { measurements: { unit: value.measurementUnit,
    rows: value.items?.map(item => ({ business: item.business, quantity: item.weight, sourceReference: item.sourceReference,
      measuredAt: item.measuredAt?.toISOString(), evidence: item.measurementEvidence })) } } : {}),
  occurredAt: value.occurredAt?.toISOString(), evidence: value.evidence });
const formValues = (value: DirectCostBasisFields): Values => ({ ...value, inputTax: value.inputTax ?? undefined,
  deductibleTax: value.deductibleTax ?? undefined, taxEvidence: value.taxEvidence ?? undefined, occurredAt: dayjs(value.occurredAt),
  measurementUnit: value.measurements?.unit,
  items: value.items.map(item => { const measured = value.measurements?.rows.find(row => row.business.kind === item.business.kind && row.business.id === item.business.id);
    return { weight: item.weight, business: { ...item.business }, sourceReference: measured?.sourceReference,
      measuredAt: measured ? dayjs(measured.measuredAt) : undefined, measurementEvidence: measured?.evidence }; }) });
const referenceKey = (value: BusinessReference) => `${value.kind}:${value.id}`;
type Choice = { value: string; label: string; business: BusinessReference };
function BusinessChoice({ value, onChange, choices, disabled }: { value?: BusinessReference; onChange?(value: BusinessReference | undefined): void;
  choices: Choice[]; disabled: boolean }) {
  return <Select value={value ? referenceKey(value) : undefined} options={choices} disabled={disabled} allowClear showSearch optionFilterProp="label"
    onChange={key => { const choice = choices.find(choice => choice.value === key); onChange?.(choice ? { ...choice.business } : undefined); }} />;
}
function BasisPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <BasisEditor key={JSON.stringify([queryKey, params])} />;
}
function BasisEditor() {
  const { params, navigate, can } = useSettlementNavigation(), enterpriseId = z.string().uuid().parse(params.enterpriseId),
    routeBasisId = params.basisId ? z.string().uuid().parse(params.basisId) : undefined,
    { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<Values>();
  const readable = Boolean(session.data?.tenantId) && can("settlements:read"), orderReadable = readable && can("orders:read"),
    writable = orderReadable && can("settlements:cost") && can("settlements:confirm");
  const [basisId, setBasisId] = useState(routeBasisId), [editing, setEditing] = useState(!routeBasisId),
    [prepared, setPrepared] = useState<DirectCostBasisPreparation>(), [previewBusy, setPreviewBusy] = useState(false),
    [previewError, setPreviewError] = useState<unknown>(), [orderOffset, setOrderOffset] = useState(0), [offset, setOffset] = useState(0),
    [baseline, setBaseline] = useState<DirectCostBasisPublicRecord>();
  const lifetime = useRef(new AbortController()), generation = useRef(0), preparing = useRef(false),
    scope = useRef({ readable, writable, tenantId: session.data?.tenantId, basisId });
  scope.current = { readable, writable, tenantId: session.data?.tenantId, basisId };
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; ++generation.current;
    return () => { controller.abort(); ++generation.current; }; }, [request]);
  const operation = useMultimodalOriginalOperation<DirectCostBasisReceipt>({ module: "direct-cost-basis", receipt(input) {
    if (!scope.current.readable) throw new DOMException("当前成本依据读取权已变化", "AbortError");
    const value = DirectCostBasisReceipt.parse(input);
    if (value.enterpriseId !== enterpriseId || value.value.enterpriseId !== enterpriseId
      || scope.current.basisId && value.value.basisId !== scope.current.basisId) throw new Error("原确认收据不属于当前费用依据");
    return value;
  }, lookup(input) { const value = DirectCostBasisReceiptLookup.parse(input); return value.status === "recorded" ? value : { status: "unavailable" }; },
  identity(value) { const tenantId = scope.current.tenantId; if (!tenantId) throw new DOMException("原会话已变化", "AbortError");
    return { tenantId, enterpriseId: value.enterpriseId, id: value.value.basisId, subjectId: value.value.confirmedBy }; },
  recovery: { lookup: (originalRequest, operationId) => originalRequest(settlementPath(enterpriseId, `direct-cost-basis/operations/${operationId}`)) }
  }, routeBasisId, enterpriseId);
  const receipt = readable ? operation.receipt : undefined, effectiveBasisId = routeBasisId ?? receipt?.value.basisId;
  const sourceKey = [...queryKey, "direct-cost-basis", enterpriseId, effectiveBasisId], source = useQuery({ queryKey: sourceKey,
    enabled: readable && Boolean(effectiveBasisId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = DirectCostBasisView.parse(await request(settlementPath(enterpriseId, `direct-cost-bases/${effectiveBasisId}`), { signal }));
      if (value.enterpriseId !== enterpriseId || value.basisId !== effectiveBasisId || value.value.enterpriseId !== enterpriseId
        || value.value.basisId !== effectiveBasisId || value.posting.sourceId !== value.value.id) throw new Error("原依据与当前企业或对象不符");
      return value;
    } });
  const sourceReady = readable && source.isSuccess && !source.isPlaceholderData && !source.isFetching && source.fetchStatus === "idle" && !source.error,
    current = !effectiveBasisId || sourceReady && (!receipt || source.data.value.version >= receipt.value.version),
    changed = Boolean(baseline && sourceReady && baseline.version !== source.data.value.version);
  useEffect(() => { if (receipt) { setBasisId(receipt.value.basisId); setEditing(false); setPrepared(undefined); } }, [receipt]);
  useEffect(() => { if (sourceReady && !baseline) { const value = source.data.value; setBaseline(value); setBasisId(value.basisId);
    form.setFieldsValue(formValues(value.fields)); } }, [sourceReady, source.data, baseline, form]);
  const orders = useQuery({ queryKey: [...queryKey, "direct-cost-orders", enterpriseId, orderOffset], enabled: orderReadable,
    queryFn: async ({ signal }) => {
      const value = OrdersPage.parse(await request(`/enterprises/${enterpriseId}/orders`, { params: { kind: "order", state: "customer_confirmed", offset: orderOffset, limit: 20 }, signal }));
      if (value.rows.some(row => row.kind !== "order" || row.value.tenantId !== session.data?.tenantId || row.value.enterpriseId !== enterpriseId))
        throw new Error("合同列表不属于当前原企业范围");
      return value;
    } });
  const ordersReady = orderReadable && orders.isSuccess && !orders.isPlaceholderData && !orders.isFetching && orders.fetchStatus === "idle" && !orders.error,
    choices: Choice[] = ordersReady ? orders.data.rows.flatMap(row => row.kind === "order" ? [{ value: referenceKey({ kind: row.value.kind, id: row.value.id }),
      label: `${row.value.internalNumber} · ${row.value.kind === "transport" ? "运输合同" : "服务委托"}`, business: { kind: row.value.kind, id: row.value.id } }] : []) : [];
  for (const item of baseline?.fields.items ?? []) if (!choices.some(choice => choice.value === referenceKey(item.business)))
    choices.push({ value: referenceKey(item.business), label: `原已保存关联 · ${item.business.id}`, business: item.business });
  const observed = Form.useWatch([], form) as Partial<Values> | undefined,
    samePrepared = prepared && DirectCostBasisFields.safeParse((() => { try { return fieldsOf(observed ?? {}); } catch { return undefined; } })()),
    preparedCurrent = Boolean(prepared && samePrepared?.success && JSON.stringify(samePrepared.data) === JSON.stringify(prepared.fields)),
    locked = !readable || !current || changed || !writable || !editing || !operation.ready || operation.unknown || operation.busy || previewBusy || Boolean(receipt);
  const editor = useCoreForm({ form, permissions: [...permit("settlements:cost"), ...permit("settlements:confirm")],
    disabled: locked || !preparedCurrent, onSave: async value => {
      if (locked || !prepared || !preparedCurrent || !scope.current.writable || basisId !== prepared.basisId
        || JSON.stringify(fieldsOf(value)) !== JSON.stringify(prepared.fields)) throw new Error("原费用、分摊依据或权限已变化，请保留输入重新核对");
      const body = ConfirmDirectCostBasis.omit({ operationId: true }).parse({ ...prepared.fields,
        expectedVersion: prepared.expectedVersion, sourceFingerprint: prepared.sourceFingerprint });
      return operation.execute(settlementPath(enterpriseId, `direct-cost-bases/${prepared.basisId}/confirm`), body);
    } });
  const preview = async () => {
    if (locked || preparing.current || !ordersReady) throw new Error("请先核对原合同、费用及当前财务权限");
    const opening = generation.current, signal = lifetime.current.signal, fields = fieldsOf(form.getFieldsValue(true));
    preparing.current = true; setPreviewBusy(true); setPreviewError(undefined); setPrepared(undefined);
    try {
      const input = PrepareDirectCostBasis.parse({ ...fields, ...(basisId ? { basisId } : {}) });
      const result = DirectCostBasisPreparation.parse(await request(settlementPath(enterpriseId, "direct-cost-bases/prepare"),
        { method: "post", data: input, signal, retryAuthentication: false }));
      signal.throwIfAborted();
      if (opening !== generation.current || !scope.current.writable || result.enterpriseId !== enterpriseId
        || basisId && result.basisId !== basisId || result.expectedVersion !== (baseline?.version ?? 0)
        || JSON.stringify(result.fields) !== JSON.stringify(fields) || JSON.stringify(fieldsOf(form.getFieldsValue(true))) !== JSON.stringify(fields))
        throw new Error("原费用、成本版本或页面范围已变化，请保留输入重新核对");
      setBasisId(result.basisId); setPrepared(result);
    } catch (error) { if (opening === generation.current) setPreviewError(error); throw error; }
    finally { if (opening === generation.current) { preparing.current = false; setPreviewBusy(false); } }
  };
  const historyKey = [...queryKey, "direct-cost-basis-history", enterpriseId, effectiveBasisId, offset], history = useQuery({ queryKey: historyKey,
    enabled: readable && Boolean(effectiveBasisId), queryFn: async ({ signal }) => {
      const value = DirectCostBasisHistory.parse(await request(settlementPath(enterpriseId, `direct-cost-bases/${effectiveBasisId}/history`), { params: { offset, limit: 20 }, signal }));
      if (value.enterpriseId !== enterpriseId || value.basisId !== effectiveBasisId || value.rows.some(row => row.enterpriseId !== enterpriseId || row.basisId !== effectiveBasisId))
        throw new Error("原费用历史范围不一致"); return value;
    } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回企业账务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) }];
  if (effectiveBasisId) actions.push({ id: "refresh", kind: "command", label: "刷新原依据", slot: "tools", intent: "refresh", permissions: permit("settlements:read"),
    disabled: !readable || operation.busy || previewBusy, execute: () => source.refetch({ throwOnError: true }) });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原确认结果", permissions: permit("settlements:read"),
    disabled: !readable || operation.busy || !operation.ready, execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (!editing && sourceReady && writable) actions.push({ id: "correct", kind: "command", label: "核准更正版本", permissions: [...permit("settlements:cost"), ...permit("settlements:confirm")],
    disabled: !operation.ready || operation.busy || changed, execute: async () => { operation.prepareNext(); setEditing(true); setPrepared(undefined);
      editor.formProps.onValuesChange?.({}, form.getFieldsValue(true)); } });
  else if (editing && !receipt) actions.push({ id: "preview", kind: "command", label: "核对费用与分摊依据", permissions: [...permit("settlements:cost"), ...permit("settlements:confirm")],
    disabled: locked || !ordersReady, execute: preview }, { id: "save", kind: "save", label: "财务确认原依据", permissions: [...permit("settlements:cost"), ...permit("settlements:confirm")],
    form, disabled: locked || !preparedCurrent, onSave: editor.submit });
  const saved = receipt?.value ?? (sourceReady ? source.data.value : undefined);
  if (saved && !operation.unknown && !editor.dirty) actions.push({ id: "post", kind: "navigate", label: "办理原成本入账",
    permissions: permit("settlements:read"), to: destination(postingPage, { enterpriseId, sourceId: saved.id }) });
  if (changed && sourceReady) actions.push({ id: "current", kind: "navigate", label: "查看当前版本", permissions: permit("settlements:read"),
    to: destination(viewPage, { enterpriseId, basisId: source.data.basisId, revision: String(source.data.value.version) }) });
  const dirty = editor.dirty || operation.unknown;
  return <><UnsavedChangesGuard dirty={dirty} busy={editor.busy || operation.busy || previewBusy} />
    {!readable && <Alert type="warning" title="当前无权读取成本依据" description="恢复读取权后可按原操作号核对，原输入和操作号保持。" />}
    <Form form={form} layout="vertical" initialValues={{ taxStatus: "estimated", basis: "ratio", items: [] }} {...editor.formProps} hidden={!readable}>
      <RecordDetailLayout title="核准自营成本依据" onBack={() => navigate("settlements-enterprise", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
        {effectiveBasisId && <QueryState loading={source.fetchStatus !== "paused" && (source.isPending || source.isFetching || source.isPlaceholderData)} error={source.error}
          onRetry={() => source.refetch({ throwOnError: true })}>{source.fetchStatus === "paused" ? <Alert type="info" title="原依据读取已暂停，恢复连接后请重新核对" /> : null}</QueryState>}
        {readable && !writable && <Alert type="info" title="当前无法核准新的成本依据" description="取得本企业财务确认权限并能读取原合同后继续；已有原结果仍可回读。" />}
        {changed && <Alert type="warning" title="原费用依据已有新版本" description="本次输入已保留，请查看当前版本后重新办理。" />}
        {operation.unknown && <Alert type="warning" title="本次确认结果待核" description={`保留原操作号 ${operation.operationId}，只核对原结果。`} />}
        {Boolean(operation.failure || previewError || editor.error) && <Alert type="error" title="本次办理尚未确认成功" description={transportOperationFailure(operation.failure || previewError || editor.error)} />}
        {receipt && <Alert type="success" title="原费用依据已确认" description={`保存第${receipt.value.version}版；成本入账仍须从原成本动作办理。`} />}
        <RecordDetailStack>
          <FormSection title="原核准费用">
            <Form.Item name="externalReference" label="原凭据编号或引用" rules={[{ required: true }, { max: 191 }]}><Input disabled={locked || Boolean(baseline)} maxLength={191} /></Form.Item>
            <Form.Item name="description" label="费用说明" rules={[{ required: true }, { max: 160 }]}><Input disabled={locked} maxLength={160} /></Form.Item>
            <Form.Item name="category" label="费用类别" rules={[{ required: true }]}><Select disabled={locked} options={Object.entries(categoryLabels).map(([value, label]) => ({ value, label }))} /></Form.Item>
            <Form.Item name="grossAmount" label="原含税金额（人民币元）" rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,23})\.\d{2}$/, message: "按原凭据填写两位小数" }]}><Input disabled={locked} inputMode="decimal" maxLength={27} /></Form.Item>
            <Form.Item name="occurredAt" label="原费用发生时间" rules={[{ required: true }]}><DatePicker disabled={locked} showTime /></Form.Item>
            <Form.Item name="evidence" label="费用核准依据" rules={[{ required: true }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
          </FormSection>
          <FormSection title="原税务成本口径">
            <Form.Item name="taxStatus" label="税务状态" rules={[{ required: true }]}><Select disabled={locked} options={[{ value: "estimated", label: "待核，暂按含税成本" }, { value: "verified", label: "原税务依据已核准" }]}
              onChange={value => { if (value === "estimated") form.setFieldValue("deductibleTax", undefined); }} /></Form.Item>
            <Form.Item name="inputTax" label="原税额（元）" extra="未知留空，确认为零时填写0.00。" rules={[{ required: observed?.taxStatus === "verified" }]}><Input disabled={locked} inputMode="decimal" maxLength={27} /></Form.Item>
            <Form.Item name="deductibleTax" label="已核可抵扣税额（元）" extra="不可抵扣须明确填写0.00，并留原依据。" rules={[{ required: observed?.taxStatus === "verified" }]}><Input disabled={locked || observed?.taxStatus === "estimated"} inputMode="decimal" maxLength={27} /></Form.Item>
            <Form.Item name="taxEvidence" label="税务核准依据" rules={[{ required: observed?.taxStatus === "verified" }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
          </FormSection>
          <FormSection title="原合同成本分摊">
            <Form.Item name="basis" label="本次分摊依据" rules={[{ required: true }]}><Select disabled={locked}
              options={Object.entries(basisLabels).map(([value, label]) => ({ value, label }))} onChange={() => {
                form.setFieldsValue({ measurementUnit: undefined, items: (form.getFieldValue("items") ?? []).map((item: Values["items"][number]) => ({ business: item.business, weight: "" })) });
                setPrepared(undefined);
              }} /></Form.Item>
            {observed?.basis && observed.basis !== "ratio" && <Form.Item name="measurementUnit" label="各行原计量共同单位" rules={[{ required: true }]}>
              <Select disabled={locked} options={observed.basis === "weight" ? [{ value: "kg", label: "千克（kg）" }, { value: "tonne", label: "吨（tonne）" }]
                : observed.basis === "volume" ? [{ value: "m3", label: "立方米（m³）" }] : [{ value: "km", label: "千米（km）" }]} />
            </Form.Item>}
            {orderReadable && <QueryState loading={orders.fetchStatus !== "paused" && (orders.isPending || orders.isFetching || orders.isPlaceholderData)} error={orders.error}
              onRetry={() => orders.refetch({ throwOnError: true })}>{orders.fetchStatus === "paused" ? <Alert type="info" title="原合同读取已暂停，恢复连接后请重新核对" /> : null}</QueryState>}
            <Button disabled={locked || !orderOffset || orders.isFetching} onClick={() => setOrderOffset(orderOffset - 20)}>上一页合同</Button>
            <Button disabled={locked || orders.isFetching || orderOffset + 20 >= (orders.data?.total ?? 0)} onClick={() => setOrderOffset(orderOffset + 20)}>下一页合同</Button>
            <Form.List name="items">{(fields, controls) => <>{fields.map(field => <FormSection key={field.key} title={`分摊第${field.name + 1}行`}>
              <Form.Item name={[field.name, "business"]} label="已获权原合同" rules={[{ required: true }]}><BusinessChoice choices={choices} disabled={locked || !ordersReady} /></Form.Item>
              <Form.Item name={[field.name, "weight"]} label={observed?.basis === "ratio" ? "确认比例" : "原实际计量值"}
                extra={observed?.basis === "ratio" ? "各行比例合计为1，例如0.5。" : "按已核实的原凭据填写，共同单位须一致，不用申报量或预计值。"}
                rules={[{ required: true }]}><Input disabled={locked} inputMode="decimal" maxLength={32} /></Form.Item>
              {observed?.basis && observed.basis !== "ratio" && <>
                <Form.Item name={[field.name, "sourceReference"]} label="本行原计量凭据引用" rules={[{ required: true }, { max: 191 }]}><Input disabled={locked} maxLength={191} /></Form.Item>
                <Form.Item name={[field.name, "measuredAt"]} label="实际计量时间" rules={[{ required: true }]}><DatePicker disabled={locked} showTime /></Form.Item>
                <Form.Item name={[field.name, "measurementEvidence"]} label="本行计量核实依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
              </>}
              <Button disabled={locked} onClick={() => controls.remove(field.name)}>移除此行</Button>
            </FormSection>)}<Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>增加原合同</Button></>}</Form.List>
            <Form.Item name="remainderBusinessId" label="尾差归属原合同" rules={[{ required: true }]}><Select disabled={locked} options={(observed?.items ?? []).filter(item => item.business?.id)
              .map(item => ({ value: item.business.id, label: choices.find(choice => choice.value === referenceKey(item.business))?.label ?? "原选入合同" }))} /></Form.Item>
            {preparedCurrent && prepared && <RecordFacts items={[{ key: "cost", label: "本次原费用成本", value: `${prepared.costAmount} 元` },
              ...prepared.allocations.map(line => ({ key: referenceKey(line.business), label: choices.find(choice => choice.value === referenceKey(line.business))?.label ?? "原合同分摊", value: `${line.amount} 元` }))]} />}
          </FormSection>
          {effectiveBasisId && readable && <CoreList<DirectCostBasisPublicRecord> query={history} queryKey={historyKey} rowKey="version" pagination={{ offset, limit: 20, onChange: next => setOffset(next) }}
            columns={[{ title: "原依据版本", dataIndex: "version" }, { title: "确认时间", dataIndex: "confirmedAt", render: value => at(value) },
              { title: "当次原费用", key: "cost", render: (_, value) => <DataTableText primary={`${value.costAmount} 元`} secondary={`${value.fields.externalReference} · ${value.fields.taxStatus === "verified" ? "已核税务" : "含税暂估"}`} /> }]} />}
        </RecordDetailStack>
      </RecordDetailLayout>
    </Form></>;
}
const CostReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: SettlementReceiptSchema }).strict()]);
function PostingPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <PostingEditor key={JSON.stringify([queryKey, params])} />;
}
function PostingEditor() {
  const { params, can, navigate } = useSettlementNavigation(), enterpriseId = z.string().uuid().parse(params.enterpriseId), sourceId = z.string().uuid().parse(params.sourceId),
    { request, queryKey } = useCoreRequest(), session = useCoreSession(), readable = Boolean(session.data?.tenantId) && can("settlements:read"), writable = readable && can("settlements:cost");
  const scope = useRef({ readable }); scope.current = { readable };
  const operation = useMultimodalOriginalOperation<SettlementReceipt>({ module: "direct-cost-posting", receipt(input) {
    if (!scope.current.readable) throw new DOMException("当前原成本读取权已变化", "AbortError");
    const value = SettlementReceiptSchema.parse(input);
    if (value.enterprise.id !== enterpriseId || value.settlement.kind !== "cost" || value.settlement.value.sourceId !== sourceId)
      throw new Error("原入账收据不属于本费用依据"); return value;
  }, lookup: input => CostReceiptLookup.parse(input), identity(value) {
    if (value.settlement.kind !== "cost") throw new Error("原结果不是成本入账");
    return { id: value.settlement.value.sourceId, tenantId: value.enterprise.tenantId, enterpriseId: value.enterprise.id };
  } }, sourceId, enterpriseId);
  const key = [...queryKey, "direct-cost-posting", enterpriseId, sourceId], source = useQuery({ queryKey: key, enabled: readable, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = DirectCostBasisView.parse(await request(settlementPath(enterpriseId, `direct-cost-basis-sources/${sourceId}`), { signal }));
    if (value.enterpriseId !== enterpriseId || value.value.enterpriseId !== enterpriseId || value.originalSource?.id !== sourceId
      || value.originalSource.enterpriseId !== enterpriseId || value.originalSource.basisId !== value.basisId || value.posting.sourceId !== value.value.id)
      throw new Error("原成本来源与已读依据不一致"); return value;
  } });
  const ready = readable && source.isSuccess && !source.isPlaceholderData && !source.isFetching && source.fetchStatus === "idle" && !source.error,
    value = ready ? source.data : undefined, receipt = readable ? operation.receipt : undefined,
    current = Boolean(value && value.value.id === sourceId && !value.postingBlockedReason);
  const actions: CoreAdminPageAction<Record<string, unknown>>[] = [{ id: "back", kind: "navigate", label: "返回企业账务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) },
    { id: "refresh", kind: "command", label: "刷新原依据", slot: "tools", permissions: permit("settlements:read"), disabled: !readable || operation.busy, execute: () => source.refetch({ throwOnError: true }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原入账结果", permissions: permit("settlements:read"),
    disabled: !readable || operation.busy || !operation.ready, execute: () => operation.reconcile() });
  else if (!receipt) actions.push({ id: "post", kind: "command", label: "记入原成本账", permissions: permit("settlements:cost"), disabled: !writable || !current || operation.busy || !operation.ready,
    execute: () => { if (!scope.current.readable || !writable || !value || !current) throw new Error("请先读取本次原依据及当前入账权限");
      const body = AllocateDirectCost.omit({ operationId: true }).parse(value.posting); return operation.execute(settlementPath(enterpriseId, "costs"), body); } });
  if (value) actions.push({ id: "basis", kind: "navigate", label: "查看原费用依据", permissions: permit("settlements:read"), to: destination(viewPage, { enterpriseId, basisId: value.basisId }) });
  return <><UnsavedChangesGuard dirty={operation.unknown} busy={operation.busy} />
    <RecordDetailLayout title="原成本入账" onBack={() => navigate("settlements-enterprise", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {!readable && <Alert type="warning" title="当前无权读取原成本" description="只恢复读取权限即可按原号核对已提交结果。" />}
      {readable && <QueryState loading={source.fetchStatus !== "paused" && (source.isPending || source.isFetching || source.isPlaceholderData)} error={source.error}
        onRetry={() => source.refetch({ throwOnError: true })}>{source.fetchStatus === "paused" ? <Alert type="info" title="原依据读取已暂停，原号核对继续保留" /> : null}</QueryState>}
      {Boolean(operation.failure) && <Alert type="error" title="本次入账尚待核对" description={transportOperationFailure(operation.failure)} />}
      {operation.unknown && <Alert type="warning" title="本次入账结果待核" description={`保留原操作号 ${operation.operationId}，只核对原结果。`} />}
      {receipt && receipt.settlement.kind === "cost" && <Alert type="success" title="原成本已入账" description={`按原依据保存${receipt.settlement.value.amount}元及原分摊；未确认全部成本齐备。`} />}
      {value && <RecordDetailStack><FormSection title="原账引用的费用依据"><RecordFacts items={[{ key: "reference", label: "原凭据", value: value.originalSource?.fields.externalReference },
        { key: "version", label: "原依据版本", value: value.originalSource?.version }, { key: "cost", label: "当次核准成本", value: `${value.originalSource?.costAmount} 元` },
        { key: "basis", label: "当次分摊依据", value: value.originalSource ? `${basisLabels[value.originalSource.fields.basis]}${value.originalSource.fields.measurements ? ` · ${value.originalSource.fields.measurements.unit}` : ""}` : "原依据待核" },
        { key: "tax", label: "当次税务状态", value: value.originalSource?.fields.taxStatus === "verified" ? "原税务已核" : "含税暂估" }]} /></FormSection>
        {!current && !receipt && <Alert type="info" title="本依据不能新增入账" description={value.postingBlockedReason ?? "原费用已有更新版本，请从当前核准依据办理。"} />}
        {current && <FormSection title="本次原成本动作"><RecordFacts items={[{ key: "cost", label: "核准成本", value: `${value.posting.amount} 元` },
          { key: "previous", label: "原成本替代", value: value.posting.replacesId ? "替代已落账的原成本版本" : "首次记入本费用成本" },
          { key: "businesses", label: "原分摊业务数", value: value.posting.items.length }]} /></FormSection>}
      </RecordDetailStack>}
    </RecordDetailLayout></>;
}
export function directCostBasisPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: createPage, path: "/enterprises/:enterpriseId/settlements/direct-cost-basis", title: "核准自营成本依据", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: BasisPage },
    { id: viewPage, path: "/enterprises/:enterpriseId/settlements/direct-cost-bases/:basisId", title: "原费用依据", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: BasisPage },
    { id: postingPage, path: "/enterprises/:enterpriseId/settlements/direct-cost-basis-sources/:sourceId", title: "原成本入账", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: PostingPage }];
}
type NavigationAction = Extract<CoreAdminPageAction<Values>, { kind: "navigate" }>;
export function newDirectCostBasisAction(enterpriseId: string): NavigationAction {
  return { id: "direct-cost-basis-create", kind: "navigate", label: "核准自营成本依据", permissions: [...permit("settlements:cost"), ...permit("settlements:confirm")],
    to: destination(createPage, { enterpriseId: z.string().uuid().parse(enterpriseId) }) };
}
export function directCostBasisAction(enterpriseId: string, input: CostAllocation, source?: DirectCostBasisView): NavigationAction | undefined {
  const value = CostAllocationSchema.parse(input), basis = source ? DirectCostBasisView.parse(source) : undefined,
    original = basis?.originalSource ?? basis?.value;
  // 原cost.sourceId不证明它属于此新依据域；导航只消费已读且与原账准确对应的原文。
  if (value.enterpriseId !== enterpriseId || !basis || basis.enterpriseId !== enterpriseId || !original
    || original.enterpriseId !== enterpriseId || original.id !== value.sourceId || original.costAmount !== value.amount) return;
  return { id: "direct-cost-basis-source", kind: "navigate", label: "查看原成本依据", permissions: permit("settlements:read"),
    to: destination(postingPage, { enterpriseId, sourceId: value.sourceId }) };
}

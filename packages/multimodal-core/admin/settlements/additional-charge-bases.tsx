/** 附加费从真实合同选入，财务核原条件及价税后另办原费用；unknown只查原号，不把依据当已入账。 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Dayjs } from "dayjs";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { PricingRulePage } from "../../src/billing/contracts";
import { OrderDocumentSchema, OrdersPage } from "../../src/orders/contracts";
import { PlanRecordSchema, PlansPage } from "../../src/transport-plans/contracts";
import { SupplierCommission, SupplierCommissionPage } from "../../src/transport-plans/projections";
import { SettlementId, type Charge } from "../../src/settlements/contracts";
import { SettlementReceiptSchema, type SettlementReceipt } from "../../src/settlements/receipt-contracts";
import { ReceiptLookup } from "@rental-os/multimodal-core/contracts";
import { AdditionalChargeHistory, AdditionalChargeList, AdditionalChargeListQuery, AdditionalChargePreparation, AdditionalChargeReceipt, AdditionalChargeReceiptLookup,
  ConfirmAdditionalCharge, PrepareAdditionalCharge, type AdditionalChargePublicRecord, type AdditionalChargePreparation as Preparation,
  type AdditionalChargeReceipt as BasisReceipt } from "../../src/settlements/additional-charge-bases/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { useFinanceObserver } from "../directory-shared";
import { at, destination, options, permit, SettlementDirectorySelect, settlementPath, useSettlementNavigation } from "./shared";

const newPageId = "settlement-additional-charge-new", historyPageId = "settlement-additional-charge-history", listPageId = "settlement-additional-charge-list";
const categoryLabels = { waiting: "等待", empty_run: "空驶", storage: "堆存", container: "用箱", amendment: "改单", other: "其他附加费" };
type Values = { origin?: { kind?: "order" | "service" | "commission"; id?: string }; direction?: "receivable" | "payable";
  counterpartyId?: string; ruleId?: string; category?: string; description?: string; appliesWhen?: string;
  startedAt?: Dayjs; endedAt?: Dayjs; startEvidence?: string; endEvidence?: string; freeRule?: string; rateOrActualBasis?: string;
  occurredAt?: Dayjs; dueAt?: Dayjs; dueEvidence?: string; agreementKind?: "contract_term" | "counterparty_confirmation";
  reference?: string; lineKey?: string; terms?: string; confirmedBy?: string; confirmedAt?: Dayjs; confirmationEvidence?: string;
  net?: string; tax?: string; gross?: string; evidence?: string };
function sourceInput(value: Values) {
  return PrepareAdditionalCharge.parse({ origin: value.origin, direction: value.direction, counterpartyId: value.counterpartyId, ruleId: value.ruleId,
    details: { category: value.category, description: value.description, appliesWhen: value.appliesWhen,
      startedAt: value.startedAt?.toISOString(), endedAt: value.endedAt?.toISOString() ?? null,
      startEvidence: value.startEvidence, endEvidence: value.endEvidence?.trim() || null,
      freeRule: value.freeRule, rateOrActualBasis: value.rateOrActualBasis, occurredAt: value.occurredAt?.toISOString(),
      dueAt: value.dueAt?.toISOString(), dueEvidence: value.dueEvidence,
      amounts: { net: value.net, tax: value.tax, gross: value.gross }, agreement: {
        kind: value.agreementKind, reference: value.reference, lineKey: value.lineKey, terms: value.terms,
        ...(value.agreementKind === "counterparty_confirmation" ? { confirmedBy: value.confirmedBy,
          confirmedAt: value.confirmedAt?.toISOString(), confirmationEvidence: value.confirmationEvidence } : {}) } } });
}
function OriginalContractFields({ enterpriseId, disabled, onReady }: { enterpriseId: string; disabled: boolean; onReady(value: string | undefined, cancelled?: boolean): void }) {
  const form = Form.useFormInstance<Values>(), kind = Form.useWatch(["origin", "kind"], form), id = Form.useWatch(["origin", "id"], form),
    direction = Form.useWatch("direction", form), counterpartyId = Form.useWatch("counterpartyId", form);
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation(), [offset, setOffset] = useState(0);
  const [commissionState, setCommissionState] = useState<"accepted" | "cancelled">("accepted");
  const tenantId = session.data?.tenantId, isCommission = kind === "commission", supplier = isCommission && direction === "receivable";
  const allowed = Boolean(tenantId) && session.isCurrent("multimodal") && can(isCommission ? "plans:read" : "orders:read");
  const prefix = isCommission ? `/enterprises/${enterpriseId}/${supplier ? "received-commissions" : "transport-plans"}` : `/enterprises/${enterpriseId}/orders`;
  const page = useQuery({ queryKey: [...queryKey, "additional-charge-contracts", tenantId, enterpriseId, kind, direction, commissionState, offset],
    enabled: allowed && Boolean(kind), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const input = await request(prefix, { params: { kind: isCommission ? "commission" : "order", state: isCommission ? commissionState : "customer_confirmed", offset, limit: 20 }, signal });
      if (supplier) {
        const value = SupplierCommissionPage.parse(input);
        if (value.rows.some(row => row.tenantId !== tenantId || row.supplierEnterpriseId !== enterpriseId)) throw new Error("受托列表不属于本企业");
        return { total: value.total, options: value.rows.filter(row => row.state === commissionState && row.arrangement === "delegated")
          .map(row => ({ value: row.id, label: `${row.segment.title} · 委托第${row.version}版` })) };
      }
      if (isCommission) {
        const value = PlansPage.parse(input);
        if (value.rows.some(row => row.kind !== "commission" || row.value.tenantId !== tenantId || row.value.enterpriseId !== enterpriseId)) throw new Error("采购委托列表不属于本企业");
        return { total: value.total, options: value.rows.flatMap(row => row.kind === "commission" && row.value.state === commissionState && row.value.arrangement === "delegated"
          ? [{ value: row.value.id, label: `${row.value.supplier?.legalName ?? "原供应商"} · ${row.value.segment.title}` }] : []) };
      }
      const value = OrdersPage.parse(input);
      if (value.rows.some(row => row.kind !== "order" || row.value.tenantId !== tenantId || row.value.enterpriseId !== enterpriseId)) throw new Error("合同列表不属于本企业");
      return { total: value.total, options: value.rows.flatMap(row => row.kind === "order" && row.value.kind === (kind === "order" ? "transport" : "service") && row.value.state === "customer_confirmed"
        ? [{ value: row.value.id, label: `${row.value.internalNumber} · ${row.value.acceptedQuote?.customer.legalName ?? "原客户"}` }] : []) };
    } });
  const original = useQuery({ queryKey: [...queryKey, "additional-charge-contract", tenantId, enterpriseId, kind, direction, id],
    enabled: allowed && SettlementId.safeParse(id).success, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const input = await request(isCommission ? `${prefix}/${supplier ? "" : "commission/"}${id}` : `${prefix}/order/${id}`, { signal });
      if (supplier) {
        const value = SupplierCommission.parse(input);
        if (value.id !== id || value.tenantId !== tenantId || value.supplierEnterpriseId !== enterpriseId
          || !["accepted", "cancelled"].includes(value.state) || value.arrangement !== "delegated") throw new Error("附加费未关联本企业原受托记录");
        return { title: value.segment.title, counterpartyId: null as string | null, cancelled: value.state === "cancelled" };
      }
      if (isCommission) {
        const document = PlanRecordSchema.parse(input);
        if (document.kind !== "commission" || document.value.id !== id || document.value.tenantId !== tenantId || document.value.enterpriseId !== enterpriseId
          || !["accepted", "cancelled"].includes(document.value.state) || document.value.arrangement !== "delegated" || !document.value.supplier) throw new Error("原采购委托未接受、取消待核或不可见");
        return { title: document.value.segment.title, counterpartyId: document.value.supplier.id as string | null, cancelled: document.value.state === "cancelled" };
      }
      const document = OrderDocumentSchema.parse(input);
      if (document.kind !== "order" || document.value.id !== id || document.value.tenantId !== tenantId || document.value.enterpriseId !== enterpriseId
        || document.value.kind !== (kind === "order" ? "transport" : "service") || document.value.state !== "customer_confirmed" || !document.value.acceptedQuote)
        throw new Error("附加费未关联本企业原成交合同");
      return { title: document.value.internalNumber, counterpartyId: document.value.customerId as string | null, cancelled: false };
    } });
  const pageReady = allowed && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle";
  const ready = allowed && original.isSuccess && !original.isPlaceholderData && !original.isFetching && original.fetchStatus === "idle";
  const linked = ready ? original.data.counterpartyId : null;
  const cancelled = ready && original.data.cancelled;
  const identity = useMemo(() => ready && id && counterpartyId && (!linked || linked === counterpartyId)
    ? JSON.stringify({ origin: { kind, id }, direction, counterpartyId }) : undefined, [ready, id, kind, direction, counterpartyId, linked]);
  useLayoutEffect(() => { if (linked && linked !== counterpartyId) form.setFieldValue("counterpartyId", linked);
    onReady(identity, cancelled); return () => onReady(undefined); }, [form, linked, counterpartyId, identity, cancelled, onReady]);
  const choices = [...(pageReady ? page.data.options : [])];
  if (id && !choices.some(row => row.value === id)) choices.push({ value: id, label: ready ? original.data.title : "原合同待读取" });
  const clear = () => { setOffset(0); form.setFieldValue(["origin", "id"], undefined); form.setFieldValue("counterpartyId", undefined); onReady(undefined); };
  return <>
    <Form.Item name={["origin", "kind"]} label="原业务来源" rules={[{ required: true }]}><Select disabled={disabled} options={options({ order: "销售运输合同", service: "销售服务合同", commission: "已接受委托" })}
      onChange={next => { clear(); form.setFieldValue("direction", next === "commission" ? "payable" : "receivable"); }} /></Form.Item>
    {isCommission && <Form.Item name="direction" label="本企业账簿" rules={[{ required: true }]}><Select disabled={disabled} options={options({ payable: "采购方应付", receivable: "供应商本方应收" })} onChange={clear} /></Form.Item>}
    {isCommission && <Form.Item label="委托状态"><Select<"accepted" | "cancelled"> value={commissionState} disabled={disabled}
      options={[{ value: "accepted", label: "当前已接受" }, { value: "cancelled", label: "已取消（核对迟来费用）" }]}
      onChange={value => { clear(); setCommissionState(value); }} /></Form.Item>}
    <Form.Item name={["origin", "id"]} label={isCommission ? "原委托" : "已成交合同"} rules={[{ required: true }]}><Select disabled={disabled || !pageReady} showSearch optionFilterProp="label" options={choices}
      onChange={() => { form.setFieldValue("counterpartyId", undefined); onReady(undefined); }} /></Form.Item>
    <Button disabled={disabled || !pageReady || !offset} onClick={() => setOffset(offset - 20)}>上一页来源</Button>
    <Button disabled={disabled || !pageReady || offset + 20 >= (page.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页来源</Button>
    {!allowed ? <Alert type="info" title="取得原订单或委托读取权限后再选择来源" /> : <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>{null}</QueryState>}
    {id && allowed && <QueryState loading={original.isPending || original.isFetching} error={original.error} onRetry={() => original.refetch({ throwOnError: true })}>{null}</QueryState>}
    {cancelled && <Alert type="info" title="原委托已取消" description="须核对原接受和取消确认，并提供取消前已发生或在取消时成立的实际费用凭据，以及取消后相应方对本笔金额的确认。" />}
    <Form.Item name="counterpartyId" label={direction === "payable" ? "原供应商" : "原客户／采购企业"} rules={[{ required: true }]}>
      <SettlementDirectorySelect enterpriseId={enterpriseId} kind={direction === "payable" ? "carrier" : "customer"} disabled={disabled || !supplier} />
    </Form.Item>
    {supplier && <Alert type="info" title="选择本企业目录中的原采购企业" description="只关联已接受委托双方，服务端复核法律主体；不读取采购方内部报价。" />}
  </>;
}
function useAdditionalFeeEntry(enterpriseId: string, value: typeof AdditionalChargePublicRecord._type | undefined, readable: boolean) {
  const live = useRef({ value, readable }); live.current = { value, readable };
  return useMultimodalOriginalOperation<SettlementReceipt>({ module: "additional-charge-entry", receipt: input => {
    if (!live.current.readable) throw new DOMException("原费用读取权已变化", "AbortError");
    const result = SettlementReceiptSchema.parse(input), saved = live.current.value;
    if (result.enterprise.id !== enterpriseId || result.settlement.kind !== "charge" || result.settlement.adjustment !== null
      || !result.settlement.value.source.lineId.startsWith("additional-") || saved && (result.settlement.value.source.kind !== saved.source.kind
        || result.settlement.value.source.id !== saved.source.id || result.settlement.value.source.lineId !== saved.source.lineId)) throw new Error("返回的费用不属于本次附加依据");
    return result;
  }, lookup: input => { const found = ReceiptLookup.parse(input); return found.status === "recorded" ? { status: "recorded", receipt: SettlementReceiptSchema.parse(found.receipt) } : { status: "unavailable" }; },
    identity: receipt => {
      if (receipt.settlement.kind !== "charge") throw new Error("原结果不是附加费用");
      return { tenantId: receipt.enterprise.tenantId, enterpriseId: receipt.enterprise.id, id: receipt.settlement.value.source.lineId.slice("additional-".length) };
    } }, value?.basisId, enterpriseId);
}
function entryActions(enterpriseId: string, value: typeof AdditionalChargePublicRecord._type | undefined,
  entry: ReturnType<typeof useAdditionalFeeEntry>, readable: boolean, writable: boolean, current: boolean): CoreAdminPageAction<Values>[] {
  if (entry.unknown) return [{ id: "reconcile-fee", kind: "command", label: "核对费用准备原结果", permissions: permit("settlements:read"),
    disabled: !readable || entry.busy || !entry.ready, execute: entry.reconcile }];
  const charge = readable && entry.receipt?.settlement.kind === "charge" ? entry.receipt.settlement.value : undefined;
  if (charge) return [{ id: "original-charge", kind: "navigate", label: "查看原费用并办理确认", permissions: permit("settlements:read"),
    to: destination("settlement-detail", { enterpriseId, kind: "charges", recordId: charge.id }) }];
  return value ? [{ id: "prepare-fee", kind: "command", label: "准备实际费用", permissions: permit("settlements:prepare"),
    disabled: !current || !writable || entry.busy || !entry.ready, execute: () => entry.execute(settlementPath(enterpriseId, "charges"), { source: value.source, evidence: value.evidence }) }] : [];
}
function AdditionalChargeNewPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <AdditionalChargeEditor key={JSON.stringify([queryKey, params])} />;
}
function AdditionalChargeEditor() {
  const observer = useFinanceObserver();
  const { params, can, navigate } = useSettlementNavigation(), enterpriseId = SettlementId.parse(params.enterpriseId), { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const readable = Boolean(session.data) && session.isCurrent("multimodal") && can("settlements:read"), confirmable = !observer && readable && can("settlements:confirm") && can("billing:read");
  const scope = useRef({ readable, confirmable, tenantId: session.data?.tenantId }); scope.current = { readable, confirmable, tenantId: session.data?.tenantId };
  const [form] = Form.useForm<Values>(), [sourceReady, setSourceReady] = useState<string>(), [prepared, setPrepared] = useState<Preparation>(), [preparedInput, setPreparedInput] = useState<string>();
  const [cancelledCommission, setCancelledCommission] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false), [previewError, setPreviewError] = useState<unknown>(), [ruleOffset, setRuleOffset] = useState(0), [ruleSearch, setRuleSearch] = useState("");
  const lifetime = useRef(new AbortController()), previewGeneration = useRef(0), inFlight = useRef(false);
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; ++previewGeneration.current;
    return () => { controller.abort(); ++previewGeneration.current; }; }, [request]);
  const onSourceReady = useCallback((value: string | undefined, cancelled = false) => {
    setSourceReady(value); setCancelledCommission(Boolean(value && cancelled));
    if (value && cancelled && form.getFieldValue("agreementKind") !== "counterparty_confirmation")
      form.setFieldValue("agreementKind", "counterparty_confirmation");
  }, [form]);
  const observed = (Form.useWatch([], form) ?? {}) as Values, direction = observed.direction ?? "receivable";
  const rules = useQuery({ queryKey: [...queryKey, "additional-charge-rules", enterpriseId, direction, ruleOffset, ruleSearch], enabled: confirmable,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = PricingRulePage.parse(await request(`/enterprises/${enterpriseId}/billing/rules`, { params: { state: "published", direction: direction === "receivable" ? "sales" : "purchase", offset: ruleOffset, limit: 20, search: ruleSearch }, signal }));
      if (value.rows.some(row => row.tenantId !== scope.current.tenantId || row.enterpriseId !== enterpriseId)) throw new Error("附加费收费配置不属于本企业"); return value;
    } });
  const rulesReady = confirmable && rules.isSuccess && !rules.isPlaceholderData && !rules.isFetching && rules.fetchStatus === "idle";
  const choices = rulesReady ? rules.data.rows.filter(row => row.state === "published" && row.direction === (direction === "receivable" ? "sales" : "purchase") && row.snapshot?.charge.category !== "compensation") : [];
  const selectedRule = choices.find(row => row.id === observed.ruleId), path = settlementPath(enterpriseId, "additional-charge-bases");
  const operation = useMultimodalOriginalOperation<BasisReceipt>({ module: "additional-charge-basis", receipt: input => {
    if (!scope.current.readable) throw new DOMException("原附加费读取权已变化", "AbortError");
    const value = AdditionalChargeReceipt.parse(input);
    if (value.enterpriseId !== enterpriseId || value.value.basis.enterpriseId !== enterpriseId || value.value.basis.tenantId !== scope.current.tenantId)
      throw new Error("返回的附加费依据不属于本企业"); return value;
  }, lookup: input => { const result = AdditionalChargeReceiptLookup.parse(input); return result.status === "recorded" ? result : { status: "unavailable" }; },
    identity: value => ({ id: value.value.basisId, tenantId: value.value.basis.tenantId, enterpriseId: value.enterpriseId, subjectId: value.value.confirmedBy }),
    recovery: { lookup: (originalRequest, id) => originalRequest(`${path}/operations/${id}`) } }, undefined, enterpriseId);
  const receipt = readable ? operation.receipt : undefined, entry = useAdditionalFeeEntry(enterpriseId, receipt?.value, readable);
  let changed = Boolean(prepared);
  try { changed = Boolean(prepared && (preparedInput !== JSON.stringify(sourceInput(observed)) || sourceReady !== JSON.stringify({ origin: observed.origin, direction: observed.direction, counterpartyId: observed.counterpartyId }))); } catch { /* 未完整填写继续保留输入。 */ }
  const locked = !confirmable || previewBusy || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || entry.busy || entry.unknown;
  const editor = useCoreForm({ form, permissions: permit("settlements:confirm"), disabled: locked || !prepared || changed || Boolean(prepared.existingChargeId), onSave: async value => {
    if (!scope.current.confirmable || !prepared || changed || !sourceReady || preparedInput !== JSON.stringify(sourceInput(value))) throw new Error("原合同、价税或办理权限已变化，请保留输入重新核对");
    const body = ConfirmAdditionalCharge.omit({ operationId: true }).parse({ ...sourceInput(value), expectedVersion: prepared.expectedVersion,
      sourceFingerprint: prepared.sourceFingerprint, evidence: value.evidence });
    return operation.execute(path, body);
  } });
  const preview = async () => {
    if (locked || inFlight.current || !sourceReady || !rulesReady || !selectedRule) throw new Error("请先读取真实原合同、往来方和本企业发布配置");
    const generation = previewGeneration.current, signal = lifetime.current.signal;
    inFlight.current = true; setPreviewBusy(true); setPreviewError(undefined); setPrepared(undefined); setPreparedInput(undefined);
    try {
      const input = sourceInput(form.getFieldsValue()), value = AdditionalChargePreparation.parse(await request(`${path}/prepare`, { method: "post", data: input, signal, retryAuthentication: false }));
      signal.throwIfAborted();
      if (generation !== previewGeneration.current || !scope.current.confirmable) throw new DOMException("本次页面或办理权限已变化", "AbortError");
      if (value.enterpriseId !== enterpriseId || value.basis.tenantId !== scope.current.tenantId || value.mapping.ruleId !== input.ruleId
        || value.basis.origin.kind !== input.origin.kind || value.basis.origin.id !== input.origin.id || value.basis.direction !== input.direction
        || value.basis.counterpartyId !== input.counterpartyId || JSON.stringify(value.details) !== JSON.stringify(input.details)
        || JSON.stringify(sourceInput(form.getFieldsValue())) !== JSON.stringify(input)) throw new Error("返回的附加费依据与本次原合同及输入不一致");
      setPrepared(value); setPreparedInput(JSON.stringify(input));
    } catch (error) { if (generation === previewGeneration.current) setPreviewError(error); throw error; }
    finally { if (generation === previewGeneration.current) { inFlight.current = false; setPreviewBusy(false); } }
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回企业财务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对附加费核准原结果", permissions: permit("settlements:read"), disabled: !readable || operation.busy || !operation.ready, execute: operation.reconcile });
  else if (!receipt) actions.push({ id: "preview", kind: "command", label: "核对原条件与价税", permissions: permit("settlements:confirm"), disabled: locked || !sourceReady || !selectedRule, execute: preview },
    { id: "confirm", kind: "save", label: "财务确认本笔附加依据", permissions: permit("settlements:confirm"), form, onSave: editor.submit, disabled: locked || !prepared || changed || Boolean(prepared.existingChargeId) });
  if (receipt) actions.push({ id: "history", kind: "navigate", label: "查看不可变依据历史", permissions: permit("settlements:read"), to: destination(historyPageId, { enterpriseId, basisId: receipt.value.basisId }) });
  actions.push(...entryActions(enterpriseId, receipt?.value, entry, readable, !observer && readable && can("settlements:prepare"), Boolean(receipt)));
  const field = (name: keyof Values, label: string, max = 1600, required = true) => <Form.Item name={name} label={label} rules={[{ required }, { max }]}><Input.TextArea disabled={locked} maxLength={max} /></Form.Item>;
  const date = (name: keyof Values, label: string, required = true) => <Form.Item name={name} label={label} rules={[{ required }]}><DatePicker showTime disabled={locked} /></Form.Item>;
  const requestedKind = ["order", "service", "commission"].includes(params.sourceKind) ? params.sourceKind as NonNullable<Values["origin"]>["kind"] : "order";
  const initial: Values = { origin: { kind: requestedKind, ...(SettlementId.safeParse(params.sourceId).success ? { id: params.sourceId } : {}) },
    direction: params.direction === "payable" && requestedKind === "commission" ? "payable" : "receivable", agreementKind: "counterparty_confirmation", category: "waiting",
    ...(SettlementId.safeParse(params.counterpartyId).success ? { counterpartyId: params.counterpartyId } : {}) };
  return <><UnsavedChangesGuard dirty={editor.dirty || operation.unknown || entry.unknown} busy={editor.busy || previewBusy || operation.busy || entry.busy} />
    <RecordDetailLayout title="附加与迟来费用" onBack={() => navigate("settlements-enterprise", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {!readable && <Alert type="warning" title="当前无本企业财务读取权" />}
      {Boolean(operation.failure || entry.failure || previewError || editor.error) && <Alert type="error" title="本次办理尚未确认成功" description={transportOperationFailure(operation.failure || entry.failure || previewError || editor.error)} />}
      {(operation.unknown || entry.unknown) && <Alert type="warning" title="保留本次原操作号继续核对" description={operation.operationId ?? entry.operationId} />}
      {receipt && <Alert type="success" title="本笔附加费用依据已确认" description="仍需准备并确认原实际费用，才进入应收应付；未办理费用将保留结单待处理事项。" />}
      {entry.receipt && <Alert type="info" title="已取得费用准备原结果" description="进入原费用详情核对并确认，收付款、核销和发票继续分别办理。" />}
      <Form form={form} layout="vertical" initialValues={initial} {...editor.formProps} hidden={!readable}>
        <RecordDetailStack>
          <FormSection title="真实原合同与收费主体"><OriginalContractFields enterpriseId={enterpriseId} disabled={locked} onReady={onSourceReady} /></FormSection>
          <FormSection title="本笔费用条件与凭据">
            <Form.Item name="category" label="附加费用类型" rules={[{ required: true }]}><Select disabled={locked} options={options(categoryLabels)} /></Form.Item>
            {field("description", "本笔费用说明", 300)}{field("appliesWhen", "原适用条件及承担范围")}
            {date("startedAt", "实际起始时间")}{date("endedAt", "实际截止时间", ["waiting", "storage", "container"].includes(observed.category ?? ""))}
            {field("startEvidence", "起始事件凭据")}{field("endEvidence", "截止事件凭据", 1600, Boolean(observed.endedAt) || ["waiting", "storage", "container"].includes(observed.category ?? ""))}
            {field("freeRule", "原免计规则（无免计须明确说明）")}{field("rateOrActualBasis", "原约定费率或本笔实际费用依据")}
            {date("occurredAt", "本笔费用实际发生时间")}{date("dueAt", "原明确到期时间")}{field("dueEvidence", "到期规则与触发依据")}
          </FormSection>
          <FormSection title="合同条款或相应确认">
            <Form.Item name="agreementKind" label="收费成立依据" rules={[{ required: true }]}><Select disabled={locked || cancelledCommission} options={options({ counterparty_confirmation: "已取得相应方新增收费确认", contract_term: "原接受合同已有明确条款" })} /></Form.Item>
            {field("reference", "原协议或条款凭据编号", 160)}{field("lineKey", "本协议内唯一费用行标识", 160)}{field("terms", "原明确收费条款及范围")}
            {observed.agreementKind === "counterparty_confirmation" && <>{field("confirmedBy", "相应确认人", 160)}{date("confirmedAt", "相应确认时间")}{field("confirmationEvidence", "相应方确认原凭据")}</>}
            <Alert type="info" title="通知不代表同意收费" description="财务核原条款或真实确认凭据后办理，不以客户余额、运输变更或当前费率替代原约定。" />
          </FormSection>
          <FormSection title="本企业收费科目及实际价税">
            <Input value={ruleSearch} disabled={locked} aria-label="搜索本企业收费配置" placeholder="收费规则名称或编码" maxLength={160} onChange={event => { setRuleSearch(event.target.value); setRuleOffset(0); }} />
            <Form.Item name="ruleId" label="本企业已发布收费配置" rules={[{ required: true }]}><Select disabled={locked || !rulesReady} options={choices.map(row => ({ value: row.id, label: `${row.name} · v${row.version}` }))} /></Form.Item>
            <Button disabled={locked || !rulesReady || !ruleOffset} onClick={() => setRuleOffset(ruleOffset - 20)}>上一页配置</Button>
            <Button disabled={locked || !rulesReady || ruleOffset + 20 >= (rules.data?.total ?? 0)} onClick={() => setRuleOffset(ruleOffset + 20)}>下一页配置</Button>
            {confirmable && <QueryState loading={rules.isPending || rules.isFetching} error={rules.error} onRetry={() => rules.refetch({ throwOnError: true })}>{null}</QueryState>}
            {[["net", "实际未税额"], ["tax", "实际税额"], ["gross", "实际含税额"]].map(([name, label]) => <Form.Item key={name} name={name} label={`${label}（元）`} rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,23})\.\d{2}$/, message: "填写准确的两位小数金额" }]}><Input disabled={locked} inputMode="decimal" maxLength={27} /></Form.Item>)}
            {field("evidence", "财务核原凭据、金额与主体的确认说明")}
          </FormSection>
          {prepared && !receipt && <RecordFacts items={[{ key: "contract", label: "原接受版本", value: `${prepared.basis.contract.kind} · v${prepared.basis.contract.version} · 修订${prepared.basis.contract.revision}` },
            ...(prepared.basis.cancellation ? [{ key: "cancelled", label: "原取消生效", value: `${at(prepared.basis.cancellation.effectiveAt)} · 修订 ${prepared.basis.cancellation.revision}` }] : []),
            { key: "seller", label: "销售方", value: prepared.basis.seller.legalName }, { key: "buyer", label: "购买方", value: prepared.basis.buyer.legalName },
            { key: "amounts", label: "本次原实际价税", value: `未税 ${prepared.details.amounts.net}，税额 ${prepared.details.amounts.tax}，含税 ${prepared.details.amounts.gross} 元` },
            { key: "account", label: "本企业科目", value: prepared.basis.direction === "receivable" ? prepared.mapping.charge.revenueAccount : prepared.mapping.charge.expenseAccount },
            { key: "tax", label: "原税务配置", value: prepared.mapping.tax.name }]} />}
          {changed && !receipt && <Alert type="warning" title="当前输入或原来源已变化" description="保留金额与凭据，重新核对原条件与价税后再确认。" />}
          {prepared?.existingChargeId && <Alert type="warning" title="本来源已有原费用" description="后续更正进入原费用调整，不能覆盖已有费用和票据。" />}
        </RecordDetailStack>
      </Form>
    </RecordDetailLayout></>;
}
function AdditionalChargeListPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <AdditionalChargeListView key={JSON.stringify([queryKey, params])} />;
}
function AdditionalChargeListView() {
  const observer = useFinanceObserver();
  const { params, can, navigate } = useSettlementNavigation(), enterpriseId = SettlementId.parse(params.enterpriseId),
    { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<Values>();
  const [sourceReady, setSourceReady] = useState<string>(), [offset, setOffset] = useState(0);
  const onReady = useCallback((value: string | undefined) => setSourceReady(value), []);
  const observed = (Form.useWatch([], form) ?? {}) as Values, tenantId = session.data?.tenantId;
  const readable = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const identity = JSON.stringify({ origin: { kind: observed.origin?.kind, id: observed.origin?.id }, direction: observed.direction, counterpartyId: observed.counterpartyId });
  const parsed = AdditionalChargeListQuery.safeParse({ sourceKind: observed.origin?.kind, sourceId: observed.origin?.id,
    direction: observed.direction, counterpartyId: observed.counterpartyId, offset, limit: 20 });
  const ready = readable && sourceReady === identity && parsed.success, input = parsed.success ? parsed.data : undefined;
  useEffect(() => { setOffset(0); }, [identity]);
  const page = useQuery({ queryKey: [...queryKey, "additional-charge-list", tenantId, enterpriseId, identity, offset], enabled: ready,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!ready || !input) throw new Error("请先读取准确原合同与往来主体");
      const value = AdditionalChargeList.parse(await request(settlementPath(enterpriseId, "additional-charge-bases"), { params: input, signal }));
      if (value.enterpriseId !== enterpriseId || value.origin.kind !== input.sourceKind || value.origin.id !== input.sourceId
        || value.direction !== input.direction || value.counterpartyId !== input.counterpartyId || value.rows.length > value.total
        || value.rows.some(row => row.value.enterpriseId !== enterpriseId || row.value.basis.tenantId !== tenantId
          || row.value.basis.origin.kind !== input.sourceKind || row.value.basis.origin.id !== input.sourceId
          || row.value.basis.direction !== input.direction || row.value.basis.counterpartyId !== input.counterpartyId
          || row.value.basis.business.kind !== value.business.kind || row.value.basis.business.id !== value.business.id))
        throw new Error("附加费清单不属于本次原合同与交易关系");
      return value;
    } });
  const current = ready && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle";
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回企业财务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) },
    { id: "refresh", kind: "command", label: "刷新核准依据", permissions: permit("settlements:read"), disabled: !ready || page.isFetching,
      execute: () => page.refetch({ throwOnError: true }) },
    { ...additionalChargeNewAction(enterpriseId), label: "核准新的附加费用", disabled: observer || !readable || !can("settlements:confirm"),
      to: destination(newPageId, { enterpriseId, ...(ready && input ? { sourceKind: input.sourceKind, sourceId: input.sourceId, direction: input.direction, counterpartyId: input.counterpartyId } : {}) }) }];
  const initial: Values = { origin: { kind: "order" }, direction: "receivable" };
  return <RecordDetailLayout title="附加费用核准清单" onBack={() => navigate("settlements-enterprise", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
    {!readable ? <Alert type="warning" title="当前无本企业财务读取权" /> : <>
      <Form form={form} layout="vertical" initialValues={initial}>
        <FormSection title="查询原合同"><OriginalContractFields enterpriseId={enterpriseId} disabled={!readable} onReady={onReady} /></FormSection>
      </Form>
      {!ready && <Alert type="info" title="选择原合同和本企业往来主体，查看已核准的附加费用" />}
      {ready && <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>{null}</QueryState>}
      {current && <ListSection title="当前核准依据"><Table rowKey={row => row.value.basisId} dataSource={page.data.rows}
        pagination={{ current: offset / 20 + 1, pageSize: 20, total: page.data.total, onChange: next => setOffset((next - 1) * 20) }}
        columns={[{ title: "附加费用", key: "description", render: (_, row) => `${row.value.details.description} · v${row.value.version}` },
          { title: "核准价税", key: "amounts", render: (_, row) => `未税 ${row.value.details.amounts.net}，税额 ${row.value.details.amounts.tax}，含税 ${row.value.details.amounts.gross} 元` },
          { title: "原协议依据", key: "agreement", render: (_, row) => `${row.value.details.agreement.reference} · ${row.value.details.agreement.lineKey}` },
          { title: "原费用状态", key: "charge", render: (_, row) => row.charge ? ({ draft: "已准备，待确认", confirmed: "已确认入账", void: "原费用已作废" }[row.charge.state]) : "待准备实际费用" },
          { title: "操作", key: "actions", render: (_, { value, charge }) => <>
            <Button onClick={() => navigate(historyPageId, { enterpriseId, basisId: value.basisId })}>查看依据与办理</Button>
            {charge && <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "charges", recordId: charge.id })}>查看原费用</Button>}
          </> }]} /></ListSection>}
    </>}
  </RecordDetailLayout>;
}
function AdditionalChargeHistoryPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <AdditionalChargeHistoryView key={JSON.stringify([queryKey, params])} />;
}
function AdditionalChargeHistoryView() {
  const observer = useFinanceObserver();
  const { params, can, navigate } = useSettlementNavigation(), enterpriseId = SettlementId.parse(params.enterpriseId), basisId = SettlementId.parse(params.basisId),
    { request, queryKey } = useCoreRequest(), session = useCoreSession(), [offset, setOffset] = useState(0);
  const readable = Boolean(session.data) && session.isCurrent("multimodal") && can("settlements:read");
  const page = useQuery({ queryKey: [...queryKey, "additional-charge-history", enterpriseId, basisId, offset], enabled: readable, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = AdditionalChargeHistory.parse(await request(settlementPath(enterpriseId, `additional-charge-bases/${basisId}`), { params: { offset, limit: 20 }, signal }));
    if (value.enterpriseId !== enterpriseId || value.basisId !== basisId || value.rows.some(row => row.enterpriseId !== enterpriseId || row.basisId !== basisId
      || row.basis.tenantId !== session.data?.tenantId)) throw new Error("附加费历史不属于本次原范围"); return value;
  } });
  const current = readable && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle", latest = current && offset === 0 ? page.data.rows[0] : undefined;
  const entry = useAdditionalFeeEntry(enterpriseId, latest, readable);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回企业财务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) },
    { id: "refresh", kind: "command", label: "刷新原依据", permissions: permit("settlements:read"), disabled: !readable || entry.busy, execute: () => page.refetch({ throwOnError: true }) },
    ...entryActions(enterpriseId, latest, entry, readable, !observer && readable && can("settlements:prepare"), current)];
  return <><UnsavedChangesGuard dirty={entry.unknown} busy={entry.busy} />
    <RecordDetailLayout title="附加费用原依据" onBack={() => navigate("settlements-enterprise", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {readable && <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>{null}</QueryState>}
      {Boolean(entry.failure) && <Alert type="error" title="原费用准备尚未确认成功" description={transportOperationFailure(entry.failure)} />}
      {entry.unknown && <Alert type="warning" title="保留费用准备原号继续核对" description={entry.operationId} />}
      {current && <ListSection title="不可变财务核准历史"><Table rowKey="id" dataSource={page.data.rows} pagination={{ current: offset / 20 + 1, pageSize: 20, total: page.data.total, onChange: next => setOffset((next - 1) * 20) }}
        columns={[{ title: "本版依据", key: "version", render: (_, row) => `v${row.version} · ${row.details.description}` },
          { title: "实际价税", key: "amounts", render: (_, row) => `未税 ${row.details.amounts.net}，税额 ${row.details.amounts.tax}，含税 ${row.details.amounts.gross} 元` },
          { title: "原确认凭据", key: "agreement", render: (_, row) => `${row.details.agreement.reference} · ${row.details.agreement.lineKey}` },
          { title: "原科目", key: "account", render: (_, row) => row.basis.direction === "receivable" ? row.mapping.charge.revenueAccount : row.mapping.charge.expenseAccount },
          { title: "财务确认", key: "confirmed", render: (_, row) => `${row.confirmedBy} · ${at(row.confirmedAt)}` }]} /></ListSection>}
    </RecordDetailLayout></>;
}
export function additionalChargePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: listPageId, path: "/enterprises/:enterpriseId/settlements/additional-charge-bases", title: "附加费用核准清单", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: AdditionalChargeListPage },
    { id: newPageId, path: "/enterprises/:enterpriseId/settlements/additional-charges/new", title: "附加与迟来费用", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: AdditionalChargeNewPage },
    { id: historyPageId, path: "/enterprises/:enterpriseId/settlements/additional-charge-bases/:basisId", title: "附加费用原依据", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: AdditionalChargeHistoryPage }];
}
export function additionalChargeNewAction(enterpriseId: string): Extract<CoreAdminPageAction<unknown>, { kind: "navigate" }> {
  return { id: "additional-charge-new", kind: "navigate", label: "附加与迟来费用", permissions: permit("settlements:confirm"), to: destination(newPageId, { enterpriseId }) };
}
export function additionalChargeListAction(enterpriseId: string): CoreAdminPageAction<unknown> {
  return { id: "additional-charge-list", kind: "navigate", label: "附加与迟来费用", permissions: permit("settlements:read"), to: destination(listPageId, { enterpriseId }) };
}
export function additionalChargeFromChargeAction(enterpriseId: string, value: Charge): CoreAdminPageAction<unknown> | undefined {
  if (value.enterpriseId !== enterpriseId || !["order", "service", "commission"].includes(value.source.kind)) return;
  if (value.source.lineId.startsWith("additional-")) {
    const basisId = SettlementId.safeParse(value.source.lineId.slice("additional-".length));
    if (!basisId.success) return;
    return { id: "additional-charge-history", kind: "navigate", label: "查看附加费原依据", permissions: permit("settlements:read"), to: destination(historyPageId, { enterpriseId, basisId: basisId.data }) };
  }
  return { id: "additional-charge-new", kind: "navigate", label: "附加与迟来费用", permissions: permit("settlements:confirm"),
    to: destination(newPageId, { enterpriseId, sourceKind: value.source.kind, sourceId: value.source.id, direction: value.direction, counterpartyId: value.counterpartyId }) };
}

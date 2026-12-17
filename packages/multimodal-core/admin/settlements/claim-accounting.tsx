/** 原理赔科目及价税办理；只用已读发布规则和原服务金额，unknown保留原号，页面不确认付款或税票。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { Dayjs } from "dayjs";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, Input, QueryState, Select, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { PricingRulePage } from "../../src/billing/contracts";
import { ClaimAccountingHistory, ClaimAccountingPreparation, ClaimAccountingReceipt, ClaimAccountingReceiptLookup,
  ConfirmClaimAccounting, PrepareClaimAccounting, type ClaimAccountingPublicRecord } from "../../src/settlements/claim-accounting/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { unitLabels } from "../billing/shared";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";

const pageId = "settlement-claim-accounting";
type Values = { ruleId: string; measurementEvidence: string; quantity?: string; weightTonnes?: string; actualWeightKg?: string;
  volumeCubicMetres?: string; distanceKm?: string; storagePeriod?: [Dayjs | null, Dayjs | null];
  net: string; tax: string; gross: string; externalReference: string; evidence: string };
const sourceFields = (value: Partial<Values>) => ({ ruleId: value.ruleId, measurements: {
  quantity: value.quantity || null, weightTonnes: value.weightTonnes || null, actualWeightKg: value.actualWeightKg || null,
  volumeCubicMetres: value.volumeCubicMetres || null, distanceKm: value.distanceKm || null,
  storageStart: value.storagePeriod?.[0]?.toISOString() ?? null, storageEnd: value.storagePeriod?.[1]?.toISOString() ?? null,
  evidence: value.measurementEvidence } });
const sourceInput = (value: Partial<Values>) => PrepareClaimAccounting.parse(sourceFields(value));
function ClaimAccountingPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <ClaimAccountingEditor key={JSON.stringify([queryKey, params])} />;
}
function ClaimAccountingEditor() {
  const { params, navigate, can } = useSettlementNavigation(), enterpriseId = z.string().uuid().parse(params.enterpriseId),
    claimId = z.string().uuid().parse(params.claimId), { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const tenantId = session.data?.tenantId, readable = Boolean(tenantId) && can("settlements:read"), billingReadable = readable && can("billing:read"),
    calculable = billingReadable && can("billing:calculate"), confirmable = calculable && can("settlements:confirm");
  const scope = useRef({ readable, billingReadable, confirmable, tenantId }); scope.current = { readable, billingReadable, confirmable, tenantId };
  const [form] = Form.useForm<Values>(), [source, setSource] = useState<ClaimAccountingPreparation>(), [preparedInput, setPreparedInput] = useState<string>();
  const [previewBusy, setPreviewBusy] = useState(false), [previewError, setPreviewError] = useState<unknown>(), [resolvedFormError, setResolvedFormError] = useState<unknown>();
  const [successorDraft, setSuccessorDraft] = useState(false);
  const [ruleSearch, setRuleSearch] = useState(""), [ruleOffset, setRuleOffset] = useState(0), [offset, setOffset] = useState(0);
  const generation = useRef(0), lifetime = useRef(new AbortController()), previewInFlight = useRef(false);
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller;
    ++generation.current; previewInFlight.current = false; setSource(undefined); setPreparedInput(undefined); setPreviewBusy(false); setPreviewError(undefined);
    return () => { controller.abort(); ++generation.current; }; }, [request]);
  const path = settlementPath(enterpriseId, `claims/${claimId}/accounting`), key = [...queryKey, "claim-accounting", enterpriseId, claimId, offset];
  const history = useQuery({ queryKey: key, enabled: readable, queryFn: async ({ signal }) => {
    const value = ClaimAccountingHistory.parse(await request(path, { params: { offset, limit: 20 }, signal }));
    if (value.enterpriseId !== enterpriseId || value.claimId !== claimId || value.rows.some(row => row.enterpriseId !== enterpriseId || row.claimId !== claimId
      || row.basis.tenantId !== tenantId || row.basis.enterpriseId !== enterpriseId || row.basis.claimId !== claimId))
      throw new Error("返回的理赔财务依据不属于当前原范围"); return value;
  } });
  const rules = useQuery({ queryKey: [...queryKey, "claim-accounting-rules", enterpriseId, ruleSearch, ruleOffset], enabled: billingReadable, queryFn: async ({ signal }) => {
    const page = PricingRulePage.parse(await request(`/enterprises/${enterpriseId}/billing/rules`, { params: { state: "published", search: ruleSearch, offset: ruleOffset, limit: 20 }, signal }));
    if (page.rows.some(row => row.tenantId !== tenantId || row.enterpriseId !== enterpriseId)) throw new Error("返回的计费规则不属于当前租户或企业"); return page;
  } });
  const operation = useMultimodalOriginalOperation<ClaimAccountingReceipt>({ module: "claim-accounting", receipt: input => {
    if (!scope.current.readable) throw new DOMException("当前原理赔读取权已变化", "AbortError");
    const value = ClaimAccountingReceipt.parse(input);
    if (value.enterpriseId !== enterpriseId || value.value.claimId !== claimId || value.value.basis.tenantId !== scope.current.tenantId)
      throw new Error("返回的原收据不属于当前理赔范围");
    return value;
  },
    lookup(input) { const value = ClaimAccountingReceiptLookup.parse(input); return value.status === "recorded" ? value : { status: "unavailable" }; },
    identity: value => ({ tenantId: value.value.basis.tenantId, enterpriseId: value.enterpriseId, id: value.value.claimId, subjectId: value.value.confirmedBy }),
    recovery: { lookup: (originalRequest, operationId) => originalRequest(settlementPath(enterpriseId, `claim-accounting/operations/${operationId}`)) }
  }, claimId, enterpriseId);
  const receipt = readable ? operation.receipt : undefined;
  const observed = Form.useWatch([], form) as Partial<Values> | undefined, ruleId = observed?.ruleId, measurementEvidence = observed?.measurementEvidence;
  const current = readable && history.isSuccess && !history.isPlaceholderData && !history.isFetching && history.fetchStatus === "idle" && !history.error
    && (!receipt || history.data.total >= receipt.value.version);
  const rulesReady = billingReadable && rules.isSuccess && !rules.isPlaceholderData && !rules.isFetching && rules.fetchStatus === "idle" && !rules.error;
  const choices = rulesReady ? rules.data.rows.filter(row => row.snapshot?.charge.category === "compensation" && row.state === "published"
    && (row.snapshot.tax.treatment !== "external_only" || row.unit === "fixed")) : [];
  const selectedRule = choices.find(row => row.id === ruleId), unit = selectedRule?.unit;
  const currentInput = PrepareClaimAccounting.safeParse(sourceFields(observed ?? {}));
  const changed = Boolean(!receipt && source && (source.expectedVersion !== history.data?.total || !currentInput.success || preparedInput !== JSON.stringify(currentInput.data)));
  const locked = !current || previewBusy || operation.busy || !operation.ready || operation.unknown || Boolean(operation.receipt) || !confirmable;
  const editor = useCoreForm({ form, permissions: permit("settlements:confirm"), disabled: locked || !source || changed || Boolean(source.existingChargeId), onSave: async value => {
    if (!source || !current || !confirmable || changed || preparedInput !== JSON.stringify(sourceInput(value))) throw new Error("原理赔、计费依据或办理权限已变化，请保留输入并重新核对");
    const body = ConfirmClaimAccounting.omit({ operationId: true }).parse({ ...sourceInput(value), expectedClaimRevision: source.basis.claimRevision,
      expectedVersion: source.expectedVersion, sourceFingerprint: source.sourceFingerprint, amounts: { net: value.net, tax: value.tax, gross: value.gross },
      externalReference: value.externalReference, evidence: value.evidence });
    return operation.execute(path, body);
  } });
  const formError = !receipt && editor.error !== resolvedFormError ? editor.error : undefined;
  const preview = async () => {
    if (locked || previewInFlight.current || !rulesReady || !selectedRule) throw new Error("请先选择当前已读的发布赔付规则并补本次计量依据");
    const opening = generation.current, signal = lifetime.current.signal;
    previewInFlight.current = true; setPreviewBusy(true); setPreviewError(undefined); setSource(undefined); setPreparedInput(undefined);
    try {
      const input = sourceInput(form.getFieldsValue());
      const value = ClaimAccountingPreparation.parse(await request(`${path}/prepare`, { method: "post", data: input, signal, retryAuthentication: false }));
      signal.throwIfAborted();
      if (opening !== generation.current || !scope.current.confirmable || !scope.current.billingReadable)
        throw new DOMException("本次理赔页面或办理权限已变化，请重新核对", "AbortError");
      if (value.enterpriseId !== enterpriseId || value.claimId !== claimId || value.basis.claimId !== claimId || value.basis.enterpriseId !== enterpriseId
        || value.basis.tenantId !== scope.current.tenantId || value.calculation.ruleId !== input.ruleId
        || JSON.stringify(value.calculation.measurements) !== JSON.stringify(input.measurements) || JSON.stringify(sourceInput(form.getFieldsValue())) !== JSON.stringify(input))
        throw new Error("返回的理赔、发布规则或计量依据与本次准备不一致");
      setSource(value); setPreparedInput(JSON.stringify(input));
      if (value.calculation.status === "ready") { const amounts = value.calculation.amounts, values = form.getFieldsValue();
        form.setFieldsValue({ ...(!values.net ? { net: amounts.net } : {}), ...(!values.tax ? { tax: amounts.tax } : {}), ...(!values.gross ? { gross: amounts.gross } : {}) }); }
    } catch (error) { if (opening === generation.current) setPreviewError(error); throw error; }
    finally { if (opening === generation.current) { previewInFlight.current = false; setPreviewBusy(false); } }
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回企业账务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) },
    { id: "refresh", kind: "command", label: "刷新原依据历史", slot: "tools", intent: "refresh", permissions: permit("settlements:read"),
      disabled: !readable || previewBusy || operation.busy, execute: () => history.refetch({ throwOnError: true }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对本次原结果", permissions: permit("settlements:read"), disabled: !readable || !operation.ready || operation.busy,
    execute: async () => { const result = await operation.reconcile(); setResolvedFormError(() => editor.error); editor.markClean(); return result; } });
  else if (receipt) actions.push({ id: "next", kind: "command", label: "准备后继依据", permissions: permit("settlements:confirm"),
    disabled: !current || !confirmable || !operation.ready || operation.busy || previewBusy, execute: async () => {
      if (!scope.current.confirmable) throw new Error("当前尚无准备后继理赔依据的权限");
      operation.prepareNext(); setSuccessorDraft(true); setSource(undefined); setPreparedInput(undefined); setPreviewError(undefined); setResolvedFormError(() => editor.error);
      editor.formProps.onValuesChange?.({}, form.getFieldsValue(true));
    } });
  else if (!operation.receipt) actions.push({ id: "preview", kind: "command", label: "核对发布科目与价税", disabled: locked || !selectedRule || !measurementEvidence || !rulesReady,
    permissions: permit("settlements:confirm"), execute: preview }, { id: "save", kind: "save", label: "确认本笔理赔财务依据", permissions: permit("settlements:confirm"),
    disabled: locked || !source || changed || Boolean(source.existingChargeId), form, onSave: editor.submit });
  const measurementField = (name: keyof Values, label: string) => <Form.Item name={name} label={label} extra="未核计量留空，实际为零时填写0。"
    rules={[{ pattern: /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, message: "填写最多12位整数、6位小数的非负计量" }]}>
    <Input disabled={locked || !selectedRule} inputMode="decimal" maxLength={19} /></Form.Item>;
  return <><UnsavedChangesGuard dirty={editor.dirty || operation.unknown || successorDraft && !receipt} busy={editor.busy || operation.busy || previewBusy} />
    {!readable && <Alert type="warning" title="当前无权读取本笔理赔财务依据" description="恢复读取权限后可用原操作号核对结果，原输入和操作号保持。" />}
    <Form form={form} layout="vertical" {...editor.formProps} hidden={!readable}>
    <RecordDetailLayout title="理赔科目与价税" onBack={() => navigate("settlements-enterprise", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {readable && <QueryState loading={history.fetchStatus !== "paused" && (history.isPending || history.isFetching || history.isPlaceholderData)} error={history.error}
        onRetry={() => history.refetch({ throwOnError: true })}>{history.fetchStatus === "paused" ? <Alert type="info" title="原理赔依据读取已暂停，恢复连接后请重新核对" /> : null}</QueryState>}
      {Boolean(operation.failure || previewError || formError) && <Alert type="error" title="本次依据尚未确认成功" description={transportOperationFailure(operation.failure || previewError || formError)} />}
      {operation.unknown && <Alert type="warning" title="本次结果待核" description={`保留原操作号 ${operation.operationId}，继续核对原结果。`} />}
      {receipt && <Alert type="success" title="本次理赔财务依据已保存" description={`原依据版本 ${receipt.value.version}；确认科目和价税后，从原实际费用入口办理入账。`} />}
      {billingReadable && !calculable && <Alert type="info" title="当前尚无计费试算权限" description="准备和确认新的理赔价税须有原计费试算权限；已记录原结果仍可回读。" />}
      <RecordDetailStack>
        <FormSection title="本笔理赔的发布依据">
          <Input value={ruleSearch} disabled={!rulesReady || previewBusy || operation.busy} aria-label="搜索已发布赔付规则" placeholder="规则名称或编码" maxLength={160}
            onChange={event => { setRuleSearch(event.target.value); setRuleOffset(0); }} />
          <Form.Item name="ruleId" label="已发布赔付规则" rules={[{ required: true }]}><Select disabled={locked || !rulesReady}
            options={choices.map(row => ({ value: row.id, label: `${row.name} · ${row.direction === "sales" ? "本企业赔付科目" : "供应商追偿科目"} · ${unitLabels[row.unit]} · v${row.version}` }))} /></Form.Item>
          <Button disabled={!rulesReady || previewBusy || operation.busy || !ruleOffset} onClick={() => setRuleOffset(ruleOffset - 20)}>上一页规则</Button>
          <Button disabled={!rulesReady || previewBusy || operation.busy || ruleOffset + 20 >= (rules.data?.total ?? 0)} onClick={() => setRuleOffset(ruleOffset + 20)}>下一页规则</Button>
          {billingReadable ? <QueryState loading={rules.fetchStatus !== "paused" && (rules.isPending || rules.isFetching || rules.isPlaceholderData)} error={rules.error}
            onRetry={() => rules.refetch({ throwOnError: true })}>{rules.fetchStatus === "paused" ? <Alert type="info" title="赔付规则读取已暂停，恢复连接后请重新核对" /> : null}</QueryState>
            : <Alert type="warning" title="尚无本企业计费读取权" description="取得当前科目与税务读取权限后再准备本笔依据。" />}
          {unit && ["piece", "container", "vehicle", "trip", "container_day"].includes(unit) && measurementField("quantity", "本次件、箱、车或趟数")}
          {unit && ["tonne", "tonne_km", "tonne_day"].includes(unit) && measurementField("weightTonnes", "本次重量（吨）")}
          {unit === "chargeable_kg" && measurementField("actualWeightKg", "本次实际重量（千克）")}
          {unit && ["cubic_metre", "cubic_metre_day", "chargeable_kg"].includes(unit) && measurementField("volumeCubicMetres", "本次体积（立方米）")}
          {unit === "tonne_km" && measurementField("distanceKm", "本次可信里程（公里）")}
          {unit?.endsWith("_day") && <Form.Item name="storagePeriod" label="本次仓储计费期间"
            extra={`${selectedRule?.storage?.startBasis} → ${selectedRule?.storage?.endBasis}`}><DatePicker.RangePicker showTime disabled={locked || !selectedRule} /></Form.Item>}
          <Form.Item name="measurementEvidence" label="规则与本笔理赔对应依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
        </FormSection>
        {source && current && billingReadable && !receipt && <RecordFacts items={[{ key: "claim", label: "原确认理赔", value: `${claimId} · 修订 ${source.basis.claimRevision}` },
          { key: "debt", label: "本企业债务", value: source.basis.direction === "customer_compensation" ? "应付客户赔偿" : "应收供应商追偿" },
          { key: "gross", label: "双方确认原总额", value: `${source.basis.amount} 元` }, { key: "due", label: "原到期时间", value: at(source.basis.dueAt) },
          { key: "account", label: "原赔付科目", value: source.calculation.snapshot ? (source.basis.settlementDirection === "receivable" ? source.calculation.snapshot.charge.revenueAccount : source.calculation.snapshot.charge.expenseAccount) : "待核" },
          { key: "tax", label: "原税务依据", value: source.calculation.snapshot?.tax.name ?? "待核" },
          { key: "calculation", label: "发布计算价税", value: source.calculation.status === "ready" ? `未税 ${source.calculation.amounts.net}，税额 ${source.calculation.amounts.tax}，含税 ${source.calculation.amounts.gross} 元` : "特殊计税，须填写已核外部实际价税" }]} />}
        {changed && <Alert type="warning" title="准备依据已变化" description="保留当前输入，刷新历史并重新核对科目和原理赔后再确认。" />}
        {source?.existingChargeId && <Alert type="warning" title="原费用已引用本笔理赔依据" description="价税更正须沿原费用调整，已确认依据继续保留历史。" />}
        <FormSection title="财务核准的实际价税">
          {[['net', '未税额'], ['tax', '税额'], ['gross', '含税总额']].map(([name, label]) => <Form.Item key={name} name={name} label={`${label}（元）`} rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,23})\.\d{2}$/, message: "填写两位小数的实际金额" }]}>
            <Input disabled={locked} inputMode="decimal" maxLength={27} placeholder="按原依据填写" /></Form.Item>)}
          <Form.Item name="externalReference" label="核准原凭据编号或引用" rules={[{ required: true }, { max: 191 }]}><Input disabled={locked} maxLength={191} /></Form.Item>
          <Form.Item name="evidence" label="科目与价税确认说明" rules={[{ required: true }, { max: 1600 }]}><Input.TextArea disabled={locked} maxLength={1600} /></Form.Item>
        </FormSection>
        {current && <CoreList<z.infer<typeof ClaimAccountingPublicRecord>> query={history} queryKey={key} rowKey="version"
          pagination={{ offset, limit: 20, onChange: next => setOffset(next) }} columns={[{ title: "原依据版本", dataIndex: "version" },
            { title: "确认时间", dataIndex: "confirmedAt", render: value => at(value) },
            { title: "当次价税", key: "amounts", render: (_, value) => <DataTableText primary={`含税 ${value.amounts.gross} 元`} secondary={`未税 ${value.amounts.net}，税额 ${value.amounts.tax} 元`} /> },
            { title: "原凭据与说明", key: "evidence", render: (_, value) => <DataTableText primary={value.externalReference} secondary={value.evidence} /> }]} />}
      </RecordDetailStack>
    </RecordDetailLayout>
  </Form></>;
}
export function claimAccountingPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: pageId, path: "/enterprises/:enterpriseId/settlements/claims/:claimId/accounting", title: "理赔科目与价税", parent: "settlements-enterprise",
    permissions: permit("settlements:read"), component: ClaimAccountingPage }];
}
export function claimAccountingAction(enterpriseId: string, claimId: string): CoreAdminPageAction<unknown> {
  return { id: "claim-accounting", kind: "navigate", label: "理赔科目与价税", permissions: permit("settlements:read"), to: destination(pageId, { enterpriseId, claimId }) };
}

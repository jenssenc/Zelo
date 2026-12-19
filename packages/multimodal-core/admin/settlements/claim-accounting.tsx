/** 原理赔科目及价税办理；只用已读发布规则和原服务金额，unknown保留原号，页面不确认付款或税票。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, Input, QueryState, Select, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { PricingRulePage } from "../../src/billing/contracts";
import { ClaimAccountingHistory, ClaimAccountingPreparation, ClaimAccountingReceipt, ClaimAccountingReceiptLookup,
  ConfirmClaimAccounting, PrepareClaimAccounting, type ClaimAccountingPublicRecord } from "../../src/settlements/claim-accounting/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";

const pageId = "settlement-claim-accounting";
type Values = { ruleId: string; measurementEvidence: string; net: string; tax: string; gross: string; externalReference: string; evidence: string };
const sourceInput = (value: Partial<Values>) => PrepareClaimAccounting.parse({ ruleId: value.ruleId, measurements: {
  quantity: null, weightTonnes: null, actualWeightKg: null, volumeCubicMetres: null, distanceKm: null,
  storageStart: null, storageEnd: null, evidence: value.measurementEvidence } });
function ClaimAccountingPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <ClaimAccountingEditor key={JSON.stringify([queryKey, params])} />;
}
function ClaimAccountingEditor() {
  const { params, navigate, can } = useSettlementNavigation(), enterpriseId = z.string().uuid().parse(params.enterpriseId),
    claimId = z.string().uuid().parse(params.claimId), { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), [source, setSource] = useState<ClaimAccountingPreparation>(), [preparedInput, setPreparedInput] = useState<string>();
  const [previewBusy, setPreviewBusy] = useState(false), [previewError, setPreviewError] = useState<unknown>();
  const [ruleSearch, setRuleSearch] = useState(""), [ruleOffset, setRuleOffset] = useState(0), [offset, setOffset] = useState(0);
  const generation = useRef(0);
  useEffect(() => { ++generation.current; setSource(undefined); setPreparedInput(undefined); setPreviewBusy(false); setPreviewError(undefined);
    return () => { ++generation.current; }; }, [request]);
  const path = settlementPath(enterpriseId, `claims/${claimId}/accounting`), key = [...queryKey, "claim-accounting", enterpriseId, claimId, offset];
  const history = useQuery({ queryKey: key, enabled: can("settlements:read"), queryFn: async ({ signal }) => {
    const value = ClaimAccountingHistory.parse(await request(path, { params: { offset, limit: 20 }, signal }));
    if (value.enterpriseId !== enterpriseId || value.claimId !== claimId || value.rows.some(row => row.enterpriseId !== enterpriseId || row.claimId !== claimId))
      throw new Error("返回的理赔财务依据不属于当前原范围"); return value;
  } });
  const rules = useQuery({ queryKey: [...queryKey, "claim-accounting-rules", enterpriseId, ruleSearch, ruleOffset], enabled: can("billing:read"), queryFn: async ({ signal }) => {
    const page = PricingRulePage.parse(await request(`/enterprises/${enterpriseId}/billing/rules`, { params: { state: "published", search: ruleSearch, offset: ruleOffset, limit: 20 }, signal }));
    if (page.rows.some(row => row.enterpriseId !== enterpriseId)) throw new Error("返回的计费规则不属于当前企业"); return page;
  } });
  const operation = useMultimodalOriginalOperation<ClaimAccountingReceipt>({ module: "claim-accounting", receipt: input => ClaimAccountingReceipt.parse(input),
    lookup(input) { const value = ClaimAccountingReceiptLookup.parse(input); return value.status === "recorded" ? value : { status: "unavailable" }; },
    identity: value => ({ tenantId: value.value.basis.tenantId, enterpriseId: value.enterpriseId, id: value.value.claimId, subjectId: value.value.confirmedBy }),
    recovery: { lookup: (originalRequest, operationId) => originalRequest(settlementPath(enterpriseId, `claim-accounting/operations/${operationId}`)) }
  }, claimId, enterpriseId);
  const ruleId = Form.useWatch("ruleId", form) as string | undefined, measurementEvidence = Form.useWatch("measurementEvidence", form) as string | undefined;
  const current = history.isSuccess && !history.isPlaceholderData && !history.isFetching && history.fetchStatus === "idle" && !history.error;
  const currentInput = PrepareClaimAccounting.safeParse({ ruleId, measurements: { quantity: null, weightTonnes: null, actualWeightKg: null,
    volumeCubicMetres: null, distanceKm: null, storageStart: null, storageEnd: null, evidence: measurementEvidence } });
  const changed = Boolean(source && (source.expectedVersion !== history.data?.total || !currentInput.success || preparedInput !== JSON.stringify(currentInput.data)));
  const locked = !current || previewBusy || operation.busy || !operation.ready || operation.unknown || Boolean(operation.receipt) || !can("settlements:confirm");
  const editor = useCoreForm({ form, permissions: permit("settlements:confirm"), disabled: locked || !source || changed || Boolean(source.existingChargeId), onSave: async value => {
    if (!source || !current || changed || preparedInput !== JSON.stringify(sourceInput(value))) throw new Error("原理赔或计费依据已变化，请保留输入并重新核对");
    const body = ConfirmClaimAccounting.omit({ operationId: true }).parse({ ...sourceInput(value), expectedClaimRevision: source.basis.claimRevision,
      expectedVersion: source.expectedVersion, sourceFingerprint: source.sourceFingerprint, amounts: { net: value.net, tax: value.tax, gross: value.gross },
      externalReference: value.externalReference, evidence: value.evidence });
    return operation.execute(path, body);
  } });
  const preview = async () => {
    const opening = generation.current, input = sourceInput(form.getFieldsValue()); setPreviewBusy(true); setPreviewError(undefined);
    try {
      const value = ClaimAccountingPreparation.parse(await request(`${path}/prepare`, { method: "post", data: input, retryAuthentication: false }));
      if (opening !== generation.current) return;
      if (value.enterpriseId !== enterpriseId || value.claimId !== claimId || value.basis.claimId !== claimId || value.basis.enterpriseId !== enterpriseId
        || value.calculation.ruleId !== input.ruleId) throw new Error("返回的理赔或发布依据与本次准备不一致");
      setSource(value); setPreparedInput(JSON.stringify(input));
      if (value.calculation.status === "ready") { const amounts = value.calculation.amounts, values = form.getFieldsValue();
        form.setFieldsValue({ ...(!values.net ? { net: amounts.net } : {}), ...(!values.tax ? { tax: amounts.tax } : {}), ...(!values.gross ? { gross: amounts.gross } : {}) }); }
    } catch (error) { if (opening === generation.current) setPreviewError(error); throw error; }
    finally { if (opening === generation.current) setPreviewBusy(false); }
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回企业账务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) },
    { id: "refresh", kind: "command", label: "刷新原依据历史", slot: "tools", intent: "refresh", disabled: previewBusy || operation.busy, execute: () => history.refetch({ throwOnError: true }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对本次原结果", disabled: operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt) actions.push({ id: "preview", kind: "command", label: "核对发布科目与价税", disabled: locked || !ruleId || !measurementEvidence || !can("billing:read")
    || !rules.isSuccess || rules.isPlaceholderData || Boolean(rules.error) || rules.isFetching || rules.fetchStatus !== "idle",
    permissions: permit("settlements:confirm"), execute: preview }, { id: "save", kind: "save", label: "确认本笔理赔财务依据", permissions: permit("settlements:confirm"),
    disabled: locked || !source || changed || Boolean(source.existingChargeId), form, onSave: editor.submit });
  const choices = rules.error || rules.isFetching ? [] : rules.data?.rows.filter(row => row.snapshot?.charge.category === "compensation" && row.unit === "fixed" && row.state === "published") ?? [];
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy || previewBusy} />
    <RecordDetailLayout title="理赔科目与价税" onBack={() => navigate("settlements-enterprise", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
      <QueryState loading={history.isPending} error={history.error} onRetry={() => history.refetch({ throwOnError: true })}>{null}</QueryState>
      {Boolean(operation.failure || previewError || editor.error) && <Alert type="error" title="本次依据尚未确认成功" description={transportOperationFailure(operation.failure || previewError || editor.error)} />}
      {operation.unknown && <Alert type="warning" title="本次结果待核" description={`保留原操作号 ${operation.operationId}，继续核对原结果。`} />}
      {operation.receipt && <Alert type="success" title="本次理赔财务依据已保存" description={`原依据版本 ${operation.receipt.value.version}；确认科目和价税后，从原实际费用入口办理入账。`} />}
      <RecordDetailStack>
        <FormSection title="本笔理赔的发布依据">
          <Input value={ruleSearch} disabled={locked} aria-label="搜索已发布赔付规则" placeholder="规则名称或编码" maxLength={160}
            onChange={event => { setRuleSearch(event.target.value); setRuleOffset(0); }} />
          <Form.Item name="ruleId" label="已发布固定赔付规则" rules={[{ required: true }]}><Select disabled={locked || !can("billing:read") || Boolean(rules.error) || rules.isFetching}
            options={choices.map(row => ({ value: row.id, label: `${row.name} · ${row.direction === "sales" ? "本企业赔付科目" : "供应商追偿科目"} · v${row.version}` }))} /></Form.Item>
          <Button disabled={locked || rules.isFetching || !ruleOffset} onClick={() => setRuleOffset(ruleOffset - 20)}>上一页规则</Button>
          <Button disabled={locked || rules.isFetching || ruleOffset + 20 >= (rules.data?.total ?? 0)} onClick={() => setRuleOffset(ruleOffset + 20)}>下一页规则</Button>
          {can("billing:read") ? <QueryState loading={rules.isPending} error={rules.error} onRetry={() => rules.refetch({ throwOnError: true })}>{null}</QueryState>
            : <Alert type="warning" title="尚无本企业计费读取权" description="取得当前科目与税务读取权限后再准备本笔依据。" />}
          <Form.Item name="measurementEvidence" label="规则与本笔理赔对应依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
        </FormSection>
        {source && current && <RecordFacts items={[{ key: "claim", label: "原确认理赔", value: `${claimId} · 修订 ${source.basis.claimRevision}` },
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
        <CoreList<z.infer<typeof ClaimAccountingPublicRecord>> query={history} queryKey={key} rowKey="version"
          pagination={{ offset, limit: 20, onChange: next => setOffset(next) }} columns={[{ title: "原依据版本", dataIndex: "version" },
            { title: "确认时间", dataIndex: "confirmedAt", render: value => at(value) },
            { title: "当次价税", key: "amounts", render: (_, value) => <DataTableText primary={`含税 ${value.amounts.gross} 元`} secondary={`未税 ${value.amounts.net}，税额 ${value.amounts.tax} 元`} /> },
            { title: "原凭据与说明", key: "evidence", render: (_, value) => <DataTableText primary={value.externalReference} secondary={value.evidence} /> }]} />
      </RecordDetailStack>
    </RecordDetailLayout>
  </Form>;
}
export function claimAccountingPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: pageId, path: "/enterprises/:enterpriseId/settlements/claims/:claimId/accounting", title: "理赔科目与价税", parent: "settlements-enterprise",
    permissions: permit("settlements:read"), component: ClaimAccountingPage }];
}
export function claimAccountingAction(enterpriseId: string, claimId: string): CoreAdminPageAction<unknown> {
  return { id: "claim-accounting", kind: "navigate", label: "理赔科目与价税", permissions: permit("settlements:read"), to: destination(pageId, { enterpriseId, claimId }) };
}

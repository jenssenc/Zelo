/** 供应商获权原委托行→本企业核准映射→原应收费用；金额只读，保存及原号读取沿原Core。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, Input, QueryState, Select, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { PricingRulePage } from "../../src/billing/contracts";
import { SupplierCommission } from "../../src/transport-plans/projections";
import { SettlementReceiptSchema, type SettlementReceipt } from "../../src/settlements/receipt-contracts";
import { ProcurementReceivableHistory, ProcurementReceivablePreparation, ProcurementReceivableReceipt, ProcurementReceivableReceiptLookup,
  ConfirmProcurementReceivable, type ProcurementReceivablePublicRecord } from "../../src/settlements/procurement-receivables/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";

const pageId = "settlement-procurement-receivable";
type Values = { ruleId: string; externalReference: string; evidence: string };
function ProcurementReceivablePage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <ProcurementReceivableEditor key={JSON.stringify([queryKey, params])} />;
}
function ProcurementReceivableEditor() {
  const { params, navigate, can } = useSettlementNavigation(), enterpriseId = z.string().uuid().parse(params.enterpriseId),
    commissionId = z.string().uuid().parse(params.commissionId), lineId = z.string().trim().min(1).max(80).parse(params.lineId);
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), tenantId = session.data?.tenantId;
  const readable = Boolean(tenantId) && can("settlements:read"), billingReadable = readable && can("billing:read"),
    confirmable = billingReadable && can("settlements:confirm"), preparable = readable && can("settlements:prepare");
  const scope = useRef({ readable, confirmable, preparable, tenantId }); scope.current = { readable, confirmable, preparable, tenantId };
  const [form] = Form.useForm<Values>(), [prepared, setPrepared] = useState<ProcurementReceivablePreparation>(),
    [previewBusy, setPreviewBusy] = useState(false), [previewError, setPreviewError] = useState<unknown>(),
    [search, setSearch] = useState(""), [ruleOffset, setRuleOffset] = useState(0), [offset, setOffset] = useState(0);
  const opening = useRef(0), lifetime = useRef(new AbortController()), previewFlight = useRef(false);
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; ++opening.current;
    previewFlight.current = false; setPreviewBusy(false); setPrepared(undefined); setPreviewError(undefined);
    return () => { controller.abort(); ++opening.current; }; }, [request]);
  const sourceKey = JSON.stringify([commissionId, lineId]);
  const path = settlementPath(enterpriseId, `commissions/${encodeURIComponent(commissionId)}/receivables/${encodeURIComponent(lineId)}`);
  const historyKey = [...queryKey, "procurement-receivable", enterpriseId, commissionId, lineId, offset];
  const history = useQuery({ queryKey: historyKey, enabled: readable, queryFn: async ({ signal }) => {
    const value = ProcurementReceivableHistory.parse(await request(path, { params: { offset, limit: 20 }, signal }));
    if (value.enterpriseId !== enterpriseId || value.source.id !== commissionId || value.source.lineId !== lineId
      || value.rows.some(row => row.enterpriseId !== enterpriseId || row.basis.tenantId !== tenantId
        || row.basis.source.id !== commissionId || row.basis.source.lineId !== lineId)) throw new Error("原映射历史不属于当前获权委托行");
    return value;
  } });
  const rules = useQuery({ queryKey: [...queryKey, "procurement-receivable-rules", enterpriseId, search, ruleOffset], enabled: billingReadable,
    queryFn: async ({ signal }) => {
      const page = PricingRulePage.parse(await request(`/enterprises/${enterpriseId}/billing/rules`,
        { params: { state: "published", direction: "sales", search, offset: ruleOffset, limit: 20 }, signal }));
      if (page.rows.some(row => row.tenantId !== tenantId || row.enterpriseId !== enterpriseId || row.direction !== "sales"))
        throw new Error("收费映射不属于当前供应商本企业");
      return page;
    } });
  const operation = useMultimodalOriginalOperation<ProcurementReceivableReceipt>({
    module: "procurement-receivable", receipt(input) {
      if (!scope.current.readable) throw new DOMException("原读取权已变化", "AbortError");
      const value = ProcurementReceivableReceipt.parse(input);
      if (value.enterpriseId !== enterpriseId || value.value.basis.tenantId !== scope.current.tenantId
        || value.value.basis.source.id !== commissionId || value.value.basis.source.lineId !== lineId)
        throw new Error("原核准收据不属于当前委托行");
      return value;
    },
    lookup(input) { const value = ProcurementReceivableReceiptLookup.parse(input); return value.status === "recorded" ? value : { status: "unavailable" }; },
    identity: value => ({ id: sourceKey, tenantId: value.value.basis.tenantId, enterpriseId: value.enterpriseId, subjectId: value.value.confirmedBy }),
    recovery: { lookup: (original, operationId) => original(settlementPath(enterpriseId, `procurement-receivables/operations/${operationId}`)) }
  }, sourceKey, enterpriseId);
  const chargeOperation = useMultimodalOriginalOperation<SettlementReceipt>({
    module: "procurement-receivable-charge", receipt(input) {
      if (!scope.current.readable) throw new DOMException("原读取权已变化", "AbortError");
      const value = SettlementReceiptSchema.parse(input), result = value.settlement;
      if (value.enterprise.id !== enterpriseId || result.kind !== "charge" || result.value.tenantId !== scope.current.tenantId
        || result.value.enterpriseId !== enterpriseId || result.value.direction !== "receivable"
        || result.value.source.kind !== "commission" || result.value.source.id !== commissionId || result.value.source.lineId !== lineId)
        throw new Error("原费用收据不属于当前供应商委托行");
      return value;
    },
    lookup(input) { const value = z.object({ status: z.enum(["recorded", "unavailable"]), receipt: SettlementReceiptSchema.optional() }).parse(input);
      return value.status === "recorded" && value.receipt ? { status: "recorded", receipt: value.receipt } : { status: "unavailable" }; },
    identity: value => ({ id: sourceKey, tenantId: value.enterprise.tenantId, enterpriseId: value.enterprise.id })
  }, sourceKey, enterpriseId);
  const receipt = readable ? operation.receipt : undefined;
  const current = readable && history.isSuccess && !history.isFetching && !history.isPlaceholderData && history.fetchStatus === "idle"
    && !history.error && (!receipt || history.data.total >= receipt.value.version);
  const rulesReady = billingReadable && rules.isSuccess && !rules.isFetching && !rules.isPlaceholderData && rules.fetchStatus === "idle" && !rules.error;
  const values = Form.useWatch([], form) as Partial<Values> | undefined;
  const choices = rulesReady ? rules.data.rows.filter(row => row.state === "published" && row.snapshot?.seller.kind === "enterprise"
    && row.snapshot.seller.id === enterpriseId) : [];
  const selected = choices.find(row => row.id === values?.ruleId);
  const changed = Boolean(prepared && (prepared.mapping.ruleId !== values?.ruleId || prepared.expectedVersion !== history.data?.total));
  const busy = previewBusy || operation.busy || chargeOperation.busy;
  const locked = !current || !confirmable || busy || !operation.ready || operation.unknown || Boolean(operation.receipt)
    || chargeOperation.unknown || Boolean(chargeOperation.receipt);
  const editor = useCoreForm({ form, permissions: permit("settlements:confirm"), disabled: locked || !prepared || changed || Boolean(prepared.existingChargeId),
    onSave: async value => {
      if (!scope.current.confirmable || !current || !prepared || changed || prepared.mapping.ruleId !== value.ruleId)
        throw new Error("原委托或本企业映射已变化，请保留输入重新核对");
      return operation.execute(path, ConfirmProcurementReceivable.omit({ operationId: true }).parse({
        ruleId: value.ruleId, expectedAcceptedRevision: prepared.basis.acceptedRevision, expectedVersion: prepared.expectedVersion,
        sourceFingerprint: prepared.sourceFingerprint, externalReference: value.externalReference, evidence: value.evidence
      }));
    } });
  const preview = async () => {
    if (locked || !selected || previewFlight.current) throw new Error("请先选择当前已读的本企业发布收费项");
    const generation = opening.current, signal = lifetime.current.signal, ruleId = selected.id;
    previewFlight.current = true; setPreviewBusy(true); setPreviewError(undefined); setPrepared(undefined);
    try {
      const result = ProcurementReceivablePreparation.parse(await request(path + "/prepare",
        { method: "post", data: { ruleId }, signal, retryAuthentication: false }));
      signal.throwIfAborted();
      if (generation !== opening.current || !scope.current.confirmable) throw new DOMException("办理页面或权限已变化", "AbortError");
      if (result.enterpriseId !== enterpriseId || result.basis.tenantId !== scope.current.tenantId
        || result.basis.source.id !== commissionId || result.basis.source.lineId !== lineId
        || result.mapping.ruleId !== ruleId || form.getFieldValue("ruleId") !== ruleId) throw new Error("原准备结果与本次委托行或收费选择不符");
      setPrepared(result);
    } catch (error) { if (generation === opening.current) setPreviewError(error); throw error; }
    finally { if (generation === opening.current) { previewFlight.current = false; setPreviewBusy(false); } }
  };
  const latest = current ? receipt?.value ?? (offset === 0 ? history.data.rows[0] : undefined) : undefined;
  const charge = readable && chargeOperation.receipt?.settlement.kind === "charge" ? chargeOperation.receipt.settlement.value : undefined;
  const actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", slot: "navigation", label: "返回企业账务", to: destination("settlements-enterprise", { enterpriseId }) },
    { id: "refresh", kind: "command", slot: "tools", intent: "refresh", label: "刷新原依据", disabled: !readable || busy,
      execute: () => history.refetch({ throwOnError: true }) }
  ];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对核准原结果", permissions: permit("settlements:read"),
    disabled: !readable || !operation.ready || busy, execute: () => operation.reconcile() });
  else if (receipt) actions.push({ id: "next", kind: "command", label: "准备后继映射", permissions: permit("settlements:confirm"),
    disabled: !current || !confirmable || busy || chargeOperation.unknown || Boolean(charge),
    execute: async () => { operation.prepareNext(); setPrepared(undefined); editor.formProps.onValuesChange?.({}, form.getFieldsValue()); } });
  else actions.push(
    { id: "preview", kind: "command", label: "核对原委托与本企业映射", permissions: permit("settlements:confirm"), disabled: locked || !selected, execute: preview },
    { id: "save", kind: "save", label: "核准本行应收依据", permissions: permit("settlements:confirm"),
      disabled: locked || !prepared || changed || Boolean(prepared.existingChargeId), form, onSave: editor.submit });
  if (chargeOperation.unknown) actions.push({ id: "charge-reconcile", kind: "command", label: "核对费用准备原结果", permissions: permit("settlements:read"),
    disabled: !readable || !chargeOperation.ready || busy, execute: () => chargeOperation.reconcile() });
  else if (charge) actions.push({ id: "charge", kind: "navigate", label: "查看并确认原应收费用",
    to: destination("settlement-detail", { enterpriseId, kind: "charges", recordId: charge.id }) });
  else if (latest) actions.push({ id: "charge-prepare", kind: "command", label: "准备本行应收费用", permissions: permit("settlements:prepare"),
    disabled: !preparable || busy || !chargeOperation.ready || operation.unknown || editor.dirty && !receipt,
    execute: () => { if (!scope.current.preparable || !current) throw new Error("当前原费用准备权或委托依据已变化");
      return chargeOperation.execute(settlementPath(enterpriseId, "charges"), { source: latest.basis.source,
        evidence: `按原应收核准 ${latest.id} v${latest.version} 准备；${latest.externalReference}` }); } });
  const shown = readable ? prepared?.basis ?? latest?.basis : undefined, mapping = readable ? prepared?.mapping ?? latest?.mapping : undefined;
  return <><UnsavedChangesGuard dirty={editor.dirty && !receipt || operation.unknown || chargeOperation.unknown} busy={editor.busy || busy} />
    {!readable && <Alert type="warning" title="当前无权读取本企业原委托应收依据" />}
    <Form form={form} layout="vertical" {...editor.formProps} hidden={!readable}>
      <RecordDetailLayout title="供应商应收核准" onBack={() => navigate("settlements-enterprise", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
        <RecordDetailStack>
          <QueryState loading={history.fetchStatus !== "paused" && (history.isPending || history.isFetching || history.isPlaceholderData)}
            error={history.error} onRetry={() => history.refetch({ throwOnError: true })}>{history.fetchStatus === "paused" ? <Alert type="info" title="读取已暂停，请恢复连接后刷新" /> : null}</QueryState>
          {Boolean(operation.failure || chargeOperation.failure || previewError || !receipt && editor.error) && <Alert type="error" title="本次办理尚未完成"
            description={transportOperationFailure(operation.failure || chargeOperation.failure || previewError || editor.error)} />}
          {(operation.unknown || chargeOperation.unknown) && <Alert type="warning" title="原结果待核"
            description={`保留原操作号 ${operation.operationId ?? chargeOperation.operationId}，只读取原结果。`} />}
          {receipt && <Alert type="success" title="本行应收依据已核准" description="可继续准备并确认原应收费用。" />}
          <FormSection title="本企业收费与税务配置">
            <Input aria-label="搜索本企业发布收费项" value={search} disabled={locked} placeholder="搜索本企业发布规则"
              onChange={event => { setSearch(event.target.value); setRuleOffset(0); }} />
            <Form.Item name="ruleId" label="本企业已发布收费映射" rules={[{ required: true }]}><Select disabled={locked || !rulesReady}
              options={choices.map(row => ({ value: row.id, label: `${row.snapshot!.charge.name} · ${row.snapshot!.charge.revenueAccount} · ${row.snapshot!.tax.name} · v${row.version}` }))} /></Form.Item>
            <Button disabled={locked || !ruleOffset} onClick={() => setRuleOffset(ruleOffset - 20)}>上一页配置</Button>
            <Button disabled={locked || ruleOffset + 20 >= (rules.data?.total ?? 0)} onClick={() => setRuleOffset(ruleOffset + 20)}>下一页配置</Button>
            {billingReadable && <QueryState loading={rules.isPending || rules.isFetching} error={rules.error}
              onRetry={() => rules.refetch({ throwOnError: true })}>{null}</QueryState>}
            {!billingReadable && <Alert type="warning" title="请先取得本企业计费读取权" />}
            {rulesReady && !choices.length && <Alert type="info" title="本企业收费映射待配置" description="请先配置并发布本企业收费项、收入科目及税务依据。" />}
          </FormSection>
          {shown && <RecordFacts items={[
            { key: "buyer", label: "原采购方", value: shown.buyer.legalName },
            { key: "seller", label: "本企业销售方", value: shown.seller.legalName },
            { key: "accepted", label: "原接受版本", value: `v${shown.commissionVersion} / 修订${shown.acceptedRevision} · ${at(shown.acceptedAt)}` },
            { key: "amounts", label: "双方原约定价税", value: `未税 ${shown.amounts.net}，税 ${shown.amounts.tax}，含税 ${shown.amounts.gross} 元` },
            { key: "due", label: "原结算期限", value: at(shown.dueAt) },
            { key: "account", label: "本企业收入科目", value: mapping?.charge.revenueAccount ?? "待配置" }
          ]} />}
          {changed && <Alert type="warning" title="准备依据已变化，请保留输入重新核对" />}
          {prepared?.existingChargeId && <Alert type="info" title="本行已有原费用，后续价税变化请沿原费用调整" />}
          <FormSection title="财务核准依据">
            <Form.Item name="externalReference" label="原约定价税核实凭据" rules={[{ required: true }, { max: 191 }]}><Input disabled={locked} maxLength={191} /></Form.Item>
            <Form.Item name="evidence" label="收费、科目与价税核准说明" rules={[{ required: true }, { max: 1600 }]}><Input.TextArea disabled={locked} maxLength={1600} /></Form.Item>
          </FormSection>
          {current && <CoreList<z.infer<typeof ProcurementReceivablePublicRecord>> query={history} queryKey={historyKey} rowKey="id"
            pagination={{ offset, limit: 20, onChange: setOffset }} columns={[
              { title: "核准版本", dataIndex: "version" }, { title: "确认时间", dataIndex: "confirmedAt", render: value => at(value) },
              { title: "原价税", key: "amounts", render: (_, value) => <DataTableText primary={`含税 ${value.amounts.gross} 元`} secondary={`未税 ${value.amounts.net}，税 ${value.amounts.tax}`} /> },
              { title: "本企业收费与科目", key: "mapping", render: (_, value) => <DataTableText primary={value.mapping.charge.name} secondary={value.mapping.charge.revenueAccount} /> },
              { title: "核准凭据", dataIndex: "externalReference" }
            ]} />}
        </RecordDetailStack>
      </RecordDetailLayout>
    </Form></>;
}
export function procurementReceivablePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: pageId, path: "/enterprises/:enterpriseId/settlements/commissions/:commissionId/receivables/:lineId",
    title: "供应商应收核准", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: ProcurementReceivablePage }];
}
/** 仅从供应商已经获权读取的原接受委托生成逐行动作；链接不是服务端授权。 */
export function procurementReceivableActions(enterpriseId: string, input: unknown): CoreAdminPageAction<unknown>[] {
  const parsed = SupplierCommission.safeParse(input);
  if (!parsed.success || parsed.data.supplierEnterpriseId !== enterpriseId || parsed.data.arrangement !== "delegated"
    || parsed.data.state !== "accepted" || !parsed.data.agreedPrice) return [];
  return parsed.data.agreedPrice.lines.map(line => ({ id: `procurement-receivable:${line.lineId}`, kind: "navigate",
    label: `核准应收 · ${line.title}`, permissions: permit("settlements:read"),
    to: destination(pageId, { enterpriseId, commissionId: parsed.data.id, lineId: line.lineId }) }));
}


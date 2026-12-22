/** 原预收余款与双签用途表单；来源、金额、历史及unknown恢复沿Core，不在浏览器转账或重算账务。 */
import { useEffect, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordFacts, Table, Tabs } from "@rental-os/platform-admin/ui";
import { PrepaidAssessment, PrepaidCarryover, PrepaidEvent, PrepaidLookup, PrepaidPage, PrepaidReceipt, PrepaidView, UsePrepaidBalance } from "../../src/settlements/prepaid-balances/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { ConfirmedChargeSelect } from "./charge-select";
import { at, destination, permit, settlementPath, useSettlementNavigation } from "./shared";
import { selectedCharge } from "./source-selection";
import { PrepaidBusinessRoute, PrepaidRecordRoute, PrepaidSurplusRoute, prepaidRootPath as rootPath, prepaidSurplusOperationContract, type PrepaidSurplusReceipt } from "./prepaid-operation";

const states = { proposed: "待双方确认", ready: "双方已确认，待财务执行", carried: "已转为同主体通用预收", cancelled: "原方案已撤回" };
const actions = { prepare: "准备方案", confirm: "追加确认", cancel: "撤回方案", carry: "执行结转", use: "后续订单核销" };
function normalizeMoney(value: string) {
  if (!/^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(value) || /^0(?:\.0{1,2})?$/.test(value)) throw new Error("填写正金额，最多两位小数");
  const [whole, fraction = ""] = value.split("."); return `${whole}.${fraction.padEnd(2, "0")}`;
}
function useSurplusOperation(current: z.infer<typeof PrepaidSurplusRoute>) {
  return useMultimodalOriginalOperation<PrepaidSurplusReceipt>(prepaidSurplusOperationContract(current), undefined, current.enterpriseId);
}
export function PrepaidSurplusPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  const parsed = PrepaidSurplusRoute.safeParse(params);
  if (!parsed.success) return <Alert type="error" title="请从原合同款项进入余款处置" description="需要准确客户、原合同和预付款记录。" />;
  return <SurplusForm key={JSON.stringify([queryKey, params])} current={parsed.data} />;
}
type SurplusValues = { disposition: "carry" | "refund"; amount: string; reason: string; evidence: string };
function SurplusForm({ current }: { current: z.infer<typeof PrepaidSurplusRoute> }) {
  const { request, queryKey } = useCoreRequest(), { can } = useSettlementNavigation(), [form] = Form.useForm<SurplusValues>();
  const operation = useSurplusOperation(current), [baseline, setBaseline] = useState<PrepaidAssessment>();
  const query = useQuery({ queryKey: [...queryKey, "prepaid-surplus", current], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = PrepaidAssessment.parse(await request(`${rootPath(current.enterpriseId)}/surplus`, { signal,
      params: { customerId: current.customerId, kind: current.kind, businessId: current.businessId, movementId: current.movementId } }));
    if (value.enterpriseId !== current.enterpriseId || value.customerId !== current.customerId || value.movementId !== current.movementId
      || value.business.id !== current.businessId || value.business.kind !== current.kind) throw new Error("余款来源与当前原记录不一致"); return value;
  } });
  useEffect(() => { if (!baseline && !query.error && !query.isFetching && query.data) { setBaseline(query.data); form.setFieldsValue({ amount: query.data.maximumAmount ?? undefined }); } }, [baseline, form, query.data, query.error, query.isFetching]);
  const changed = Boolean(baseline && query.data && baseline.sourceFingerprint !== query.data.sourceFingerprint);
  const disposition = Form.useWatch("disposition", form), visible = !query.error && !query.isFetching ? baseline : undefined;
  const baseLocked = !visible || visible.status !== "ready" || changed || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || !can("settlements:prepare");
  const locked = baseLocked || disposition === "refund" && !visible?.finalBasis?.refundSourceId;
  const editor = useCoreForm({ form, permissions: permit("settlements:prepare"), disabled: baseLocked, onSave: async values => {
    if (!visible || locked) throw new Error("请先重新核对原余款来源");
    const common = { enterpriseId: current.enterpriseId, customerId: current.customerId, business: { kind: current.kind, id: current.businessId }, movementId: current.movementId,
      amount: normalizeMoney(values.amount), sourceFingerprint: visible.sourceFingerprint, evidence: values.evidence };
    return values.disposition === "refund" ? operation.execute(`${rootPath(current.enterpriseId)}/refund-drafts`, { ...common, accountId: visible.accountId, reason: values.reason })
      : operation.execute(rootPath(current.enterpriseId), common);
  } });
  const pageActions: CoreAdminPageAction<SurplusValues>[] = [{ id: "back", kind: "navigate", label: "核对原款项", slot: "navigation", to: destination("settlement-detail", { enterpriseId: current.enterpriseId, kind: "movements", recordId: current.movementId }) },
    prepaidCarryoverListAction(current.enterpriseId, current.customerId, { kind: current.kind, id: current.businessId })];
  if (operation.unknown) pageActions.push({ id: "recover", kind: "command", label: "核对原提交", execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (!operation.receipt) pageActions.push({ id: "save", kind: "save", label: disposition === "refund" ? "保存原退款草稿" : "保存双签结转方案", form, onSave: editor.submit, disabled: locked, permissions: permit("settlements:prepare"), emphasis: "primary" });
  if (operation.receipt) {
    const result = operation.receipt;
    pageActions.push("prepaid" in result ? { id: "result", kind: "navigate", label: "继续双方确认", to: destination("settlement-prepaid-record", { enterpriseId: current.enterpriseId, recordId: result.prepaid.record.id, action: "view" }) }
      : { id: "result", kind: "navigate", label: "进入原退款办理", to: destination("settlement-detail", { enterpriseId: current.enterpriseId, kind: "refunds", recordId: result.settlement.kind === "refund" ? result.settlement.value.id : "" }) });
  }
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="预收余款处置" actions={pageActions}>
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      {changed && <Alert type="warning" title="原余款依据已变化" description="本页输入已保留，请回到原款项重新核对后办理。" />}
      {visible && <RecordFacts items={[{ key: "final", label: "已确认最终费用", value: !visible.finalBasis?.complete || visible.finalBasis.finalGross === null ? "尚待核实" : `${visible.finalBasis.finalGross} 元` },
        { key: "maximum", label: "当前可处置余款", value: visible.maximumAmount === null ? "范围不完整，金额待核" : `${visible.maximumAmount} 元` },
        { key: "unallocated", label: "其中未核销余款", value: visible.unallocatedAmount === null ? "待核" : `${visible.unallocatedAmount} 元` },
        { key: "source", label: "来源更新", value: visible.sourceUpdatedAt ? at(visible.sourceUpdatedAt) : "未记录" }]} />}
      {visible && visible.reasons.length > 0 && <Alert type="warning" title="本次未完事项" description={visible.reasons.join("；")} />}
      <OperationStatus operation={operation} error={editor.error} />
      <FormSection title="选择本笔余款用途">
        <Form.Item name="disposition" label="处置方式" rules={[{ required: true }]}><Select disabled={baseLocked} options={[{ value: "refund", label: "沿原款项准备退还", disabled: !visible?.finalBasis?.refundSourceId }, { value: "carry", label: "双签转为同主体通用预收" }]} /></Form.Item>
        <Form.Item name="amount" label="本次处置金额（元）" rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/ }]}><Input inputMode="decimal" disabled={locked} /></Form.Item>
        {disposition === "refund" && <Form.Item name="reason" label="退还原因" rules={[{ required: true }, { max: 300 }]}><Input disabled={locked} maxLength={300} /></Form.Item>}
        <Form.Item name="evidence" label="双方可见的原依据与说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea maxLength={2000} disabled={locked} /></Form.Item>
        {visible?.status === "ready" && !visible.finalBasis?.refundSourceId && <Alert type="warning" title="原路退还依据尚待核实" description="可准备双方确认的结转方案；退还须先补齐原退款依据。" />}
        <Alert type="info" title={disposition === "refund" ? "草稿仍须原财务批准和真实结果" : "双签后仍须财务执行结转"}
          description={disposition === "refund" ? "草稿不占退款执行额度。结果未明时保留原操作号，只有原退款成功才冲减一次；本页不确认已退还。" : "准备和确认不改变银行收款。执行后余额仅供同销售企业、同客户后续订单核销；原合同其他未完事项仍须处理。"} />
      </FormSection>
    </CorePage></Form>;
}
export function PrepaidCarryoversPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest(), parsed = PrepaidBusinessRoute.safeParse(params);
  if (!parsed.success) return <Alert type="error" title="请从原合同款项查看结转方案" description="需要准确销售企业、客户和原合同。" />;
  return <CarryoversList key={JSON.stringify([queryKey, params])} current={parsed.data} />;
}
function CarryoversList({ current }: { current: z.infer<typeof PrepaidBusinessRoute> }) {
  const { request, queryKey } = useCoreRequest(), { navigate } = useSettlementNavigation();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [state, setState] = useState<PrepaidCarryover["state"]>();
  const key = [...queryKey, "prepaid-carryovers", current, offset, limit, state];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => {
    const page = PrepaidPage.parse(await request(rootPath(current.enterpriseId), { signal,
      params: { customerId: current.customerId, kind: current.kind, businessId: current.businessId, offset, limit, ...(state ? { state } : {}) } }));
    if (page.rows.length !== Math.min(limit, Math.max(0, page.total - offset)) || new Set(page.rows.map(row => row.id)).size !== page.rows.length
      || page.rows.some(row => row.enterpriseId !== current.enterpriseId || row.customerId !== current.customerId
        || row.plan.business.kind !== current.kind || row.plan.business.id !== current.businessId || state && row.state !== state)) throw new Error("原结转方案分页或合同范围不完整，请重新读取");
    return page;
  } });
  return <CorePage title="本合同预收结转方案" actions={[{ id: "back", kind: "navigate", label: "返回原账务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId: current.enterpriseId }) }]}>
    <CoreList<PrepaidCarryover> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(Math.min(50, size)); } }}
      controls={<Select allowClear value={state} placeholder="全部方案状态" aria-label="结转方案状态" options={Object.entries(states).map(([value, label]) => ({ value, label }))} onChange={value => { setState(value); setOffset(0); }} />}
      columns={[{ title: "原方案／款项", key: "identity", render: (_, row) => <DataTableText primary={row.id} secondary={row.plan.movementId} /> },
        { title: "方案金额（元）", key: "amount", render: (_, row) => row.plan.amount }, { title: "当前阶段", key: "state", render: (_, row) => states[row.state] },
        { title: "客户确认", key: "customer", render: (_, row) => row.customerConfirmation ? at(row.customerConfirmation.at) : "尚未确认" },
        { title: "销售财务确认", key: "seller", render: (_, row) => row.sellerConfirmation ? at(row.sellerConfirmation.at) : "尚未确认" },
        { title: "更新时间", dataIndex: "updatedAt", render: at }, { title: "查看", key: "open", render: (_, row) => <Button onClick={() => navigate("settlement-prepaid-record", { enterpriseId: current.enterpriseId, recordId: row.id, action: "view" })}>查看原方案</Button> }]} />
    <Alert type="info" title="方案确认与资金执行分别核实" description="可用余额请打开原方案读取当前用途账；本列表不把已确认方案视为已完成结转。" />
  </CorePage>;
}
function OperationStatus({ operation, error }: { operation: { receipt?: { operationId: string }; unknown: boolean; operationId?: string; failure?: unknown }; error: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="已保存本次原结果" description={`原操作号 ${operation.receipt.operationId}`} />}
    {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`保留原操作号 ${operation.operationId}，请核对原提交。`} />}
    {Boolean(operation.failure || error) && <Alert type="error" title="尚未确认办理成功" description={transportOperationFailure(operation.failure || error)} />}</>;
}
export function PrepaidCarryoverPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  if (!PrepaidRecordRoute.safeParse(params).success) return <Alert type="error" title="原结转记录定位不正确" description="请从已有结转方案进入原记录。" />;
  return <CarryoverForm key={JSON.stringify([queryKey, params])} />;
}
const PrepaidUseTarget = UsePrepaidBalance.shape.lines.element.pick({ chargeId: true, business: true });
type PrepaidUseTarget = z.infer<typeof PrepaidUseTarget>;
type CarryoverValues = { evidence: string; lines: Array<{ target: PrepaidUseTarget; amount: string }> };

export function prepaidUseCandidate(input: unknown, record: PrepaidCarryover, chargeId: string) {
  const { charge, balance } = selectedCharge(input, { tenantId: record.tenantId, enterpriseId: record.enterpriseId,
    counterpartyId: record.customerId, direction: "receivable", chargeId });
  const origin = record.plan.business;
  if (charge.seller.enterpriseId !== record.enterpriseId || charge.buyer.directoryPartyId !== record.customerId
    || charge.business.kind === origin.kind && charge.business.id === origin.id)
    throw new Error("通用预收只能核销本企业同客户的后续合同，不能重新核销原合同");
  if (balance.outstandingGross === "0.00" || balance.outstandingGross.startsWith("-"))
    throw new Error("该费用当前无待收余额，请选择其他后续费用");
  return { target: PrepaidUseTarget.parse({ chargeId: charge.id, business: charge.business }), chargeName: charge.chargeName };
}

function PrepaidUseTargetPicker({ record, value, onChange, disabled }: { record: PrepaidCarryover; value?: PrepaidUseTarget;
  onChange?(target: PrepaidUseTarget): void; disabled: boolean }) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const [chargeId, setChargeId] = useState(value?.chargeId);
  const readable = session.data?.tenantId === record.tenantId && session.isCurrent("multimodal") && can("settlements:read");
  const query = useQuery({ queryKey: [...queryKey, "prepaid-use-charge", record.enterpriseId, record.id, record.revision, chargeId],
    enabled: readable && Boolean(chargeId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!chargeId) throw new Error("请先选择后续原费用");
      return prepaidUseCandidate(await request(settlementPath(record.enterpriseId, `charges/${encodeURIComponent(chargeId)}`), { signal }), record, chargeId);
    } });
  const candidate = readable && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" ? query.data : undefined;
  if (!readable) return <Alert type="warning" title="当前不能读取可核销费用" />;
  return <>
    <ConfirmedChargeSelect enterpriseId={record.enterpriseId} counterpartyId={record.customerId} direction="receivable" value={chargeId} onChange={setChargeId} disabled={disabled} />
    {chargeId && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {candidate && <Button disabled={disabled} onClick={() => {
        if (!session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:allocate")) throw new Error("当前原费用办理权限已变化");
        onChange?.(candidate.target);
      }}>采用此费用：{candidate.chargeName}</Button>}
    </QueryState>}
    {value && <RecordFacts items={[{ key: "charge", label: "已选费用", value: value.chargeId },
      { key: "business", label: value.business.kind === "transport" ? "后续运输合同" : "后续独立服务", value: value.business.id }]} />}
  </>;
}

function CarryoverForm() {
  const { params, navigate, can } = useSettlementNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const mode = z.enum(["view", "confirm", "cancel", "carry", "use"]).parse(params.action), [form] = Form.useForm<CarryoverValues>(), [tab, setTab] = useState("facts");
  const operation = useMultimodalOriginalOperation({ module: `prepaid:${mode}`, receipt: (raw: unknown) => {
    const value = PrepaidReceipt.parse(raw);
    if (value.enterpriseId !== enterpriseId || value.prepaid.record.id !== recordId || mode !== "view" && value.prepaid.action !== mode) throw new Error("原结转收据与本次办理不符");
    return value;
  }, lookup: (raw: unknown) => PrepaidLookup.parse(raw),
    identity: value => ({ id: value.prepaid.record.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }),
    recovery: { lookup: (currentRequest, operationId) => currentRequest(`${rootPath(enterpriseId)}/operations/${operationId}`) } }, recordId, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "prepaid-record", enterpriseId, recordId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    z.string().uuid().parse(enterpriseId); z.string().uuid().parse(recordId);
    const recordPath = `${rootPath(enterpriseId)}/records/${recordId}`;
    const [raw, rawHistory] = await Promise.all([request(recordPath, { signal }), request(`${recordPath}/history`, { signal })]);
    const value = PrepaidView.parse(raw), history = z.array(PrepaidEvent).parse(rawHistory);
    if (value.record.id !== recordId || value.record.enterpriseId !== enterpriseId || history.length !== value.record.revision
      || history.some((event, index) => event.revision !== index + 1 || event.carryoverId !== recordId || event.record.enterpriseId !== enterpriseId)
      || JSON.stringify(history.at(-1)?.record) !== JSON.stringify(value.record)) throw new Error("原结转记录与历史已变化，请重新读取");
    return { value, history };
  } });
  const [baseline, setBaseline] = useState<typeof query.data>();
  useEffect(() => { if (!baseline && !query.error && !query.isFetching && query.data) setBaseline(query.data); }, [baseline, query.data, query.error, query.isFetching]);
  const changed = Boolean(baseline && query.data && JSON.stringify(baseline.value) !== JSON.stringify(query.data.value));
  const current = !query.error && !query.isFetching ? baseline : undefined, record = current?.value.record;
  const usableBalance = Boolean(record && current?.value.balance?.carryoverId === record.id
    && current.value.balance.movementId === record.plan.movementId && current.value.balance.availableAmount !== "0.00");
  const permittedState = record && (mode === "confirm" ? ["proposed", "ready"].includes(record.state) && !record.sellerConfirmation
    : mode === "cancel" ? ["proposed", "ready"].includes(record.state) : mode === "carry" ? record.state === "ready" : mode === "use" ? record.state === "carried" && usableBalance : false);
  const permission = mode === "carry" || mode === "use" ? "settlements:allocate" : "settlements:prepare";
  const locked = !current || !permittedState || changed || current.value.sourceChanged === true && mode !== "cancel" || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(permission);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: locked, onSave: async values => {
    if (!record || locked) throw new Error("请先重新核对原结转记录");
    const body = { expectedRevision: record.revision, proposalFingerprint: record.proposalFingerprint, evidence: values.evidence };
    return operation.execute(`${rootPath(enterpriseId)}/${recordId}/${mode}`, mode === "use"
      ? UsePrepaidBalance.omit({ operationId: true }).parse({ ...body, lines: values.lines?.map(line => ({ ...PrepaidUseTarget.parse(line.target), amount: normalizeMoney(line.amount) })) })
      : body);
  } });
  const pageActions: CoreAdminPageAction<CarryoverValues>[] = [];
  if (operation.unknown) pageActions.push({ id: "recover", kind: "command", label: "核对原提交", execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (mode !== "view" && !operation.receipt) pageActions.push({ id: "save", kind: "save", label: actions[mode], form, onSave: editor.submit, disabled: locked, permissions: permit(permission), emphasis: "primary" });
  if (record && mode === "view") for (const action of ["confirm", "cancel", "carry", "use"] as const) {
    const enabled = action === "confirm" ? ["proposed", "ready"].includes(record.state) && !record.sellerConfirmation : action === "cancel" ? ["proposed", "ready"].includes(record.state) : action === "carry" ? record.state === "ready" : record.state === "carried" && usableBalance;
    if (enabled) pageActions.push({ id: action, kind: "navigate", label: actions[action], permissions: permit(action === "carry" || action === "use" ? "settlements:allocate" : "settlements:prepare"),
      to: destination("settlement-prepaid-record", { enterpriseId, recordId, action }) });
  }
  if (operation.receipt) pageActions.push({ id: "result", kind: "navigate", label: "查看原结果并继续", to: destination("settlement-prepaid-record", { enterpriseId, recordId, action: "view" }) });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="原预收结转" onBack={() => record ? navigate("settlement-prepaid-carryovers", { enterpriseId, customerId: record.customerId, kind: record.plan.business.kind, businessId: record.plan.business.id }) : navigate("settlements-enterprise", { enterpriseId })}
      header={<CorePage actions={pageActions} view={<Tabs className="uxd-section-tabs" activeKey={tab} onChange={setTab} items={[{ key: "facts", label: "方案与余额" }, { key: "history", label: "原确认与历史" }]} />}>{null}</CorePage>}>
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      {changed && <Alert type="warning" title="原方案或用途余额已变化" description="本页输入已保留，请返回原记录重新核对后办理。" />}
      {current?.value.sourceChanged && <Alert type="warning" title="最终义务或资金来源已变化" description="旧确认不能直接执行，请撤回原方案并重新准备；历史仍保留。" />}
      {mode === "use" && record?.state === "carried" && !usableBalance && <Alert type="info" title="当前没有可用于后续订单的预收余额" />}
      <OperationStatus operation={operation} error={editor.error} />
      {record && (tab === "history" ? <Table rowKey="revision" dataSource={current.history} pagination={{ pageSize: 20 }} columns={[
        { title: "修订", dataIndex: "revision" }, { title: "办理", key: "action", render: (_, event) => actions[event.action] },
        { title: "保存时间", key: "time", render: (_, event) => at(event.record.updatedAt) }, { title: "原依据", dataIndex: "evidence" }, { title: "原操作", dataIndex: "operationId" }
      ]} /> : <>
        <RecordFacts items={[{ key: "state", label: "当前阶段", value: states[record.state] }, { key: "amount", label: "原方案金额", value: `${record.plan.amount} 元` },
          { key: "available", label: "当前可用预收", value: current.value.balance ? `${current.value.balance.availableAmount} 元` : "尚未执行结转" },
          { key: "customer", label: "客户确认", value: record.customerConfirmation ? at(record.customerConfirmation.at) : "尚未确认" },
          { key: "seller", label: "销售财务确认", value: record.sellerConfirmation ? at(record.sellerConfirmation.at) : "尚未确认" },
          { key: "business", label: "原合同", value: record.plan.business.id }, { key: "scope", label: "原客户", value: record.customerId }]} />
        <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "movements", recordId: record.plan.movementId })}>核对原银行款项</Button>
        <Table rowKey="allocationId" dataSource={record.uses} pagination={{ pageSize: 20 }} columns={[{ title: "后续订单", key: "business", render: (_, use) => <DataTableText primary={use.business.id} secondary={use.chargeId} /> },
          { title: "原核销金额（元）", dataIndex: "amount" }, { title: "原核销", dataIndex: "allocationId" }, { title: "保存时间", dataIndex: "at", render: at }]} />
      </>)}
      {mode !== "view" && <FormSection title={mode === "confirm" ? "销售财务确认同一方案" : actions[mode]}>
        {mode === "use" && record && <Form.List name="lines">{(fields, controls) => <>{fields.map(field => <FormSection key={field.key} title={`第${field.name + 1}笔原费用`}>
          <Form.Item name={[field.name, "target"]} label="选择并采用后续原费用" rules={[{ required: true }]}>
            <PrepaidUseTargetPicker record={record} disabled={locked} />
          </Form.Item>
          <Form.Item name={[field.name, "amount"]} label="核销金额（元）" rules={[{ required: true }]}><Input inputMode="decimal" disabled={locked} /></Form.Item>
          <Button disabled={locked} onClick={() => controls.remove(field.name)}>移除此行</Button></FormSection>)}<Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>增加原费用行</Button></>}</Form.List>}
        <Form.Item name="evidence" label={mode === "confirm" ? "双方可见的确认依据" : "本次原依据与说明"} rules={[{ required: true }, { max: 2000 }]}><Input.TextArea maxLength={2000} disabled={locked} /></Form.Item>
      </FormSection>}
      <Alert type="info" title="预收用途与银行收款分别保留" description="结转和后续核销不新增银行到账。退款成功不同时恢复可用预收；本笔处置完成也不替代原合同票据、争议或其他未完事项检查。" />
    </RecordDetailLayout></Form>;
}
export function prepaidBalancePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "settlement-prepaid-surplus", path: "/enterprises/:enterpriseId/settlements/prepaid-balances/surplus/:kind/:businessId/:customerId/:movementId", title: "预收余款处置", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: PrepaidSurplusPage },
    { id: "settlement-prepaid-carryovers", path: "/enterprises/:enterpriseId/settlements/prepaid-balances/contracts/:kind/:businessId/:customerId", title: "本合同预收结转方案", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: PrepaidCarryoversPage },
    { id: "settlement-prepaid-record", path: "/enterprises/:enterpriseId/settlements/prepaid-balances/records/:recordId/:action", title: "原预收结转", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: PrepaidCarryoverPage }];
}
export function prepaidCarryoverListAction(enterpriseId: string, customerId: string, business: { kind: "transport" | "service"; id: string }): Extract<CoreAdminPageAction<unknown>, { kind: "navigate" }> {
  return { id: "prepaid-carryovers", kind: "navigate", label: "已有结转方案", permissions: permit("settlements:read"),
    to: destination("settlement-prepaid-carryovers", { enterpriseId, customerId, kind: business.kind, businessId: business.id }) };
}
export function prepaidSurplusAction(enterpriseId: string, customerId: string, business: { kind: "transport" | "service"; id: string }, movementId: string): CoreAdminPageAction<unknown> {
  return { id: "prepaid-surplus", kind: "navigate", label: "处置本合同预收余款", permissions: permit("settlements:read"),
    to: destination("settlement-prepaid-surplus", { enterpriseId, customerId, kind: business.kind, businessId: business.id, movementId }) };
}

/** 付款与分配集中工作台，复用公共列表/详情/表单和原操作恢复；不在页面确认外部资金。 */
import { useFinanceObserver, FinanceObserverNotice } from "../directory-shared";
import { useEffect, useState, type ComponentType } from "react";
import { z } from "zod";
import { SearchField } from "@rental-os/platform-admin/ui";
import { useMultimodalListState } from "../transport-resources/shared";
import { columnRole, MultimodalList, ShortCode } from "../list-ui";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, DataTableText, Form, Input, QueryState, Select, Table, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import { AllocationReversalSchema, ConfirmPaymentOrder, DecideAllocationReversal, DecidePaymentAllocation, LinkPaymentReceipt, ObservePaymentResult,
  PaymentAllocationDetail, PaymentAllocationPage, PaymentOrderDecision, PaymentOrderDetail, PaymentOrderPage, PrepareAllocationReversal,
  PreparePaymentAllocation, PreparePaymentOrder, RecordManualPaymentOutcome, SellerPaymentItemPage, SellerPaymentItemSchema, type PaymentAllocationPlan, type PaymentOrder } from "../../src/settlements/payment-orders/contracts";
import { SettlementReceiptSchema } from "../../src/settlements/receipt-contracts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { at, destination, options, permit, SettlementDirectorySelect, settlementPath, useSettlementNavigation } from "./shared";
import { paymentPreparationSource } from "./form-definition";
import { paymentMovementAction } from "./payment-movement";
import { PaymentChargePicker, paymentPreparationItems } from "./payment-charge";
import { PaymentStatementPicker } from "./payment-statement";
import { PaymentReceiptPicker } from "./payment-receipt";
type Values = Record<string, any>;
type Kind = "payment-orders" | "payment-items" | "payment-allocations" | "allocation-reversals";
const labels: Record<string, string> = { prepared: "准备", pending: "待付款", processing: "处理中", succeeded: "已核成功", failed: "已核失败", closed: "已关闭", unknown: "原结果待核", waiting_conditions: "待条件", ready: "待提交", cancelled: "未外发已撤销", reserved: "回退已占额" };
const formTo = (enterpriseId: string, action: string, recordId = "new") => destination("settlement-payment-form", { enterpriseId, action, recordId });
const definitions = {
  prepare: { title: "准备付款明细", kind: "payment-orders", path: "payment-orders", permission: "settlements:prepare", schema: PreparePaymentOrder },
  confirm: { title: "核实付款人确认", kind: "payment-orders", path: "payment-orders/:id/confirmation", permission: "settlements:money", schema: ConfirmPaymentOrder },
  payment: { title: "登记付款请求", kind: "payment-orders", path: "payment-orders/:id/decision", permission: "settlements:money", schema: PaymentOrderDecision },
  observe: { title: "核原渠道结果", kind: "payment-orders", path: "payment-orders/:id/observation", permission: "settlements:money", schema: ObservePaymentResult },
  receipt: { title: "关联本方真实到账", kind: "payment-items", path: "payment-items/:id/receipt", permission: "settlements:money", schema: LinkPaymentReceipt },
  manual: { title: "核人工付款结果", kind: "payment-items", path: "payment-items/:id/manual-outcome", permission: "settlements:money", schema: RecordManualPaymentOutcome },
  allocate: { title: "准备受益分配", kind: "payment-allocations", path: "payment-allocations", permission: "settlements:money", schema: PreparePaymentAllocation },
  allocation: { title: "核分配条件及结果", kind: "payment-allocations", path: "payment-allocations/:id/decision", permission: "settlements:money", schema: DecidePaymentAllocation },
  reverse: { title: "申请分配回退", kind: "payment-allocations", path: "allocation-reversals", permission: "settlements:refund", schema: PrepareAllocationReversal },
  reversal: { title: "核分配回退结果", kind: "allocation-reversals", path: "allocation-reversals/:id/decision", permission: "settlements:refund", schema: DecideAllocationReversal }
} as const;
type Action = keyof typeof definitions;
function paymentReceiptContinuation(input: unknown, scope: { tenantId: string; enterpriseId: string; action: Action; recordId: string }):
  { label: string; to: ReturnType<typeof destination>; movement?: ReturnType<typeof destination> } | undefined {
  const parsed = SettlementReceiptSchema.safeParse(input), { tenantId, enterpriseId, action, recordId } = scope;
  if (!parsed.success || parsed.data.enterprise.tenantId !== tenantId || parsed.data.enterprise.id !== enterpriseId) return;
  const result = parsed.data.settlement;
  if (result.kind !== "payment_order" && result.kind !== "payment_item" && result.kind !== "payment_allocation" && result.kind !== "allocation_reversal") return;
  const value = result.value;
  if (value.tenantId !== tenantId || value.enterpriseId !== enterpriseId) return;
  const target = (kind: Kind, label: string) => ({ label, to: destination("settlement-payment-detail", { enterpriseId, kind, recordId: value.id }) });
  if (result.kind === "payment_order" && (action === "prepare" && recordId === "new" || ["confirm", "payment", "observe"].includes(action) && value.id === recordId))
    return target("payment-orders", "查看原付款总单");
  if (result.kind === "payment_allocation" && (action === "allocate" && recordId === "new" || action === "allocation" && value.id === recordId))
    return target("payment-allocations", "查看原分配计划");
  if (result.kind === "allocation_reversal" && (action === "reverse" && result.value.planId === recordId || action === "reversal" && value.id === recordId))
    return target("allocation-reversals", "查看原分配回退");
  if (result.kind === "payment_item" && (action === "receipt" || action === "manual") && value.id === recordId) {
    const { item } = result.value;
    if (item.id !== recordId || item.enterpriseId !== enterpriseId) return;
    return { ...target("payment-items", "查看原付款子单"),
      movement: action === "receipt" && item.receiptMovementId && item.settlementRecordedAt
        ? destination("settlement-detail", { enterpriseId, kind: "movements", recordId: item.receiptMovementId }) : undefined };
  }
}
async function readRecord(request: ReturnType<typeof useCoreRequest>["request"], enterpriseId: string, kind: Kind, id: string, signal: AbortSignal) {
  if (!["payment-orders", "payment-items", "payment-allocations", "allocation-reversals"].includes(kind)) throw new Error("付款记录类型无效，请从原工作台重新进入");
  const result = await request(settlementPath(enterpriseId, `${kind}/${id}`), { signal });
  const view = kind === "payment-orders" ? { kind, data: PaymentOrderDetail.parse(result) } as const
    : kind === "payment-items" ? { kind, data: SellerPaymentItemSchema.parse(result) } as const
    : kind === "payment-allocations" ? { kind, data: PaymentAllocationDetail.parse(result) } as const
    : { kind, data: AllocationReversalSchema.parse(result) } as const;
  if (view.kind === "payment-allocations" && (view.data.plan.enterpriseId !== enterpriseId || view.data.plan.id !== id
    || view.data.funding.movementId !== view.data.plan.sourceMovementId)) throw new Error("分配记录或资金来源与原企业款项不一致");
  const value = recordValue(view);
  if (value.enterpriseId !== enterpriseId || value.id !== id) throw new Error("付款记录与原企业或办理对象不一致");
  if (view.kind === "payment-items" && (view.data.item.id !== id || view.data.item.enterpriseId !== enterpriseId
    || view.data.item.contract.enterpriseId !== enterpriseId || view.data.item.merchant.enterpriseId !== enterpriseId
    || view.data.item.contract.tenantId !== view.data.tenantId || view.data.item.contract.customerId !== view.data.item.customerId))
    throw new Error("本方付款子单与原销售企业、客户或合同不一致");
  return view;
}
type RecordView = Awaited<ReturnType<typeof readRecord>>;
const recordValue = (value: RecordView) => value.kind === "payment-orders" ? value.data.order : value.kind === "payment-allocations" ? value.data.plan : value.data;
export function SettlementPaymentsWorkspace() {
  const observer = useFinanceObserver();
  const { params, navigate } = useSettlementNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest();
  const [kind, setKind] = useMultimodalListState<Exclude<Kind, "allocation-reversals">>([...queryKey, enterpriseId], "payment-tab", "payment-items");
  const [{ offset, limit }, setPage] = useMultimodalListState([...queryKey, enterpriseId, kind], "payment-page", { offset: 0, limit: 20 });
  const [lookup, setLookup] = useState(""), [invalid, setInvalid] = useState(false);
  const subject = kind === "payment-items" ? "商户子单" : kind === "payment-orders" ? "付款总单" : "受益分配";
  const locate = (input: string) => {
    const id = input.trim();
    const valid = z.string().uuid().safeParse(id).success;
    setInvalid(Boolean(id) && !valid);
    if (valid) navigate("settlement-payment-detail", { enterpriseId, kind, recordId: id });
  };
  type Row = PaymentOrder | PaymentAllocationPlan | import("zod").z.infer<typeof SellerPaymentItemSchema>;
  const key = [...queryKey, "settlement-payments", enterpriseId, kind, offset, limit];
  const query = useQuery<{ rows: Row[]; total: number }>({ queryKey: key, queryFn: async ({ signal }) => {
    const value = await request(settlementPath(enterpriseId, kind), { params: { offset, limit }, signal });
    return kind === "payment-orders" ? PaymentOrderPage.parse(value) : kind === "payment-items" ? SellerPaymentItemPage.parse(value) : PaymentAllocationPage.parse(value);
  } });
  const workspaceActions: CoreAdminPageAction<unknown>[] = [
    { id: "back", kind: "navigate", label: "返回账务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) },
    { id: "prepare", kind: "navigate", label: "准备付款", permissions: permit("settlements:prepare"), to: formTo(enterpriseId, "prepare") },
    { id: "allocate", kind: "navigate", label: "准备受益分配", permissions: permit("settlements:money"), to: formTo(enterpriseId, "allocate") }
  ];
  return <CorePage actions={observer ? workspaceActions.filter(item => item.id === "back") : workspaceActions} view={<Tabs className="uxd-section-tabs" activeKey={kind} items={[{ key: "payment-items", label: "本方商户子单" }, { key: "payment-orders", label: "获权付款总单" }, { key: "payment-allocations", label: "受益分配" }]}
    onChange={value => { setLookup(""); setInvalid(false); setKind(value as typeof kind); }} />}>
    {invalid && <Alert type="warning" title={`请填写完整的${subject}编号`} />}
    <MultimodalList<Row> key={kind} controls={<SearchField label={`按编号打开${subject}`} placeholder={`输入完整${subject}编号，回车查看`}
      value={lookup} onValueChange={value => { setLookup(value); setInvalid(false); }} onSearch={locate} />} caption="付款与受益分配" query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => setPage({ offset: next, limit: size }) }} columns={[
      { title: kind === "payment-items" ? "销方 / 子单号" : kind === "payment-orders" ? "实际付款人 / 总单号" : "受益方 / 分配单号", key: "record", ...columnRole.primary(205), render: (_, value) => <DataTableText primary={"item" in value ? value.item.contract.sellerName : "actualPayer" in value ? value.actualPayer : [...new Set(value.items.map(i => i.beneficiary.accountName))].join("、")} secondary={<ShortCode value={value.id} />} /> },
      { title: kind === "payment-items" ? "购方" : kind === "payment-orders" ? "合同销方" : "来源款项", key: "party", ...columnRole.text(180),
          render: (_, r) => "item" in r ? r.item.contract.buyerName : "actualPayer" in r ? [...new Set(r.items.map(i => i.contract.sellerName))].join("、") : <ShortCode value={r.sourceMovementId} /> },
        { title: kind === "payment-items" ? "关联合同" : kind === "payment-orders" ? "交易模式" : "关联总单", key: "source", ...columnRole.code(144),
          render: (_, r) => "item" in r ? <ShortCode value={r.item.contract.business.id} /> : "actualPayer" in r ? (r.transactionMode === "MULTI_DIRECT" ? "多直接合同" : "单主承运") : <ShortCode value={r.paymentOrderId} /> },
        { title: kind === "payment-items" ? "应收明细" : kind === "payment-orders" ? "商户子单" : "分配明细", key: "count", ...columnRole.compact(),
          render: (_, r) => ("item" in r ? r.item.debts.length : r.items.length) + " 笔" },
        { title: kind === "payment-items" ? "到账凭证" : kind === "payment-orders" ? "渠道接入" : "分配渠道", key: "channel", ...columnRole.text(124),
          render: (_, r) => "item" in r ? <ShortCode value={r.item.receiptMovementId} empty="未关联" /> : "actualPayer" in r
            ? ({ manual: "人工", ready: "已接入", not_connected: "未接入" })[r.channelStatus] : r.channelId ?? "人工" },
        { title: "金额（元）", key: "amount", ...columnRole.money(128), render: (_, value) => "item" in value ? value.item.amount : value.amount },
      { title: "状态", key: "state", ...columnRole.status(), render: (_, value) => "item" in value ? labels[value.item.state] : "state" in value ? labels[value.state] : value.items.map(item => labels[item.state]).join("、") },
      { title: "来源时间", dataIndex: "updatedAt", ...columnRole.dateTime(), render: at },
      { title: "操作", key: "action", render: (_, value) => <Button onClick={() => navigate("settlement-payment-detail", { enterpriseId, kind, recordId: value.id })}>查看办理</Button> }
    ]} />
  </CorePage>;
}
export function SettlementPaymentDetailPage() {
  const { params, navigate, can } = useSettlementNavigation(), { enterpriseId, recordId } = params, kind = params.kind as Kind, { request, queryKey } = useCoreRequest();
  const session = useCoreSession();
  const query = useQuery({ queryKey: [...queryKey, "settlement-payment-detail", enterpriseId, kind, recordId], queryFn: ({ signal }) => readRecord(request, enterpriseId, kind, recordId, signal) });
  const view = query.error || query.isPlaceholderData ? undefined : query.data, blocked = !query.isSuccess || query.isFetching || query.fetchStatus !== "idle";
  const observer = useFinanceObserver();
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回付款分配", slot: "navigation", to: destination("settlement-payments", { enterpriseId }) }];
  const action = (name: Action) => actions.push({ id: name, kind: "navigate", label: definitions[name].title, permissions: permit(definitions[name].permission), disabled: blocked, to: formTo(enterpriseId, name, recordId) });
  if (view?.kind === "payment-orders") { if (view.data.order.state === "prepared") action("confirm"); action("payment"); if (view.data.order.dispatchOperationId) action("observe"); }
  if (view?.kind === "payment-items") { action("receipt"); if (!view.data.item.integrationBinding && ["pending", "unknown"].includes(view.data.item.state)) action("manual"); }
  if (view?.kind === "payment-items" && view.data.enterpriseId === enterpriseId && view.data.id === recordId
    && view.data.item.adjustedReceipt && view.data.item.receiptMovementId) actions.push({ id: "adjusted-receipt", kind: "navigate",
    label: "查看原收款和余款", permissions: permit("settlements:read"),
    disabled: !query.isSuccess || query.isFetching || query.isPlaceholderData || query.fetchStatus !== "idle",
    to: destination("settlement-detail", { enterpriseId, kind: "movements", recordId: view.data.item.receiptMovementId }) });
  if (view?.kind === "payment-items" && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle"
    && can("settlements:read") && session.isCurrent("multimodal") && view.data.tenantId === session.data?.tenantId) {
    const movement = paymentMovementAction(enterpriseId, view.data);
    if (movement) actions.push(movement);
  }
  if (view?.kind === "payment-allocations") {
    action("allocation"); action("reverse");
    actions.push({ id: "source-funds", kind: "navigate", label: "查看原款项资金", permissions: permit("settlements:read"), disabled: blocked,
      to: destination("settlement-detail", { enterpriseId: view.data.plan.enterpriseId, kind: "movements", recordId: view.data.plan.sourceMovementId }) });
  }
  if (view?.kind === "allocation-reversals") action("reversal");
  const items = view?.kind === "payment-orders" ? view.data.order.items : view?.kind === "payment-items" ? [view.data.item] : [];
  const ownItem = view?.kind === "payment-items" && !blocked && session.isCurrent("multimodal") && can("settlements:read")
    && view.data.tenantId === session.data?.tenantId && view.data.enterpriseId === enterpriseId && view.data.id === recordId ? view.data.item : undefined;
  const originalBills = [...new Set(ownItem?.debts.flatMap(debt => debt.statementId ? [debt.statementId] : []))];
  const adjustedLines = ownItem?.adjustedReceipt?.lines.flatMap(line => line.capacity ? [{ ...line, capacity: line.capacity }] : []);
  return <RecordDetailLayout title="付款与分配原记录" onBack={() => navigate("settlement-payments", { enterpriseId })} header={<CorePage actions={observer ? actions.filter(item => ["back","adjusted-receipt","source-funds"].includes(item.id)) : actions}>{null}</CorePage>}
    facts={view ? [{ key: "id", label: "原编号", value: recordId }, { key: "revision", label: "修订", value: recordValue(view).revision }, { key: "time", label: "来源更新", value: at(recordValue(view).updatedAt) }] : []}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}><RecordDetailStack>
      {view?.kind === "payment-orders" && <><RecordFacts items={[
        { key: "mode", label: "交易模式", value: view.data.order.transactionMode === "SINGLE_LEAD" ? "单主承运" : "多承运商直接签约" },
        { key: "total", label: "付款总额", value: `${view.data.order.amount} 元` }, { key: "payer", label: "实际付款人", value: view.data.order.actualPayer },
        { key: "state", label: "付款结果", value: labels[view.data.order.state] }, { key: "known", label: "已核明／待核子单", value: `${view.data.knownItems}／${view.data.unresolvedItems}` },
        { key: "channel", label: "办理渠道", value: view.data.order.channelStatus === "manual" ? "逐企业人工付款" : view.data.order.channel?.id ?? "未接通" }
      ]} />{view.data.order.unavailableReason && <Alert type="warning" title="渠道尚未具备" description={view.data.order.unavailableReason} />}
        <Table rowKey="id" pagination={false} dataSource={view.data.observations} columns={[{ title: "原结果", dataIndex: "id" }, { title: "核实", key: "result", render: (_, row) => row.outcome === "applied" ? "已按原结果记录" : row.reason }, { title: "时间", dataIndex: "updatedAt", render: at }]} /></>}
      {items.length > 0 && <Table rowKey="id" pagination={false} dataSource={items} columns={[
        { title: "销售主体／合同", key: "seller", render: (_, item) => <DataTableText primary={item.contract.sellerName} secondary={item.contract.business.id} /> },
        { title: "金额（元）", dataIndex: "amount" }, { title: "客户付款", dataIndex: "state", render: value => labels[value] },
        { title: "企业到账", key: "arrival", render: (_, item) => item.receiptMovementId ? `已核实 ${at(item.settlementRecordedAt)}` : "未核实" },
        { title: "债务核销", key: "debt", render: (_, item) => item.adjustedReceipt
          ? <DataTableText primary={`${item.adjustedReceipt.basis === "uncontested" ? "按无争议额" : "按调减后额度"}核销 ${item.adjustedReceipt.allocatedAmount} 元`}
            secondary={`到账关联时，本合同未核销 ${item.adjustedReceipt.unallocatedAtLink} 元`} />
          : item.debtApplied ? "已关联原账" : "未核销" },
        { title: "收款账户", key: "account", render: (_, item) => `${item.merchant.account.accountName} · ${item.merchant.account.bankName} · ${item.merchant.account.accountNumber}` }
      ]} />}
      {originalBills.length > 0 && <RecordFacts items={originalBills.map(id => ({ key: id, label: "原付款账单", value:
        <Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: "statements", recordId: id })}>
          <DataTableText primary="查看原账单" secondary={id} />
        </Button>
      }))} />}
      {adjustedLines?.length ? <Table rowKey="chargeId" pagination={adjustedLines.length > 10 ? { pageSize: 10 } : false} dataSource={adjustedLines} columns={[
        { title: "核销对应费用", dataIndex: "chargeId" }, { title: "当时实际费用（元）", dataIndex: "confirmedGross" },
        { title: "原已核销与其他待付", render: (_, line) => <DataTableText primary={`此前净核销 ${line.capacity.allocatedNet} 元`}
          secondary={`其他待付占用 ${line.capacity.otherPaymentHeld} 元`} /> },
        { title: "当时账单与争议限制", render: (_, line) => <DataTableText primary={line.capacity.statementAvailable === null ? "未取账单可核销额" : `账单可核销 ${line.capacity.statementAvailable} 元`}
          secondary={line.capacity.uncontestedAvailable === null ? undefined : `无争议可核销 ${line.capacity.uncontestedAvailable} 元`} /> },
        { title: "该到账本次核销（元）", dataIndex: "appliedAmount" }
      ]} /> : null}
      {view?.kind === "payment-allocations" && <><RecordFacts items={[
        { key: "funds", label: "原客户收款", value: view.data.plan.sourceMovementId }, { key: "held", label: "分配共同占额", value: `${view.data.funding.distributionHeldAmount} 元` },
        { key: "refund", label: "未扣预收用途的余额", value: `${view.data.funding.availableForRefund} 元` }, { key: "auth", label: "企业授权", value: view.data.plan.authorization },
        { key: "funding", label: "退款出资与回退", value: view.data.plan.refundFunding }
      ]} /><Table rowKey="id" pagination={false} dataSource={view.data.plan.items} columns={[
        { title: "受益项", dataIndex: "id" }, { title: "受益主体", key: "beneficiary", render: (_, item) => item.beneficiary.accountName },
        { title: "金额（元）", dataIndex: "amount" }, { title: "状态", dataIndex: "state", render: value => labels[value] }, { title: "条件", dataIndex: "condition" }
      ]} /><Table rowKey="id" pagination={false} dataSource={view.data.reversals} columns={[
        { title: "回退编号", dataIndex: "id" }, { title: "金额（元）", dataIndex: "amount" }, { title: "状态", dataIndex: "state", render: value => labels[value] },
        { title: "操作", key: "action", render: (_, value) => <Button onClick={() => navigate("settlement-payment-detail", { enterpriseId, kind: "allocation-reversals", recordId: value.id })}>核对回退</Button> }
      ]} /></>}
      {view?.kind === "allocation-reversals" && <RecordFacts items={[
        { key: "amount", label: "回退金额", value: `${view.data.amount} 元` }, { key: "state", label: "原回退状态", value: labels[view.data.state] },
        { key: "refund", label: "供应商原退款", value: view.data.refundId ?? "未核实" }, { key: "customer", label: "客户退款", value: "沿原客户退款独立办理" },
        { key: "evidence", label: "原依据", value: view.data.evidence }
      ]} />}
    </RecordDetailStack></QueryState>
  </RecordDetailLayout>;
}
export function SettlementPaymentFormPage() {
  return useFinanceObserver() ? <FinanceObserverNotice pageId="settlement-payments" /> : <EnterpriseSettlementPaymentFormPage />;
}
function EnterpriseSettlementPaymentFormPage() {
  const { params } = useSettlementNavigation(), { queryKey } = useCoreRequest();
  return <SettlementPaymentForm key={JSON.stringify([queryKey, params])} />;
}
function SettlementPaymentForm() {
  const { params, can } = useSettlementNavigation(), { enterpriseId } = params, preparation = paymentPreparationSource(params);
  const recordId = preparation ? "new" : params.recordId, action = (preparation ? "prepare" : params.action) as Action;
  const sourceStatementId = preparation?.kind === "statement" ? preparation.id : undefined;
  const sourceChargeId = preparation?.kind === "charge" ? preparation.id : undefined;
  const session = useCoreSession(), tenantId = session.data?.tenantId;
  const definition = Object.prototype.hasOwnProperty.call(definitions, action) ? definitions[action] : undefined;
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), needs = recordId !== "new";
  const selectedItems = Form.useWatch("items", { form, preserve: true }) as Values[] | undefined;
  const validRoute = Boolean(definition && enterpriseId && recordId && needs !== (action === "prepare" || action === "allocate"));
  const [baseline, setBaseline] = useState<number>();
  const query = useQuery({ queryKey: [...queryKey, "settlement-payment-form", enterpriseId, action, recordId], enabled: needs && validRoute, meta: { liveRefresh: false },
    queryFn: ({ signal }) => { if (!definition) throw new Error("办理入口无效"); return readRecord(request, enterpriseId, definition.kind, recordId, signal); } });
  const current = query.data ? recordValue(query.data) : undefined;
  const stable = query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" && !query.error;
  // 原输入始终对应首次稳定读取的修订；刷新只能揭示冲突，不能替换提交依据。
  useEffect(() => {
    if (validRoute && needs && stable && current && baseline === undefined) setBaseline(current.revision);
  }, [validRoute, needs, stable, current?.revision, baseline]);
  const changed = Boolean(needs && baseline !== undefined && current && baseline !== current.revision);
  const unavailable = !validRoute || needs && (!stable || baseline === undefined || changed);
  const editor = useCoreForm({ form, permissions: permit(definition?.permission ?? "settlements:read"), disabled: unavailable || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt),
    onSave: async values => {
      if (!definition || unavailable) throw new Error("请先核对原付款记录及当前修订");
      const fields = { ...values }, amount = (raw: string) => { if (!/^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(raw)) throw new Error("金额须为非负十进制元，最多两位小数"); return `${raw.split(".")[0]}.${(raw.split(".")[1] ?? "").padEnd(2, "0")}`; };
      if (action === "prepare") { fields.channelId ||= null; fields.items = paymentPreparationItems(fields.items ?? [], amount); }
      if (action === "allocate") { fields.channelId ||= null; fields.paymentOrderId ||= null; fields.paymentItemId ||= null; fields.items = (fields.items ?? []).map((item: Values) => ({ counterpartyId: item.counterpartyId, accountId: item.accountId,
        condition: item.condition, notBefore: item.notBefore ?? null, debts: [{ chargeId: item.chargeId, amount: amount(item.amount) }] })); }
      if (action === "confirm") fields.externalConfirmation = fields.payerName ? { payerName: fields.payerName, at: fields.confirmedAt, evidence: fields.payerEvidence } : null;
      delete fields.payerName; delete fields.confirmedAt; delete fields.payerEvidence;
      if (action === "receipt") {
        fields.itemId = recordId;
        if (fields.debtHandling === "after_reduction" || fields.debtHandling === "uncontested") {
          if (!can("settlements:allocate")) throw new Error("按当前可核销额办理须有核销权限");
          if (fields.debtHandling === "after_reduction") fields.applyAfterReduction = true;
          else fields.applyUncontested = true;
        }
        delete fields.debtHandling;
      }
      if (action === "allocation") { fields.paymentMovementId ||= null; fields.externalReference ||= null; fields.beneficiaryAccountNumber ||= null; fields.occurredAt ??= null; }
      if (action === "reversal") { fields.refundId ||= null; fields.externalReference ||= null; fields.occurredAt ??= null; }
      if (action === "reverse") { fields.planId = recordId; fields.expectedPlanRevision = baseline; fields.amount = amount(fields.amount); }
      const body = definition.schema.parse({ ...fields, operationId: crypto.randomUUID(), ...(needs && action !== "reverse" ? { expectedRevision: baseline } : {}) });
      const { operationId: _operationId, ...command } = body; return operation.execute(settlementPath(enterpriseId, definition.path.replace(":id", recordId)), command);
    } });
  const locked = unavailable || !operation.ready || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(definition?.permission ?? "settlements:read");
  const text = (name: string | (string | number)[], label: string, required = true) => <Form.Item name={name} label={label} rules={[{ required }]}><Input disabled={locked} /></Form.Item>;
  const date = (name: string | (string | number)[], label: string, required = true) => <Form.Item name={name} label={label} rules={[{ required }]} getValueProps={value => ({ value: value ? dayjs(value) : null })}
    getValueFromEvent={(value: Dayjs | null) => value?.toISOString() ?? null}><DatePicker showTime disabled={locked} /></Form.Item>;
  const selection = (name: string | (string | number)[], label: string, values: Record<string, string>) => <Form.Item name={name} label={label} rules={[{ required: true }]}><Select options={options(values)} disabled={locked} /></Form.Item>;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: needs && definition ? "返回原记录" : "返回付款分配",
    to: needs && definition ? destination("settlement-payment-detail", { enterpriseId, kind: definition.kind, recordId }) : destination("settlement-payments", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原提交", intent: "review", disabled: !operation.ready || editor.busy || operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt) actions.push({ id: "save", kind: "save", label: definition?.title ?? "办理", form, onSave: editor.submit, disabled: locked, permissions: permit(definition?.permission ?? "settlements:read") });
  const original = validRoute && !operation.unknown && tenantId && session.isCurrent("multimodal") && can("settlements:read") && operation.receipt
    ? paymentReceiptContinuation(operation.receipt, { tenantId, enterpriseId, action, recordId }) : undefined;
  if (original) {
    actions.push({ id: "saved-payment", kind: "navigate", label: original.label, to: original.to, permissions: permit("settlements:read") });
    if (original.movement) actions.push({ id: "saved-payment-movement", kind: "navigate", label: "查看本方实际到账及核销",
      to: original.movement, permissions: permit("settlements:read") });
  }
  if (changed && definition && !operation.unknown && !operation.receipt) actions.push({ id: "current", kind: "navigate", label: "查看当前版本",
    to: destination("settlement-payment-detail", { enterpriseId, kind: definition.kind, recordId }) });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={definition?.title} actions={actions}>
      {!validRoute && <Alert type="error" title="办理入口无效" description="请返回付款分配，从原记录选择办理动作。" />}
      {needs && validRoute && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {changed && !operation.unknown && !operation.receipt && <Alert type="warning" title="原付款记录已有新修订"
        description={`本页仍保留修订${baseline}的输入；当前为修订${current!.revision}，请查看当前版本后重新办理。`} />}
      {operation.receipt && <Alert type="success" title="已保存原业务结果" description={`操作号 ${operation.receipt.operationId}`} />}
      {operation.unknown && <Alert type="warning" title="结果待核" description={`保留原操作号 ${operation.operationId}，请查询原提交。`} />}
      {Boolean(editor.error || operation.failure) && <Alert type="error" title="本次办理未确认成功" description={enterpriseOperationFailure(editor.error || operation.failure)} />}
      <FormSection title="办理内容">
        {action === "prepare" && <>{text("actualPayer", "实际付款人")}{text("channelId", "已核商户渠道编号，人工付款留空", false)}{date("expiresAt", "付款方案有效期")}</>}
        {action === "confirm" && <>{text("confirmationReference", "原付款人确认引用")}{text("payerName", "人工确认付款人，在线确认留空", false)}{date("confirmedAt", "付款人真实确认时间", false)}{text("payerEvidence", "原付款人确认凭据", false)}</>}
        {action === "payment" && selection("decision", "办理动作", { start: "固定渠道外发操作", unknown: "原结果未知", cancel_prepared: "关闭未确认准备稿" })}
        {action === "observe" && text("resultReference", "原已核渠道事件引用")}
        {action === "receipt" && query.data?.kind === "payment-items" && can("settlements:allocate") && !query.data.data.item.debtApplied
          && query.data.data.item.debts.every(debt => debt.chargeId !== null) && <Form.Item name="debtHandling" preserve={false} label="到账核销方式"
          extra="费用已调减或账单有异议时，可按当前上限核销。未核销金额留在原收款中，退款或结转须另行核准。">
          <Select allowClear disabled={locked} placeholder="按原付款明细核销"
            options={[{ value: "after_reduction", label: "按已确认调减后的余额核销" }, { value: "uncontested", label: "按当前无争议金额核销" }]} />
        </Form.Item>}
        {action === "receipt" && <>{query.data?.kind === "payment-items" && !query.isPlaceholderData && !query.error && <PaymentReceiptPicker enterpriseId={enterpriseId}
          original={query.data.data} disabled={locked || query.isFetching || query.fetchStatus !== "idle"} onSelect={movementId => {
            form.setFieldValue("movementId", movementId); editor.formProps.onValuesChange?.({ movementId }, form.getFieldsValue(true));
          }} />}
          <Form.Item name="movementId" label="已选原收款凭证" rules={[{ required: true }]}><Input readOnly disabled={locked} /></Form.Item></>}
        {action === "manual" && <>{selection("outcome", "实际核对结果", { unknown: "仍待核实，保留占额", closed: "已核实关闭，不会继续付款" })}
          {text("reference", "原付款人及银行核对凭据引用")}{date("occurredAt", "真实核对发生时间")}</>}
        {action === "allocate" && <>{text("sourceMovementId", "原客户收款编号")}{text("paymentOrderId", "原付款总单编号", false)}{text("paymentItemId", "本方原子交易编号", false)}
          {text("authorization", "企业受益分配授权依据")}{text("refundFunding", "退款出资与回退安排")}{text("channelId", "已核分配渠道，人工付款留空", false)}</>}
        {action === "allocation" && <>{text("itemId", "原受益分配项编号")}{selection("decision", "办理动作", { ready: "条件已核实", start: "登记原外发", cancel_before_start: "撤销确定未外发项", unknown: "原结果未知", succeeded: "核实真实付款", failed: "核实确定失败" })}
          {text("paymentMovementId", "原真实供应商付款编号", false)}{text("beneficiaryAccountNumber", "真实付款回执上的受益账户", false)}{text("externalReference", "原分配结果引用", false)}{date("occurredAt", "实际结果发生时间", false)}</>}
        {action === "reverse" && <>{text("allocationItemId", "原成功分配项编号")}{text("amount", "本次回退金额（元）")}</>}
        {action === "reversal" && <>{selection("decision", "办理动作", { start: "登记回退外发", cancel_before_start: "撤销确定未外发回退", unknown: "回退结果未知", succeeded: "核实真实回退", failed: "核实确定失败" })}
          {text("refundId", "原供应商付款退款编号", false)}{text("externalReference", "原回退结果引用", false)}{date("occurredAt", "实际结果发生时间", false)}</>}
        <Form.Item name="evidence" label="真实依据与处理说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
      </FormSection>
      {(action === "prepare" || action === "allocate") && <Form.List name="items">{(fields, controls) => <FormSection title={action === "prepare" ? "逐销售方债务" : "逐受益人债务"}>
        {action === "prepare" && sourceStatementId && <PaymentStatementPicker enterpriseId={enterpriseId} statementId={sourceStatementId} disabled={locked || fields.length >= 100} onSelect={source => {
          const items = form.getFieldValue("items") as Values[] | undefined;
          if (items?.some(item => item?.enterpriseId === source.enterpriseId && item?.chargeId === source.chargeId)) throw new Error("该费用已选入，请在原项核实金额");
          controls.add(source); editor.formProps.onValuesChange?.({ items: form.getFieldValue("items") }, form.getFieldsValue(true));
        }} />}
        {action === "prepare" && !sourceStatementId && <PaymentChargePicker enterpriseId={enterpriseId} initialChargeId={sourceChargeId} disabled={locked || fields.length >= 100} onSelect={source => {
          const items = form.getFieldValue("items") as Values[] | undefined;
          if (items?.some(item => item?.enterpriseId === source.enterpriseId && item?.chargeId === source.chargeId)) throw new Error("该费用已选入，请在原项核实金额");
          controls.add(source); editor.formProps.onValuesChange?.({ items: form.getFieldValue("items") }, form.getFieldsValue(true));
        }} />}
        {fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}项`}>
          {action === "prepare" && selectedItems?.[item.name]?.originalCharge ? <>
            {["enterpriseId", "customerId", "businessKind", "businessId", "chargeId"].map(name => <Form.Item key={name} name={[item.name, name]} hidden rules={[{ required: true }]}><Input /></Form.Item>)}
            <Form.Item name={[item.name, "statementId"]} hidden><Input /></Form.Item>
            <RecordFacts items={[
              { key: "charge", label: "原费用", value: selectedItems[item.name].originalCharge.title },
              { key: "seller", label: "收款企业", value: selectedItems[item.name].originalCharge.sellerName },
              { key: "customer", label: "原合同客户", value: selectedItems[item.name].originalCharge.customerName },
              { key: "business", label: "原合同", value: selectedItems[item.name].businessId },
              { key: "statement", label: "原账单", value: selectedItems[item.name].statementId ?? "未指定账单" }
            ]} />
            <Form.Item name={[item.name, "accountId"]} label="本企业已核实收款账户" rules={[{ required: true }]}>
              <SettlementDirectorySelect enterpriseId={selectedItems[item.name].enterpriseId} kind="account" disabled={locked} /></Form.Item>
          </> : action === "prepare" ? <>{text([item.name, "enterpriseId"], "实际销售企业编号")}{text([item.name, "customerId"], "该企业原客户编号")}
            {selection([item.name, "businessKind"], "合同类型", { transport: "运输合同", service: "独立服务" })}{text([item.name, "businessId"], "原合同编号")}{text([item.name, "statementId"], "原无争议账单编号", false)}</>
            : <>{text([item.name, "counterpartyId"], "原供应商编号")}{text([item.name, "condition"], "分配条件")}{date([item.name, "notBefore"], "约定最早分配时间", false)}</>}
          {!(action === "prepare" && selectedItems?.[item.name]?.originalCharge) && <>{text([item.name, "accountId"], action === "prepare" ? "销售企业已核收款账户编号" : "供应商已核受益账户编号")}
            {text([item.name, "chargeId"], action === "prepare" ? "原费用编号，合同预收留空" : "原供应商应付费用编号", action !== "prepare")}</>}{text([item.name, "amount"], "本次金额（元）")}
          <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此项</Button></FormSection>)}
        <Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>{action === "prepare" ? "按原合同手工填写其他明细" : "增加一项"}</Button>
      </FormSection>}</Form.List>}
    </CorePage>
  </Form>;
}
export function settlementPaymentPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "settlement-payments", path: "/enterprises/:enterpriseId/payments", title: "付款与受益分配", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementPaymentsWorkspace },
    { id: "settlement-payment-detail", path: "/enterprises/:enterpriseId/payments/:kind/:recordId", title: "付款分配详情", parent: "settlement-payments", permissions: permit("settlements:read"), component: SettlementPaymentDetailPage },
    { id: "settlement-payment-form", path: "/enterprises/:enterpriseId/payments/handle/:action/:recordId", title: "付款分配办理", parent: "settlement-payments", permissions: permit("settlements:read"), component: SettlementPaymentFormPage }
  ];
}

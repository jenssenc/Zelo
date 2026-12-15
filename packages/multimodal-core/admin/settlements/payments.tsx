/** 付款与分配集中工作台，复用公共列表/详情/表单和原操作恢复；不在页面确认外部资金。 */
import { useFinanceObserver, FinanceObserverNotice } from "../directory-shared";
import { useState, type ComponentType } from "react";
import { z } from "zod";
import { SearchField } from "@rental-os/platform-admin/ui";
import { useMultimodalListState } from "../transport-resources/shared";
import { useQuery } from "@tanstack/react-query";
import { Building2, CreditCard, Landmark } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, DataTableText, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DataTableMoney, DatePicker, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts, Tabs, type DataTableStatusTone, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { AllocationReversalSchema, ConfirmPaymentOrder, DecideAllocationReversal, DecidePaymentAllocation, LinkPaymentReceipt, ObservePaymentResult,
  PaymentAllocationDetail, PaymentAllocationPage, PaymentOrderDecision, PaymentOrderDetail, PaymentOrderPage, PrepareAllocationReversal,
  PreparePaymentAllocation, PreparePaymentOrder, RecordManualPaymentOutcome, SellerPaymentItemPage, SellerPaymentItemSchema, type PaymentAllocationPlan, type PaymentOrder } from "../../src/settlements/payment-orders/contracts";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardPriceBoard,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  ShortCode,
  StatusPill,
  TabularText,
} from "../list-ui";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { at, destination, options, permit, settlementPath, useSettlementNavigation } from "./shared";

const paymentTone = (state: string): DataTableStatusTone => {
  if (state === "succeeded") return "success";
  if (["pending", "processing", "unknown", "waiting_conditions", "ready", "reserved"].includes(state)) return "warning";
  if (["failed", "closed"].includes(state)) return "error";
  return "neutral";
};
import dayjs, { type Dayjs } from "dayjs";
type Values = Record<string, any>;
type Kind = "payment-orders" | "payment-items" | "payment-allocations" | "allocation-reversals";
const labels: Record<string, string> = { prepared: "准备", pending: "待付款", processing: "处理中", succeeded: "已核成功", failed: "已核失败", closed: "已关闭", unknown: "原结果待核", waiting_conditions: "待条件", ready: "待提交", reserved: "回退已占额" };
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
async function readRecord(request: ReturnType<typeof useCoreRequest>["request"], enterpriseId: string, kind: Kind, id: string, signal: AbortSignal) {
  const result = await request(settlementPath(enterpriseId, `${kind}/${id}`), { signal });
  return kind === "payment-orders" ? { kind, data: PaymentOrderDetail.parse(result) } as const
    : kind === "payment-items" ? { kind, data: SellerPaymentItemSchema.parse(result) } as const
    : kind === "payment-allocations" ? { kind, data: PaymentAllocationDetail.parse(result) } as const
    : { kind, data: AllocationReversalSchema.parse(result) } as const;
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
  const query = useQuery<{ rows: Row[]; total: number }>({ meta: { liveRefresh: false }, queryKey: key, queryFn: async ({ signal }) => {
    const value = await request(settlementPath(enterpriseId, kind), { params: { offset, limit }, signal });
    return kind === "payment-orders" ? PaymentOrderPage.parse(value) : kind === "payment-items" ? SellerPaymentItemPage.parse(value) : PaymentAllocationPage.parse(value);
  } });
  const cardView: ListCard<Row> & { defaultView: "list" } = {
    defaultView: "list",
    title: value => "item" in value ? value.item.contract.sellerName : "actualPayer" in value ? value.actualPayer : "供应商受益分配",
    subtitle: value => value.id,
    status: value => {
      const stateKey = "item" in value ? value.item.state : "state" in value ? value.state : value.items[0]?.state ?? "prepared";
      const label = "item" in value ? labels[value.item.state] : "state" in value ? labels[value.state] : value.items.map(item => labels[item.state]).join("、");
      return <>
        <StatusPill tone={paymentTone(stateKey)}>{label}</StatusPill>
        {"item" in value ? <CardBadge>商户子单</CardBadge> : "actualPayer" in value ? <CardBadge>付款总单</CardBadge> : <CardBadge>受益分配</CardBadge>}
      </>;
    },
    body: value => {
      const amount = "item" in value ? value.item.amount : value.amount;
      return (
        <CardStack>
          <CardPriceBoard label="金额（含税）" value={`¥ ${amount}`} badge={"item" in value ? (value.item.debtApplied ? "已关联原账" : "未核销") : "actualPayer" in value ? `${value.items.length} 笔子单` : `${value.items.length} 笔受益项`} />
          <CardMetaList>
            {"item" in value ? <>
              <CardMetaRow icon={Landmark}>{value.item.merchant.account.accountName} · {value.item.merchant.account.bankName}</CardMetaRow>
              <CardMetaRow icon={CreditCard} muted>{value.item.receiptMovementId ? `已核实到账 · ${shortAt(value.item.settlementRecordedAt)}` : "尚未核实企业到账"}</CardMetaRow>
            </> : "actualPayer" in value ? <>
              <CardMetaRow icon={Building2}>{value.transactionMode === "SINGLE_LEAD" ? "单主承运" : "多承运商直接签约"}</CardMetaRow>
              <CardMetaRow icon={CreditCard} muted>{value.channelStatus === "manual" ? "逐企业人工付款" : value.channel?.id ?? "渠道未接通"}</CardMetaRow>
            </> : <>
              <CardMetaRow icon={Landmark}>原收款：<ShortCode value={value.sourceMovementId} /></CardMetaRow>
              <CardMetaRow icon={Building2} muted>{value.authorization}</CardMetaRow>
            </>}
          </CardMetaList>
          <CardDividerRow label="来源更新" value={shortAt(value.updatedAt)} />
        </CardStack>
      );
    },
    details: value => (
      <CardSection title="付款与分配摘要">
        <CardFacts items={[
          { label: "原编号", value: value.id },
          { label: "金额", value: `CNY ${"item" in value ? value.item.amount : value.amount}` },
          { label: "状态", value: "item" in value ? labels[value.item.state] : "state" in value ? labels[value.state] : value.items.map(item => labels[item.state]).join("、") },
          { label: "修订", value: `v${value.revision}` },
          { label: "来源更新", value: shortAt(value.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (value, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("settlement-payment-detail", { enterpriseId, kind, recordId: value.id }))}>查看办理</NativeButton>
    ),
  };
  const workspaceActions: CoreAdminPageAction<unknown>[] = [
    { id: "back", kind: "navigate", label: "返回账务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) },
    { id: "prepare", kind: "navigate", label: "准备付款", permissions: permit("settlements:prepare"), to: formTo(enterpriseId, "prepare") },
    { id: "allocate", kind: "navigate", label: "准备受益分配", permissions: permit("settlements:money"), to: formTo(enterpriseId, "allocate") }
  ];
  return <CorePage actions={observer ? workspaceActions.filter(item => item.id === "back") : workspaceActions} view={<Tabs activeKey={kind} items={[{ key: "payment-items", label: "本方商户子单" }, { key: "payment-orders", label: "获权付款总单" }, { key: "payment-allocations", label: "受益分配" }]}
    onChange={value => { setLookup(""); setInvalid(false); setKind(value as typeof kind); }} />}>
    {invalid && <Alert type="warning" title={`请填写完整的${subject}编号`} />}
    <MultimodalList<Row> key={kind} controls={<SearchField label={`按编号打开${subject}`} placeholder={`输入完整${subject}编号，回车查看`}
      value={lookup} onValueChange={value => { setLookup(value); setInvalid(false); }} onSearch={locate} />} query={query} queryKey={key} rowKey="id" caption="付款与受益分配" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => setPage({ offset: next, limit: size }) }} columns={[
        { title: kind === "payment-items" ? "销方 / 子单号" : kind === "payment-orders" ? "实际付款人 / 总单号" : "受益方 / 分配单号", key: "record", ...columnRole.primary(220), render: (_, value) => <DataTableText primary={"item" in value ? value.item.contract.sellerName : "actualPayer" in value ? value.actualPayer : [...new Set(value.items.map(i => i.beneficiary.accountName))].join("、")} secondary={<ShortCode value={value.id} />} /> },
        { title: kind === "payment-items" ? "购方" : kind === "payment-orders" ? "合同销方" : "来源款项", key: "party", ...columnRole.text(180),
          render: (_, r) => "item" in r ? r.item.contract.buyerName : "actualPayer" in r ? [...new Set(r.items.map(i => i.contract.sellerName))].join("、") : <ShortCode value={r.sourceMovementId} /> },
        { title: kind === "payment-items" ? "关联合同" : kind === "payment-orders" ? "交易模式" : "关联总单", key: "source", ...columnRole.code(144),
          render: (_, r) => "item" in r ? <ShortCode value={r.item.contract.business.id} /> : "actualPayer" in r ? (r.transactionMode === "MULTI_DIRECT" ? "多直接合同" : "单主承运") : <ShortCode value={r.paymentOrderId} /> },
        { title: kind === "payment-items" ? "应收明细" : kind === "payment-orders" ? "商户子单" : "分配明细", key: "count", ...columnRole.compact(),
          render: (_, r) => ("item" in r ? r.item.debts.length : r.items.length) + " 笔" },
        { title: kind === "payment-items" ? "到账凭证" : kind === "payment-orders" ? "渠道接入" : "分配渠道", key: "channel", ...columnRole.text(124),
          render: (_, r) => "item" in r ? <ShortCode value={r.item.receiptMovementId} empty="未关联" /> : "actualPayer" in r
            ? ({ manual: "人工", ready: "已接入", not_connected: "未接入" })[r.channelStatus] : r.channelId ?? "人工" },
        { title: "金额（元）", key: "amount", ...columnRole.money(128), render: (_, value) => <DataTableMoney formatted={`CNY ${"item" in value ? value.item.amount : value.amount}`} /> },
        { title: "状态", key: "state", ...columnRole.status(116), render: (_, value) => {
          const stateKey = "item" in value ? value.item.state : "state" in value ? value.state : value.items[0]?.state ?? "prepared";
          const label = "item" in value ? labels[value.item.state] : "state" in value ? labels[value.state] : value.items.map(item => labels[item.state]).join("、");
          return <StatusPill tone={paymentTone(stateKey)}>{label}</StatusPill>;
        } },
        { title: "来源时间", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, value) => <RowActions><RowAction onClick={() => navigate("settlement-payment-detail", { enterpriseId, kind, recordId: value.id })}>查看办理</RowAction></RowActions> }
      ]} />
  </CorePage>;
}
export function SettlementPaymentDetailPage() {
  const { params, navigate } = useSettlementNavigation(), { enterpriseId, recordId } = params, kind = params.kind as Kind, { request, queryKey } = useCoreRequest();
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "settlement-payment-detail", enterpriseId, kind, recordId], queryFn: ({ signal }) => readRecord(request, enterpriseId, kind, recordId, signal) }), view = query.data;
  const observer = useFinanceObserver();
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回付款分配", slot: "navigation", to: destination("settlement-payments", { enterpriseId }) }];
  const action = (name: Action) => actions.push({ id: name, kind: "navigate", label: definitions[name].title, permissions: permit(definitions[name].permission), to: formTo(enterpriseId, name, recordId) });
  if (view?.kind === "payment-orders") { if (view.data.order.state === "prepared") action("confirm"); action("payment"); if (view.data.order.dispatchOperationId) action("observe"); }
  if (view?.kind === "payment-items") { action("receipt"); if (!view.data.item.integrationBinding && ["pending", "unknown"].includes(view.data.item.state)) action("manual"); }
  if (view?.kind === "payment-allocations") { action("allocation"); action("reverse"); }
  if (view?.kind === "allocation-reversals") action("reversal");
  const items = view?.kind === "payment-orders" ? view.data.order.items : view?.kind === "payment-items" ? [view.data.item] : [];
  return <RecordDetailLayout title="付款与分配原记录" onBack={() => navigate("settlement-payments", { enterpriseId })} header={<CorePage actions={observer ? actions.filter(item => ["back","adjusted-receipt","source-funds"].includes(item.id)) : actions}>{null}</CorePage>}
    facts={view ? [{ key: "id", label: "原编号", value: recordId }, { key: "revision", label: "修订", value: recordValue(view).revision }, { key: "time", label: "来源更新", value: at(recordValue(view).updatedAt) }] : []}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}><RecordDetailStack>
      {view?.kind === "payment-orders" && <><ListSection title="付款总单概况"><RecordFacts items={[
        { key: "mode", label: "交易模式", value: view.data.order.transactionMode === "SINGLE_LEAD" ? "单主承运" : "多承运商直接签约" },
        { key: "total", label: "付款总额", value: <DataTableMoney formatted={`CNY ${view.data.order.amount}`} /> }, { key: "payer", label: "实际付款人", value: view.data.order.actualPayer },
        { key: "state", label: "付款结果", value: <StatusPill tone={paymentTone(view.data.order.state)}>{labels[view.data.order.state]}</StatusPill> }, { key: "known", label: "已核明／待核子单", value: `${view.data.knownItems}／${view.data.unresolvedItems}` },
        { key: "channel", label: "办理渠道", value: view.data.order.channelStatus === "manual" ? "逐企业人工付款" : view.data.order.channel?.id ?? "未接通" }
      ]} />{view.data.order.unavailableReason && <Alert type="warning" title="渠道尚未具备" description={view.data.order.unavailableReason} />}</ListSection>
        <ListSection title="原渠道核实记录"><Table rowKey="id" pagination={false} dataSource={view.data.observations} columns={[
          { title: "原结果", dataIndex: "id", ...columnRole.code(148), render: value => <ShortCode value={value} /> },
          { title: "核实", key: "result", ...columnRole.primary(220), render: (_, row) => row.outcome === "applied" ? <StatusPill tone="success">已按原结果记录</StatusPill> : row.reason },
          { title: "时间", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> }
        ]} /></ListSection></>}
      {items.length > 0 && <ListSection title="逐笔收付款明细"><Table rowKey="id" pagination={false} dataSource={items} columns={[
        { title: "销售主体 / 合同", key: "seller", ...columnRole.primary(200), render: (_, item) => <DataTableText primary={item.contract.sellerName} secondary={<ShortCode value={item.contract.business.id} />} /> },
        { title: "金额（元）", dataIndex: "amount", ...columnRole.money(124), render: value => <DataTableMoney formatted={`CNY ${value}`} /> },
        { title: "客户付款", dataIndex: "state", ...columnRole.status(108), render: value => <StatusPill tone={paymentTone(value)}>{labels[value]}</StatusPill> },
        { title: "企业到账", key: "arrival", ...columnRole.dateTime(156), render: (_, item) => item.receiptMovementId ? <TabularText>{`已核实 ${shortAt(item.settlementRecordedAt)}`}</TabularText> : <StatusPill tone="neutral">未核实</StatusPill> },
        { title: "债务核销", key: "debt", ...columnRole.status(104), render: (_, item) => <StatusPill tone={item.debtApplied ? "success" : "neutral"}>{item.debtApplied ? "已关联原账" : "未核销"}</StatusPill> },
        { title: "收款账户", key: "account", ...columnRole.text(200), render: (_, item) => `${item.merchant.account.accountName} · ${item.merchant.account.bankName} · ${item.merchant.account.accountNumber}` }
      ]} /></ListSection>}
      {view?.kind === "payment-allocations" && <><ListSection title="受益分配概况"><RecordFacts items={[
        { key: "funds", label: "原客户收款", value: view.data.plan.sourceMovementId }, { key: "held", label: "分配共同占额", value: <DataTableMoney formatted={`CNY ${view.data.funding.distributionHeldAmount}`} /> },
        { key: "refund", label: "剩余可退资金", value: <DataTableMoney formatted={`CNY ${view.data.funding.availableForRefund}`} /> }, { key: "auth", label: "企业授权", value: view.data.plan.authorization },
        { key: "funding", label: "退款出资与回退", value: view.data.plan.refundFunding }
      ]} /></ListSection>
      <ListSection title="受益分配明细"><Table rowKey="id" pagination={false} dataSource={view.data.plan.items} columns={[
        { title: "受益项", dataIndex: "id", ...columnRole.code(140), render: value => <ShortCode value={value} /> },
        { title: "受益主体", key: "beneficiary", ...columnRole.primary(180), render: (_, item) => item.beneficiary.accountName },
        { title: "金额（元）", dataIndex: "amount", ...columnRole.money(124), render: value => <DataTableMoney formatted={`CNY ${value}`} /> },
        { title: "状态", dataIndex: "state", ...columnRole.status(108), render: value => <StatusPill tone={paymentTone(value)}>{labels[value]}</StatusPill> },
        { title: "条件", dataIndex: "condition", ...columnRole.text(180) }
      ]} /></ListSection>
      <ListSection title="分配回退记录"><Table rowKey="id" pagination={false} dataSource={view.data.reversals} columns={[
        { title: "回退编号", dataIndex: "id", ...columnRole.code(148), render: value => <ShortCode value={value} /> },
        { title: "金额（元）", dataIndex: "amount", ...columnRole.money(124), render: value => <DataTableMoney formatted={`CNY ${value}`} /> },
        { title: "状态", dataIndex: "state", ...columnRole.status(108), render: value => <StatusPill tone={paymentTone(value)}>{labels[value]}</StatusPill> },
        { title: "操作", ...columnRole.actions(96), render: (_, value) => <RowActions><RowAction onClick={() => navigate("settlement-payment-detail", { enterpriseId, kind: "allocation-reversals", recordId: value.id })}>核对回退</RowAction></RowActions> }
      ]} /></ListSection></>}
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
  const { params, can } = useSettlementNavigation(), { enterpriseId, recordId } = params, action = params.action as Action, definition = definitions[action];
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId), needs = recordId !== "new";
  const query = useQuery({ queryKey: [...queryKey, "settlement-payment-form", enterpriseId, action, recordId], enabled: needs && Boolean(definition), meta: { liveRefresh: false },
    queryFn: ({ signal }) => readRecord(request, enterpriseId, definition.kind, recordId, signal) });
  const unavailable = !definition || needs && (!query.data || query.isFetching || Boolean(query.error));
  const editor = useCoreForm({ form, permissions: permit(definition?.permission ?? "settlements:read"), disabled: unavailable || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt),
    onSave: async values => {
      if (unavailable) throw new Error("请先读取原付款记录");
      const fields = { ...values }, amount = (raw: string) => { if (!/^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(raw)) throw new Error("金额须为非负十进制元，最多两位小数"); return `${raw.split(".")[0]}.${(raw.split(".")[1] ?? "").padEnd(2, "0")}`; };
      if (action === "prepare") { fields.channelId ||= null; fields.items = (fields.items ?? []).map((item: Values) => ({ enterpriseId: item.enterpriseId, customerId: item.customerId, accountId: item.accountId,
        business: { kind: item.businessKind, id: item.businessId }, debts: [{ chargeId: item.chargeId || null, statementId: item.statementId || null, amount: amount(item.amount) }] })); }
      if (action === "allocate") { fields.channelId ||= null; fields.paymentOrderId ||= null; fields.paymentItemId ||= null; fields.items = (fields.items ?? []).map((item: Values) => ({ counterpartyId: item.counterpartyId, accountId: item.accountId,
        condition: item.condition, notBefore: item.notBefore ?? null, debts: [{ chargeId: item.chargeId, amount: amount(item.amount) }] })); }
      if (action === "confirm") fields.externalConfirmation = fields.payerName ? { payerName: fields.payerName, at: fields.confirmedAt, evidence: fields.payerEvidence } : null;
      delete fields.payerName; delete fields.confirmedAt; delete fields.payerEvidence;
      if (action === "receipt") fields.itemId = recordId;
      if (action === "allocation") { fields.paymentMovementId ||= null; fields.externalReference ||= null; fields.beneficiaryAccountNumber ||= null; fields.occurredAt ??= null; }
      if (action === "reversal") { fields.refundId ||= null; fields.externalReference ||= null; fields.occurredAt ??= null; }
      if (action === "reverse") { fields.planId = recordId; fields.expectedPlanRevision = query.data ? recordValue(query.data).revision : undefined; fields.amount = amount(fields.amount); }
      const body = definition.schema.parse({ ...fields, operationId: crypto.randomUUID(), ...(needs && action !== "reverse" ? { expectedRevision: query.data ? recordValue(query.data).revision : undefined } : {}) });
      const { operationId: _operationId, ...command } = body; return operation.execute(settlementPath(enterpriseId, definition.path.replace(":id", recordId)), command);
    } });
  const locked = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(definition?.permission ?? "settlements:read");
  const text = (name: string | (string | number)[], label: string, required = true) => <Form.Item name={name} label={label} rules={[{ required }]}><Input disabled={locked} /></Form.Item>;
  const date = (name: string | (string | number)[], label: string, required = true) => <Form.Item name={name} label={label} rules={[{ required }]} getValueProps={value => ({ value: value ? dayjs(value) : null })}
    getValueFromEvent={(value: Dayjs | null) => value?.toISOString() ?? null}><DatePicker showTime disabled={locked} /></Form.Item>;
  const selection = (name: string | (string | number)[], label: string, values: Record<string, string>) => <Form.Item name={name} label={label} rules={[{ required: true }]}><Select options={options(values)} disabled={locked} /></Form.Item>;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: needs && definition ? "返回原记录" : "返回付款分配",
    to: needs && definition ? destination("settlement-payment-detail", { enterpriseId, kind: definition.kind, recordId }) : destination("settlement-payments", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原提交", intent: "review", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt) actions.push({ id: "save", kind: "save", label: definition?.title ?? "办理", form, onSave: editor.submit, disabled: locked, permissions: permit(definition?.permission ?? "settlements:read") });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={definition?.title} actions={actions}>
      {needs && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {operation.receipt && <Alert type="success" title="已保存原业务结果" description={`操作号 ${operation.receipt.operationId}`} />}
      {operation.unknown && <Alert type="warning" title="结果待核" description={`保留原操作号 ${operation.operationId}，请查询原提交。`} />}
      {Boolean(editor.error || operation.failure) && <Alert type="error" title="本次办理未确认成功" description={enterpriseOperationFailure(editor.error || operation.failure)} />}
      <FormSection title="办理内容">
        {action === "prepare" && <>{text("actualPayer", "实际付款人")}{text("channelId", "已核商户渠道编号，人工付款留空", false)}{date("expiresAt", "付款方案有效期")}</>}
        {action === "confirm" && <>{text("confirmationReference", "原付款人确认引用")}{text("payerName", "人工确认付款人，在线确认留空", false)}{date("confirmedAt", "付款人真实确认时间", false)}{text("payerEvidence", "原付款人确认凭据", false)}</>}
        {action === "payment" && selection("decision", "办理动作", { start: "固定渠道外发操作", unknown: "原结果未知", cancel_prepared: "关闭未确认准备稿" })}
        {action === "observe" && text("resultReference", "原已核渠道事件引用")}
        {action === "receipt" && text("movementId", "本企业原已核实收款编号")}
        {action === "manual" && <>{selection("outcome", "实际核对结果", { unknown: "仍待核实，保留占额", closed: "已核实关闭，不会继续付款" })}
          {text("reference", "原付款人及银行核对凭据引用")}{date("occurredAt", "真实核对发生时间")}</>}
        {action === "allocate" && <>{text("sourceMovementId", "原客户收款编号")}{text("paymentOrderId", "原付款总单编号", false)}{text("paymentItemId", "本方原子交易编号", false)}
          {text("authorization", "企业受益分配授权依据")}{text("refundFunding", "退款出资与回退安排")}{text("channelId", "已核分配渠道，人工付款留空", false)}</>}
        {action === "allocation" && <>{text("itemId", "原受益分配项编号")}{selection("decision", "办理动作", { ready: "条件已核实", start: "登记原外发", unknown: "原结果未知", succeeded: "核实真实付款", failed: "核实确定失败" })}
          {text("paymentMovementId", "原真实供应商付款编号", false)}{text("beneficiaryAccountNumber", "真实付款回执上的受益账户", false)}{text("externalReference", "原分配结果引用", false)}{date("occurredAt", "实际结果发生时间", false)}</>}
        {action === "reverse" && <>{text("allocationItemId", "原成功分配项编号")}{text("amount", "本次回退金额（元）")}</>}
        {action === "reversal" && <>{selection("decision", "办理动作", { start: "登记回退外发", unknown: "回退结果未知", succeeded: "核实真实回退", failed: "核实确定失败" })}
          {text("refundId", "原供应商付款退款编号", false)}{text("externalReference", "原回退结果引用", false)}{date("occurredAt", "实际结果发生时间", false)}</>}
        <Form.Item name="evidence" label="真实依据与处理说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
      </FormSection>
      {(action === "prepare" || action === "allocate") && <Form.List name="items">{(fields, controls) => <FormSection title={action === "prepare" ? "逐销售方债务" : "逐受益人债务"}>
        {fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}项`}>
          {action === "prepare" ? <>{text([item.name, "enterpriseId"], "实际销售企业编号")}{text([item.name, "customerId"], "该企业原客户编号")}
            {selection([item.name, "businessKind"], "合同类型", { transport: "运输合同", service: "独立服务" })}{text([item.name, "businessId"], "原合同编号")}{text([item.name, "statementId"], "原无争议账单编号", false)}</>
            : <>{text([item.name, "counterpartyId"], "原供应商编号")}{text([item.name, "condition"], "分配条件")}{date([item.name, "notBefore"], "约定最早分配时间", false)}</>}
          {text([item.name, "accountId"], action === "prepare" ? "销售企业已核收款账户编号" : "供应商已核受益账户编号")}
          {text([item.name, "chargeId"], action === "prepare" ? "原费用编号，合同预收留空" : "原供应商应付费用编号", action !== "prepare")}{text([item.name, "amount"], "本次金额（元）")}
          <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此项</Button></FormSection>)}
        <Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>增加一项</Button>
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

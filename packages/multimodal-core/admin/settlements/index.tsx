/** 实际财务模块公共工作台；金额和状态均读取原Core，源版本、业务与资金结果分别呈现。 */
import { useFinanceObserver } from "../directory-shared";
import { useState, type ComponentType } from "react";
import dayjs from "dayjs";
import { Alert } from "@rental-os/platform-admin/core";
import { SettlementId } from "../../src/settlements/contracts";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, EnterprisePickerList, useMultimodalListState } from "../transport-resources/shared";
import { EnterpriseBusinessEntry } from "../enterprise-workspace";
import { CorePage, CorePageActions, DataTableText, Select, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableMoney, DatePicker, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { ChargePage, CostAllocationPage, MovementPage, ReconciliationDraftPage, RefundPage, StatementPage, type Charge, type CostAllocation, type MoneyMovement,
  type ReconciliationDraft, type Refund, type Statement, type StatementPaymentStatus, type StatementPaymentSummary } from "../../src/settlements/contracts";
import { statementPaymentStates } from "../../src/settlements/statement-disputes/client";
import { actionDestination } from "./form-definition";
import { SettlementCloseoutChargeFormPage, SettlementCloseoutFormPage, SettlementFormPage } from "./form";
import { SettlementDetailPage, SettlementCloseoutPage } from "./detail";
import { settlementPaymentPages } from "./payments";
import { MovementImportPanel } from "./movement-import";
import { ChargeImportPanel } from "./charge-import";
import { prepaidCarryoverListAction, prepaidSurplusAction } from "./prepaid-balances";
import { additionalChargeListAction } from "./additional-charge-bases";
import { destination, directionLabels, options, permit, settlementPath, SettlementStatus, settlementTabs, useSettlementNavigation, type SettlementTab } from "./shared";
type StatementRow = Statement & { paymentSummary: StatementPaymentSummary | null };
type Row = Charge | MoneyMovement | Refund | StatementRow | CostAllocation | ReconciliationDraft;
const statementStates: Record<Statement["state"], string> = { draft: "草稿", pending: "待双方确认", disputed: "有异议", confirmed: "已确认", superseded: "已被替代" };
const statementMoney = (value: string | null | undefined) => value == null ? "待核" : <DataTableMoney formatted={`CNY ${value}`} />;
const paymentStatusTone = (status: StatementPaymentStatus) => status === "settled" ? "success" : status === "unpaid" ? "warning" : status === "needs_review" ? "error" : "info";
function measurementSummary(row: Charge) {
  const m = row.billing.measurements;
  return [m.weightTonnes && m.weightTonnes + " 吨", m.actualWeightKg && m.actualWeightKg + " kg",
    m.volumeCubicMetres && m.volumeCubicMetres + " m³", m.distanceKm && m.distanceKm + " km",
    m.quantity && "数量 " + m.quantity].filter(Boolean).join(" · ") || (row.amountAuthority === "verified_external" ? "外部核准金额" : "—");
}

function SettlementsHome() {
  const { navigate } = useSettlementNavigation();
  return <EnterpriseBusinessEntry pageId="settlements-enterprise" render={id => <SettlementsWorkspace direct={id} />}>
    <CorePage><EnterprisePickerList
    actions={row => <RowActions><RowAction onClick={() => navigate("settlements-enterprise", { enterpriseId: row.id })}>查看财务结算</RowAction></RowActions>}
    cardActions={(row, afterClose) => <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("settlements-enterprise", { enterpriseId: row.id }))}>查看财务结算</NativeButton>}
    /></CorePage>
  </EnterpriseBusinessEntry>;
}
function SettlementsWorkspace({ direct, focus }: { direct?: string; focus?: "charges" | "movements" | "costs" } = {}) {
  const { request, queryKey } = useCoreRequest(), { params, navigate } = useSettlementNavigation(), enterpriseId = direct ?? params.enterpriseId;
  const [saved, remember] = useMultimodalListState<SettlementTab>([...queryKey, enterpriseId], "finance-tab", "charges");
  const [opened, select] = useState<SettlementTab | undefined>(focus);
  const tab = opened ?? saved;
  const setTab = (next: SettlementTab) => { select(undefined); remember(next); };
  const [filters, setFilters] = useMultimodalListState([...queryKey, enterpriseId, tab], "filters", {
    offset: 0, limit: 20, search: "", direction: undefined as string | undefined, businessId: ""
  });
  const { offset, limit, search, direction, businessId } = filters;
  const [counterpartySearch, setCounterpartySearch] = useState(""),
    [statementState, setStatementState] = useState<Statement["state"]>(), [paymentStatus, setPaymentStatus] = useState<StatementPaymentStatus>();
  const statementFilters = tab === "statements" ? { payment: "current", counterpartySearch, statementState, paymentStatus } : {};
  const [period, setPeriod] = useMultimodalListState<{ from?: string; until?: string }>([...queryKey, enterpriseId, tab], "registration-period", {});
  const [partyId, setPartyId] = useMultimodalListState([...queryKey, enterpriseId, tab], "settlement-party", "");
  const [invalidParty, setInvalidParty] = useState<string>();
  const [invalid, setInvalid] = useState<string>();
  const key = [...queryKey, "settlements-workspace", enterpriseId, tab, offset, limit, search, direction, businessId, partyId, period, statementFilters];
  const query = useQuery<{ rows: Row[]; total: number }>({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = await request(settlementPath(enterpriseId, tab), { params: { offset, limit, search, ...period, ...(tab !== "costs" && partyId ? { counterpartyId: partyId } : {}), ...(tab !== "costs" && direction ? { direction } : {}),
      ...(businessId ? { businessId } : {}), ...statementFilters }, signal });
    if (tab === "statements") {
      const { rows, total, payments } = StatementPage.parse(result);
      if (!payments || payments.length !== rows.length || rows.some((row, i) => row.enterpriseId !== enterpriseId || row.id !== payments[i].statementId))
        throw new Error("原账单与付款余额未完整对应，请重新读取");
      return { rows: rows.map((row, i) => ({ ...row, paymentSummary: payments[i].payment })), total };
    }
    return tab === "charges" ? ChargePage.parse(result) : tab === "movements" ? MovementPage.parse(result) : tab === "refunds" ? RefundPage.parse(result)
      : tab === "reconciliations" ? ReconciliationDraftPage.parse(result) : CostAllocationPage.parse(result);
  } });
  const action = tab === "charges" ? "prepare-charge" : tab === "movements" ? "save-movement" : tab === "refunds" ? "save-refund" : tab === "statements" ? "save-statement" : tab === "reconciliations" ? "save-reconciliation" : "allocate-cost";
  const permission = ["charges", "refunds", "reconciliations"].includes(tab) ? "settlements:prepare" : tab === "movements" ? "settlements:money" : tab === "statements" ? "settlements:reconcile" : "settlements:cost";
  const observer = useFinanceObserver();
  const actions: CoreAdminPageAction<unknown>[] = [...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: focus ? "返回业务首页" : "选择企业", slot: "navigation" as const, to: destination(focus ? "my-business" : "settlements") }]),
    { id: "payments", kind: "navigate", label: "付款与受益分配", slot: "tools", to: destination("settlement-payments", { enterpriseId }) },
    { id: "new", kind: "navigate", label: tab === "charges" ? "准备实际费用" : tab === "movements" ? "登记收付凭证" : tab === "refunds" ? "准备退款申请" : tab === "statements" ? "编制对账单" : tab === "reconciliations" ? "保存对账建议" : "分摊自营成本", emphasis: "primary", permissions: permit(permission), to: actionDestination(enterpriseId, action) },
    { id: "closeout", kind: "navigate", label: "结单报告", slot: "tools", to: destination("settlement-closeout", { enterpriseId }) }];
  if (tab === "charges") actions.push({ ...additionalChargeListAction(enterpriseId), slot: "tools", disabled: query.isFetching });
  if (!query.error && query.data) for (const row of query.data.rows) {
    if (row.enterpriseId !== enterpriseId) continue;
    const originals = tab === "charges" && "chargeName" in row && row.direction === "receivable"
      ? [prepaidCarryoverListAction(row.enterpriseId, row.counterpartyId, row.business)]
      : tab === "movements" && "actualPayer" in row && row.kind === "receipt" && row.business
        ? [prepaidSurplusAction(row.enterpriseId, row.counterpartyId, row.business, row.id), prepaidCarryoverListAction(row.enterpriseId, row.counterpartyId, row.business)] : [];
    actions.push(...originals.map(targetAction => ({ ...targetAction, id: `${targetAction.id}:${row.id}`,
      slot: `content:prepaid-${row.id}` as const, disabled: query.isFetching })));
  }
  return <CorePage actions={observer ? actions.filter(item => ["back","payments","closeout"].includes(item.id)) : actions} view={<Tabs className="uxd-section-tabs" activeKey={tab} items={options(settlementTabs).map(value => ({ key: value.value, label: value.label }))}
    onChange={value => { setInvalid(undefined); setInvalidParty(undefined); setTab(value as SettlementTab); }} />}>
    {invalidParty && <Alert type="warning" title="请输入完整往来方编号，当前仍显示上次查询结果" />}
    {invalid && <Alert type="warning" title="请填写完整的合同或独立服务编号，列表仍保留上次查询结果" />}
    <MultimodalList<Row> key={tab} query={query} queryKey={key} rowKey="id" caption={settlementTabs[tab]} pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }}
      controls={<><AppliedListSearch key={tab} label="按账务记录编号搜索" placeholder="账务记录编号" value={search} onApply={value => setFilters({ ...filters, search: value, offset: 0 })} />
        {tab !== "costs" && <AppliedListSearch key={tab + "-party"} label="往来方编号" placeholder="往来方编号" value={invalidParty ?? partyId}
          onApply={value => {
            if (value && !SettlementId.safeParse(value).success) { setInvalidParty(value); return; }
            setInvalidParty(undefined); setPartyId(value); setFilters({ ...filters, offset: 0 });
          }} />}
        <AppliedListSearch key={tab + "-business"} label="筛选原业务单号" placeholder="合同或独立服务编号" value={invalid ?? businessId}
          onApply={input => {
            const id = input.replace(/^MM-/i, "");
            if (input && !SettlementId.safeParse(id).success) { setInvalid(input); return; }
            setInvalid(undefined); setFilters({ ...filters, businessId: id, offset: 0 });
          }} />
        <DatePicker.RangePicker placeholder={["登记起日", "登记止日"]} value={period.from && period.until
          ? [dayjs(period.from), dayjs(period.until).subtract(1, "day")] : null}
          onChange={dates => { setFilters({ ...filters, offset: 0 }); setPeriod(dates?.[0] && dates[1]
            ? { from: dates[0].startOf("day").toISOString(), until: dates[1].startOf("day").add(1, "day").toISOString() } : {}); }} />
        {tab !== "costs" && <Select value={direction} allowClear aria-label="应收应付方向" placeholder="全部方向" options={options(directionLabels)} onChange={value => setFilters({ ...filters, direction: value, offset: 0 })} />}
        {tab === "statements" && <>
          <AppliedListSearch label="原账单往来方" placeholder="客户或供应商签约名称" value={counterpartySearch} onApply={value => { setCounterpartySearch(value); setFilters({ ...filters, offset: 0 }); }} />
          <Select value={statementState} allowClear aria-label="账单确认状态" placeholder="全部确认状态" options={options(statementStates)} onChange={value => { setStatementState(value); setFilters({ ...filters, offset: 0 }); }} />
          <Select value={paymentStatus} allowClear aria-label="付款状态" placeholder="全部付款状态" options={options(statementPaymentStates)} onChange={value => { setPaymentStatus(value); setFilters({ ...filters, offset: 0 }); }} />
        </>}
      </>}
      columns={[{ title: "账务记录", key: "name", ...columnRole.primary(210), render: (_, row) => <DataTableText primary={"chargeName" in row ? `${row.chargeName}`
        : "actualPayer" in row ? `${row.kind === "receipt" ? "收款凭证" : "付款凭证"}` : "reason" in row ? row.reason : "candidates" in row ? "原款项对账建议" : "direction" in row ? `${directionLabels[row.direction]}对账单` : "自营成本分摊历史"}
        secondary={"taxStatus" in row && row.replacesId ? <><ShortCode value={row.id} /> · 替代 <ShortCode value={row.replacesId} /></> : <ShortCode value={row.id} />} /> },
        ...(tab === "statements" ? [{ title: "销购双方", key: "parties", ...columnRole.text(184), render: (_: unknown, row: Row) => "paymentSummary" in row
          ? <DataTableText primary={`销方 ${row.seller.legalName}`} secondary={`购方 ${row.buyer.legalName}`} /> : null }] : []),
        { title: tab === "movements" ? "付款方 / 收款方" : tab === "refunds" || tab === "reconciliations" ? "关联款项" : tab === "costs" ? "分摊笔数" : "往来方", key: "counterparty",
          ...(tab === "costs" ? columnRole.compact(88) : tab === "refunds" || tab === "reconciliations" ? columnRole.code(148) : columnRole.text(164)),
          render: (_, row) => "actualPayer" in row ? <DataTableText primary={"付 " + row.actualPayer} secondary={"收 " + row.actualPayee} />
            : "buyer" in row ? (row.direction === "receivable" ? row.buyer.legalName : row.seller.legalName)
            : "movementId" in row ? <ShortCode value={row.movementId} /> : <TabularText>{row.allocations.length} 笔</TabularText> },
        ...(["charges", "movements"].includes(tab) ? [
          { title: "原业务 / 运单", key: "business", ...columnRole.primary(178), render: (_: unknown, row: Row) =>
            "business" in row && row.business ? <DataTableText primary={<ShortCode value={row.business.kind === "transport" ? "MM-" + row.business.id : row.business.id} />}
              secondary={"waybillId" in row && row.waybillId ? <ShortCode value={row.waybillId} /> : row.business.kind === "transport" ? "运输合同" : "独立服务"} /> : "—" }
        ] : []),
        ...(tab === "charges" ? [
          { title: "科目 / 计量", key: "basis", ...columnRole.text(150), render: (_: unknown, row: Row) =>
            "chargeName" in row ? <DataTableText primary={row.accountCode} secondary={measurementSummary(row)} /> : null },
          { title: "方向", key: "direction", ...columnRole.compact(80), render: (_: unknown, row: Row) => "direction" in row ? <StatusPill tone={row.direction === "receivable" ? "info" : "warning"}>{directionLabels[row.direction]}</StatusPill> : "—" },
          { title: "到期日", key: "due", ...columnRole.dateTime(144), render: (_: unknown, row: Row) => "dueAt" in row ? <TabularText>{shortAt(row.dueAt, "无固定截止")}</TabularText> : "—" }] : []),
        ...(tab === "movements" ? [
          { title: "收付银行", key: "bank", ...columnRole.text(156), render: (_: unknown, row: Row) => "actualPayer" in row ? row.accountSnapshot.bankName : null },
          { title: "收付时间", key: "occurred", ...columnRole.dateTime(), render: (_: unknown, row: Row) => "actualPayer" in row ? shortAt(row.occurredAt) : null },
          { title: "核实时间", key: "verified", ...columnRole.dateTime(), render: (_: unknown, row: Row) => "verifiedAt" in row ? shortAt(row.verifiedAt, "—") : null }
        ] : []),
        ...(tab === "refunds" ? [
          { title: "变更依据", key: "change", ...columnRole.code(), render: (_: unknown, row: Row) => "changeSourceId" in row ? <ShortCode value={row.changeSourceId} /> : null },
          { title: "预留时间", key: "reserved", ...columnRole.dateTime(), render: (_: unknown, row: Row) => "reservedAt" in row ? shortAt(row.reservedAt, "—") : null },
          { title: "结果时间", key: "result", ...columnRole.dateTime(), render: (_: unknown, row: Row) => "resultAt" in row ? shortAt(row.resultAt, "—") : null }
        ] : []),
        ...(tab === "costs" ? [
          { title: "成本类别", key: "category", ...columnRole.compact(), render: (_: unknown, row: Row) => "category" in row ? ({ labour: "人工", fuel: "燃料", toll: "通行费", handling: "装卸", other: "其他" })[row.category] : null },
          { title: "分摊依据", key: "basis", ...columnRole.compact(), render: (_: unknown, row: Row) => "taxStatus" in row ? ({ weight: "重量", volume: "体积", distance: "里程", ratio: "比例" })[row.basis] : null },
          { title: "税额依据", key: "tax", ...columnRole.compact(), render: (_: unknown, row: Row) => "taxStatus" in row ? (row.taxStatus === "verified" ? "已核实" : "估算") : null }
        ] : []),
        ...(tab === "statements" ? [
          { title: "费用笔数", key: "lines", ...columnRole.compact(), render: (_: unknown, row: Row) => "lines" in row ? row.lines.length : null },
          { title: "本方 / 对方", key: "confirmations", ...columnRole.text(152), render: (_: unknown, row: Row) => "ownerConfirmation" in row
            ? <DataTableText primary={row.ownerConfirmation ? "本方已确认" : "本方未确认"} secondary={row.counterpartyConfirmation ? "对方已确认" : "对方未确认"} /> : null }
        ] : []),
        ...(tab === "reconciliations" ? [
          { title: "原款状态", key: "movement", ...columnRole.status(), render: (_: unknown, row: Row) => "movementState" in row ? <SettlementStatus state={row.movementState} /> : null },
          { title: "候选费用", key: "candidates", ...columnRole.compact(), render: (_: unknown, row: Row) => "candidates" in row ? row.candidates.length : null },
          { title: "未匹配金额", key: "unmatched", ...columnRole.money(), render: (_: unknown, row: Row) => "unmatchedAmount" in row ? <DataTableMoney formatted={"CNY " + row.unmatchedAmount} /> : null }
        ] : []),
        ...(tab === "charges" ? [
          { title: "税额", key: "tax", ...columnRole.money(), render: (_: unknown, row: Row) => "amounts" in row ? <DataTableMoney formatted={"CNY " + row.amounts.tax} /> : null }
        ] : []),
        { title: ({ charges: "价税合计", movements: "收付金额", refunds: "申请金额", statements: "账单原额", costs: "成本金额", reconciliations: "建议时可用额" })[tab], key: "amount", ...columnRole.money(124), render: (_, row) => <DataTableMoney formatted={`CNY ${"amounts" in row ? row.amounts.gross : "availableAmount" in row ? row.availableAmount : row.amount}`} /> },
        { title: tab === "statements" ? "确认状态" : "状态", dataIndex: "state", ...columnRole.status(116), render: (value, row) =>
          <SettlementStatus state={"noReceivable" in row && row.noReceivable ? "no_receivable" : value} /> },
        ...(tab === "statements" ? [
          { title: "付款状态", key: "payment-state", ...columnRole.status(116), render: (_: unknown, row: Row) => "paymentSummary" in row
            ? row.state === "superseded" ? <StatusPill tone="neutral">查看原版本</StatusPill> : row.state === "draft" ? <StatusPill tone="neutral">尚未提交</StatusPill>
              : row.paymentSummary ? <StatusPill tone={paymentStatusTone(row.paymentSummary.status)}>{statementPaymentStates[row.paymentSummary.status]}</StatusPill> : <StatusPill tone="warning">余额待核</StatusPill> : null },
          { title: "已归属净核销", key: "assigned", ...columnRole.money(124), render: (_: unknown, row: Row) => "paymentSummary" in row
            ? row.state === "draft" || row.state === "superseded" ? "—" : statementMoney(row.paymentSummary?.assignedGross) : null },
          { title: "未清金额", key: "remaining", ...columnRole.money(124), render: (_: unknown, row: Row) => "paymentSummary" in row
            ? row.state === "draft" || row.state === "superseded" ? "—" : statementMoney(row.paymentSummary?.remainingGross) : null },
          { title: "在途款项", key: "held", ...columnRole.text(168), render: (_: unknown, row: Row) => "paymentSummary" in row && row.paymentSummary
            ? <DataTableText primary={`待付占用 ${row.paymentSummary.heldGross} 元`} secondary={`已归属在途退款 ${row.paymentSummary.reservedRefundGross} 元`} /> : "—" }
        ] : []),
        { title: "登记时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: tab === "costs" ? "分摊明细" : "操作", ...(tab === "costs" ? columnRole.text(220) : columnRole.actions(tab === "charges" || tab === "movements" ? 132 : 96)), render: (_, row) => tab === "costs" ? <RecordFacts items={(row as CostAllocation).allocations.map(line => ({ key: line.business.id,
          label: line.business.id, value: <DataTableMoney formatted={`CNY ${line.amount}`} /> }))} />
          : <RowActions><RowAction onClick={() => navigate("settlement-detail", { enterpriseId, kind: tab, recordId: row.id })}>{observer ? "查看详情" : "查看办理"}</RowAction><CorePageActions slot={`content:prepaid-${row.id}`} /></RowActions> }
      ]} />
    {!observer && tab === "movements" && <MovementImportPanel key={JSON.stringify([...queryKey, enterpriseId])} enterpriseId={enterpriseId} />}
    {!observer && tab === "charges" && <ChargeImportPanel key={JSON.stringify([...queryKey, enterpriseId])} enterpriseId={enterpriseId} />}
  </CorePage>;
}
export function settlementPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    ...settlementPaymentPages(),
    { id: "settlements", path: "/settlements", title: "业务财务", menu: { order: 5 }, permissions: permit("settlements:read"), component: SettlementsHome },
    { id: "workplace-charges", path: "/enterprises/:enterpriseId/workplace/charges", title: "实际费用", parent: "settlements", permissions: permit("settlements:read"), component: () => <SettlementsWorkspace focus="charges" /> },
    { id: "workplace-costs", path: "/enterprises/:enterpriseId/workplace/costs", title: "自营成本", parent: "settlements", permissions: permit("settlements:read"), component: () => <SettlementsWorkspace focus="costs" /> },
    { id: "workplace-movements", path: "/enterprises/:enterpriseId/workplace/movements", title: "收付款", parent: "settlements", permissions: permit("settlements:read"), component: () => <SettlementsWorkspace focus="movements" /> },
    { id: "settlements-enterprise", path: "/enterprises/:enterpriseId/settlements", title: "实际账务", parent: "settlements", permissions: permit("settlements:read"), component: SettlementsWorkspace },
    { id: "statement-charge-source", path: "/enterprises/:enterpriseId/settlements/statements/:sourceStatementId/charges/:recordId", title: "账单费用来源", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementDetailPage },
    { id: "settlement-detail", path: "/enterprises/:enterpriseId/settlements/:kind/:recordId", title: "账务详情", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementDetailPage },
    { id: "settlement-form", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId", title: "财务办理", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-claim-receipt", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId/claim/:claimChargeId", title: "理赔收付款", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-suggested-allocation", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId/suggestion/:reconciliationId", title: "按原建议核销", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-approved-refund", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId/payment/:movementId/approval/:refundApprovalId", title: "按原核准退款", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-statement-movement", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId/statement/:statementId", title: "账单收付款", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-form-source", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId/source/:sourceId", title: "沿原账办理", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-closeout", path: "/enterprises/:enterpriseId/financial-closeout", title: "结单报告", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementCloseoutPage },
    { id: "settlement-closeout-charge", path: "/enterprises/:enterpriseId/financial-closeout/:businessKind/:businessId/fee/:recordId", title: "结单关联费用", parent: "settlement-closeout-business", permissions: permit("settlements:read"), component: SettlementDetailPage },
    { id: "settlement-closeout-movement", path: "/enterprises/:enterpriseId/financial-closeout/:businessKind/:businessId/movement/:movementId", title: "结单关联款项", parent: "settlement-closeout-business", permissions: permit("settlements:read"), component: SettlementDetailPage },
    { id: "settlement-closeout-business", path: "/enterprises/:enterpriseId/financial-closeout/:businessKind/:businessId", title: "原业务结单报告", parent: "settlement-closeout", permissions: permit("settlements:read"), component: SettlementCloseoutPage },
    { id: "settlement-project-closeout", path: "/enterprises/:enterpriseId/financial-closeout/projects/:projectId/contracts/:businessId", title: "项目合同结单", parent: "transport-project-plans", permissions: permit("settlements:read"), component: SettlementCloseoutPage },
    { id: "settlement-closeout-charge-prepare", path: "/enterprises/:enterpriseId/financial-closeout/:businessKind/:businessId/charges/:sourceKind/:sourceId/:sourceLineId/:closeoutFingerprint", title: "准备合同费用", parent: "settlement-closeout-business", permissions: permit("settlements:prepare"), component: SettlementCloseoutChargeFormPage },
    { id: "settlement-closeout-save", path: "/enterprises/:enterpriseId/financial-closeout/handle/:businessKind/:businessId", title: "办理原业务结单", parent: "settlement-closeout", permissions: permit("settlements:close"), component: SettlementCloseoutFormPage }
  ];
}

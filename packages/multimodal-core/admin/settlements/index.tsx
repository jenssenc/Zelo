/** 实际财务模块公共工作台；金额和状态均读取原Core，源版本、业务与资金结果分别呈现。 */
import { useFinanceObserver } from "../directory-shared";
import { useState, type ComponentType } from "react";
import { Alert } from "@rental-os/platform-admin/core";
import { SettlementId } from "../../src/settlements/contracts";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, EnterprisePickerList, useMultimodalListState } from "../transport-resources/shared";
import { Button, CoreList, CorePage, CorePageActions, DataTableText, Select, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import dayjs from "dayjs";
import { DataTableMoney, DatePicker, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import { ChargePage, CostAllocationPage, MovementPage, ReconciliationDraftPage, RefundPage, StatementPage, type Charge, type CostAllocation, type MoneyMovement, type ReconciliationDraft, type Refund, type Statement } from "../../src/settlements/contracts";
import { actionDestination } from "./form-definition";
import { SettlementFormPage } from "./form";
import { SettlementDetailPage, SettlementCloseoutPage } from "./detail";
import { settlementPaymentPages } from "./payments";
import { costReversalAction } from "./cost-reversals";
import { prepaidCarryoverListAction, prepaidSurplusAction } from "./prepaid-balances";
import { MovementImportPanel } from "./movement-import";
import { ChargeImportPanel } from "./charge-import";
import { at, destination, directionLabels, options, permit, settlementPath, SettlementStatus, settlementTabs, useSettlementNavigation, type SettlementTab } from "./shared";
type Row = Charge | MoneyMovement | Refund | Statement | CostAllocation | ReconciliationDraft;
import { EnterpriseBusinessEntry } from "../enterprise-workspace";
function SettlementsHome() {
  const { navigate } = useSettlementNavigation();
  return <EnterpriseBusinessEntry pageId="settlements-enterprise" render={id => <SettlementsWorkspace direct={id} />}><CorePage><EnterprisePickerList actions={row => <Button type="text" size="small" onClick={() => navigate("settlements-enterprise", { enterpriseId: row.id })}>查看财务结算</Button>} /></CorePage></EnterpriseBusinessEntry>;
}
function SettlementsWorkspace({ direct, focus }: { direct?: string; focus?: "charges" | "movements" } = {}) {
  const { request, queryKey } = useCoreRequest(), { params, navigate } = useSettlementNavigation(), enterpriseId = direct ?? params.enterpriseId;
  const [saved, remember] = useMultimodalListState<SettlementTab>([...queryKey, enterpriseId], "finance-tab", "charges");
  const [opened, select] = useState<SettlementTab | undefined>(focus);
  const tab = opened ?? saved;
  const setTab = (next: SettlementTab) => { select(undefined); remember(next); };
  const [filters, setFilters] = useMultimodalListState([...queryKey, enterpriseId, tab], "filters", {
    offset: 0, limit: 20, search: "", direction: undefined as string | undefined, businessId: ""
  });
  const { offset, limit, search, direction, businessId } = filters;
  const [period, setPeriod] = useMultimodalListState<{ from?: string; until?: string }>([...queryKey, enterpriseId, tab], "registration-period", {});
  const [invalid, setInvalid] = useState<string>();
  const key = [...queryKey, "settlements-workspace", enterpriseId, tab, offset, limit, search, direction, businessId, period];
  const query = useQuery<{ rows: Row[]; total: number }>({ queryKey: key, queryFn: async ({ signal }) => {
    const result = await request(settlementPath(enterpriseId, tab), { params: { offset, limit, search, ...period, ...(tab !== "costs" && direction ? { direction } : {}), ...(businessId ? { businessId } : {}) }, signal });
    return tab === "charges" ? ChargePage.parse(result) : tab === "movements" ? MovementPage.parse(result) : tab === "refunds" ? RefundPage.parse(result) : tab === "statements" ? StatementPage.parse(result)
      : tab === "reconciliations" ? ReconciliationDraftPage.parse(result) : CostAllocationPage.parse(result);
  } });
  const action = tab === "charges" ? "prepare-charge" : tab === "movements" ? "save-movement" : tab === "refunds" ? "save-refund" : tab === "statements" ? "save-statement" : tab === "reconciliations" ? "save-reconciliation" : "allocate-cost";
  const permission = ["charges", "refunds", "reconciliations"].includes(tab) ? "settlements:prepare" : tab === "movements" ? "settlements:money" : tab === "statements" ? "settlements:reconcile" : "settlements:cost";
  const observer = useFinanceObserver();
  const actions: CoreAdminPageAction<unknown>[] = [...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: focus ? "返回业务首页" : "选择企业", slot: "navigation" as const, to: destination(focus ? "my-business" : "settlements") }]),
    { id: "payments", kind: "navigate", label: "付款与受益分配", slot: "tools", to: destination("settlement-payments", { enterpriseId }) },
    { id: "new", kind: "navigate", label: tab === "charges" ? "准备实际费用" : tab === "movements" ? "登记收付凭证" : tab === "refunds" ? "准备退款申请" : tab === "statements" ? "编制对账单" : tab === "reconciliations" ? "保存对账建议" : "分摊自营成本", emphasis: "primary", permissions: permit(permission), to: actionDestination(enterpriseId, action) },
    { id: "closeout", kind: "navigate", label: "结单报告", slot: "tools", to: destination("settlement-closeout", { enterpriseId }) }];
  if (tab === "costs" && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" && !query.error) {
    for (const row of query.data.rows) {
      const original = costReversalAction(enterpriseId, row as CostAllocation);
      if (original) actions.push({ ...original, id: `cost-reversal:${row.id}`, slot: `content:cost-reversal-${row.id}` });
    }
  }
  if (!query.error && query.data) for (const row of query.data.rows) {
    if (row.enterpriseId !== enterpriseId) continue;
    const originals = tab === "charges" && "chargeName" in row && row.direction === "receivable"
      ? [prepaidCarryoverListAction(row.enterpriseId, row.counterpartyId, row.business)]
      : tab === "movements" && "actualPayer" in row && row.kind === "receipt" && row.business
        ? [prepaidSurplusAction(row.enterpriseId, row.counterpartyId, row.business, row.id), prepaidCarryoverListAction(row.enterpriseId, row.counterpartyId, row.business)] : [];
    actions.push(...originals.map(targetAction => ({ ...targetAction, id: `${targetAction.id}:${row.id}`,
      slot: `content:prepaid-${row.id}` as const, disabled: query.isFetching })));
  }
  return <CorePage actions={observer ? actions.filter(item => ["back","payments","closeout"].includes(item.id)) : actions} view={<Tabs activeKey={tab} items={options(settlementTabs).map(value => ({ key: value.value, label: value.label }))}
    onChange={value => { setInvalid(undefined); setTab(value as SettlementTab); }} />}>
    {invalid && <Alert type="warning" title="请填写完整的合同或独立服务编号，列表仍保留上次查询结果" />}
    <CoreList<Row> key={tab} query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }}
      controls={<><AppliedListSearch label="按账务记录编号搜索" placeholder="账务记录编号" value={search} onApply={value => setFilters({ ...filters, search: value, offset: 0 })} />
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
        {tab !== "costs" && <Select value={direction} allowClear aria-label="应收应付方向" placeholder="全部方向" options={options(directionLabels)} onChange={value => setFilters({ ...filters, direction: value, offset: 0 })} />}</>}
      columns={[{ title: "账务记录", key: "name", render: (_, row) => <DataTableText primary={"chargeName" in row ? `${row.chargeName} · ${directionLabels[row.direction]}`
        : "actualPayer" in row ? `${row.kind === "receipt" ? "收款" : "付款"} · ${row.actualPayer} → ${row.actualPayee}` : "reason" in row ? row.reason : "candidates" in row ? "原款项对账建议" : "direction" in row ? `${directionLabels[row.direction]}对账单` : "自营成本分摊历史"} secondary={"taxStatus" in row && row.replacesId ? `${row.id} · 替代 ${row.replacesId}` : row.id} /> },
        { title: "原金额", key: "amount", render: (_, row) => <DataTableMoney formatted={`CNY ${"amounts" in row ? row.amounts.gross : "availableAmount" in row ? row.availableAmount : row.amount}`} /> },
        { title: "状态", dataIndex: "state", render: value => <SettlementStatus state={value} /> },
        { title: "登记时间", dataIndex: "createdAt", render: value => at(value) },
        { title: "操作", key: "actions", render: (_, row) => tab === "costs" ? <><RecordFacts items={(row as CostAllocation).allocations.map(line => ({ key: line.business.id,
          label: line.business.id, value: <DataTableMoney formatted={`CNY ${line.amount}`} /> }))} /><CorePageActions slot={`content:cost-reversal-${row.id}`} /></>
          : <><Button onClick={() => navigate("settlement-detail", { enterpriseId, kind: tab, recordId: row.id })}>{observer ? "查看详情" : "查看办理"}</Button><CorePageActions slot={`content:prepaid-${row.id}`} /></> }
      ]} />
    {!observer && tab === "movements" && <MovementImportPanel key={JSON.stringify([...queryKey, enterpriseId])} enterpriseId={enterpriseId} />}
    {!observer && tab === "charges" && <ChargeImportPanel key={JSON.stringify([...queryKey, enterpriseId])} enterpriseId={enterpriseId} />}
  </CorePage>;
}
export function settlementPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    ...settlementPaymentPages(),
    { id: "settlements", path: "/settlements", title: "业务财务", parent: "directory", menu: { order: 5 }, permissions: permit("settlements:read"), component: SettlementsHome },
    { id: "workplace-charges", path: "/enterprises/:enterpriseId/workplace/charges", title: "实际费用", parent: "settlements", permissions: permit("settlements:read"), component: () => <SettlementsWorkspace focus="charges" /> },
    { id: "workplace-movements", path: "/enterprises/:enterpriseId/workplace/movements", title: "收付款", parent: "settlements", permissions: permit("settlements:read"), component: () => <SettlementsWorkspace focus="movements" /> },
    { id: "settlements-enterprise", path: "/enterprises/:enterpriseId/settlements", title: "实际账务", parent: "settlements", permissions: permit("settlements:read"), component: SettlementsWorkspace },
    { id: "statement-charge-source", path: "/enterprises/:enterpriseId/settlements/statements/:sourceStatementId/charges/:recordId", title: "账单费用来源", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementDetailPage },
    { id: "settlement-detail", path: "/enterprises/:enterpriseId/settlements/:kind/:recordId", title: "账务详情", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementDetailPage },
    { id: "settlement-form", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId", title: "财务办理", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-claim-receipt", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId/claim/:claimChargeId", title: "理赔收付款", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-suggested-allocation", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId/suggestion/:reconciliationId", title: "按原建议核销", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-approved-refund", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId/payment/:movementId/approval/:refundApprovalId", title: "按原核准退款", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-statement-movement", path: "/enterprises/:enterpriseId/settlements/handle/:action/:recordId/statement/:statementId", title: "账单收付款", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementFormPage },
    { id: "settlement-closeout", path: "/enterprises/:enterpriseId/financial-closeout", title: "结单报告", parent: "settlements-enterprise", permissions: permit("settlements:read"), component: SettlementCloseoutPage }
  ];
}

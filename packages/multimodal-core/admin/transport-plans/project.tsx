/** 普通项目工作台共用CorePage/Form及原操作恢复；逐合同确认，首接只能选择共同计划原源头。 */
import { ShortCode } from "../list-ui";
import { DirectContractTaskSchema, WaybillsPage, type Waybill } from "../../src/waybills/contracts";
import { CloseoutViewSchema } from "../../src/settlements/contracts";
import { settlementPath } from "../settlements/shared";
import { waybillStates } from "../waybills/shared";
import { modeLabels, useMultimodalListState } from "../transport-resources/shared";
import { TransportAgentReference, useEnterpriseWorkAccess } from "../directory-shared";
import { useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Alert, Button, DataTableText, CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ListFilterItem, RecordFacts, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { ConfirmProjectPlan, ProjectCargoView, ProjectPlanPreparation, ProjectPlansOverview, ProjectPlansReceiptLookup, ProjectPlansReceiptSchema, ReceiveProjectCargo, SaveProjectPlan } from "../../src/transport-plans/project-contracts";
import { ReserveProjectCargo } from "../../src/transport-plans/project-contracts";
import { EndCargoReservation, PlansPage, type PlanRecord } from "../../src/transport-plans/contracts";
import { ActionPanel, columnRole, MultimodalList, RowAction, RowActions, shortAt, StatusPill, TabularText } from "../list-ui";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { dateField, destination, noteField, permit, planStates, quantityField, textField, usePlansNavigation } from "./shared";

const commissionTone = (state: string): DataTableStatusTone => {
  if (["confirmed", "accepted", "recorded"].includes(state)) return "success";
  if (["pending", "change_requested", "cancel_pending"].includes(state)) return "warning";
  if (["rejected", "cancelled"].includes(state)) return "error";
  return "neutral";
};
type Values = Record<string, unknown>;
function ProjectCommissions({ enterpriseId, projectId, contracts, manage }: { manage: boolean; enterpriseId: string; projectId: string; contracts: { orderId: string; number: string }[] }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = usePlansNavigation(), [selected, select] = useState<string>(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const orderId = contracts.find(value => value.orderId === selected)?.orderId ?? contracts[0]?.orderId, key = [...queryKey, "project-commissions", enterpriseId, projectId, orderId, offset, limit];
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: key, enabled: Boolean(orderId), queryFn: async ({ signal }) => {
    const page = PlansPage.parse(await request(`/enterprises/${enterpriseId}/transport-plans`, { signal, params: { kind: "commission", orderId, offset, limit } }));
    if (page.rows.some(value => value.kind !== "commission" || value.value.enterpriseId !== enterpriseId || value.value.orderId !== orderId || value.value.projectScope?.projectId !== projectId)) throw new Error("原项目委托范围不符"); return page;
  } });
  if (!contracts.length) return null;
  return <ListSection title="本企业合同的分段委托"
    extra={manage && <Button disabled={!orderId || !can("plans:manage")} onClick={() => orderId && navigate("transport-plans-commission-edit", { enterpriseId, orderId, recordId: "new", mode: "new" })}>准备本方委托</Button>}>
    <MultimodalList<PlanRecord> query={query} queryKey={key} rowKey={value => value.value.id} caption="分段委托"
      controls={<ListFilterItem label="办理合同" active={Boolean(orderId)}><Select aria-label="办理委托的本企业合同" value={orderId} options={contracts.map(value => ({ value: value.orderId, label: value.number }))}
        onChange={value => { select(value); setOffset(0); }} /></ListFilterItem>}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
        { title: "运输段", key: "segment", ...columnRole.primary(220), render: (_, value) => value.kind === "commission" ? value.value.segment.title : "" },
        { title: "状态", key: "state", ...columnRole.status(108), render: (_, value) => <StatusPill tone={commissionTone(value.value.state)}>{planStates[value.value.state] ?? value.value.state}</StatusPill> },
        { title: "操作", ...columnRole.actions(104), render: (_, value) => <RowActions><RowAction onClick={() => navigate("transport-plans-detail", { enterpriseId, kind: "commission", recordId: value.value.id })}>读取原委托</RowAction></RowActions> }
      ]} /></ListSection>;
}
import { add, compare, decimal, exact, fixed, subtract } from "../../src/billing/decimal";
import { planUnit as unitName } from "./shared";
// 按本方合同、原计划版本及流向核本页运单，不能把各段相同货物相加当作项目实收。
// 只核对同一版、同一合同和流向的可见拟单量。草稿也占建议量，不能把到达视为最终交付。
function batchBalance(lines: { lineId: string; unit: string; quantity: string }[], bills: Waybill[]) {
  const active = bills.filter(bill => bill.state !== "cancelled" && bill.state !== "deleted");
  const zero = exact(0n), show = (v: typeof zero) => fixed(v, 6, "down").replace(/\.?0+$/, "");
  if (!lines.length || new Set(lines.map(line => line.lineId)).size !== lines.length
    || active.some(bill => bill.cargo.some(item => !lines.some(line => line.lineId === item.lineId && line.unit === item.unit)))) return;
  return lines.map(line => {
    let direct = zero, entrusted = zero, drafts = zero;
    for (const bill of active) for (const item of bill.cargo) {
      if (line.lineId !== item.lineId || line.unit !== item.unit) continue;
      if (bill.state === "draft") drafts = add(drafts, decimal(item.quantity));
      else if (bill.commissionId) entrusted = add(entrusted, decimal(item.quantity));
      else direct = add(direct, decimal(item.quantity));
    }
    const left = subtract(decimal(line.quantity), add(add(direct, entrusted), drafts));
    const parts = [["自营", direct], ["委托", entrusted], ["草稿", drafts]] as const;
    return { ...line, remaining: compare(left, zero), label: show(compare(left, zero) < 0 ? subtract(zero, left) : left),
      split: parts.filter(([, v]) => compare(v, zero) > 0).map(([title, v]) => title + " " + show(v)).join(" · ") };
  });
}

// 协调权不含其他销售方财务。按需读取本方原报告，不跨合同抵扣或从其中一份推算项目结清。
function ProjectCloseout({ enterpriseId, overview, locked }: {
  enterpriseId: string; overview: ReturnType<typeof ProjectPlansOverview.parse>; locked: boolean;
}) {
  const { can, navigate } = usePlansNavigation(), { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const [offset, setOffset] = useState<number>();
  const own = overview.contracts.filter(item => item.own);
  const tenantId = session.data?.tenantId;
  const readable = !!tenantId && session.isCurrent("multimodal") && can("settlements:read");
  const size = 3, page = offset === undefined || !readable ? [] : own.slice(offset, offset + size);
  const queries = useQueries({ queries: page.map(item => ({
    queryKey: [...queryKey, "project-closeout", enterpriseId, overview.projectId, overview.projectRevision, item.orderId, item.orderRevision],
    meta: { liveRefresh: false }, gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const result = CloseoutViewSchema.parse(await request(settlementPath(enterpriseId, "closeout"), {
        signal, params: { kind: "transport", id: item.orderId },
      }));
      const valid = (entry: typeof result.current) => entry.tenantId === tenantId && entry.enterpriseId === enterpriseId
        && entry.business.kind === "transport" && entry.business.id === item.orderId;
      if (!valid(result.current) || !result.history.every(valid)) throw new Error("结单报告与当前企业或合同不一致");
      return { current: result.current, changed: result.originalReportChanged, saved: result.history.length };
    },
  })) });
  if (!readable || !own.length || new Set(own.map(item => item.orderId)).size !== own.length) return null;
  const busy = locked || queries.some(query => query.isFetching);
  const rows = page.map((contract, index) => {
    const query = queries[index];
    const data = query.isSuccess && !query.isFetching && !query.isPlaceholderData && query.data.current.business.id === contract.orderId
      ? query.data : undefined;
    return { contract, report: data?.current, changed: data?.changed, saved: data?.saved,
      status: query.isError ? "读取失败" : "读取中" };
  });
  const fact = (value: boolean | null, yes: string, no: string) => value === null ? "待核" : value ? yes : no;
  return <ListSection title={overview.mode === "SINGLE_LEAD" ? "主合同结单" : "本企业分段结单"}>
    <RowActions>
      {offset === undefined ? <RowAction disabled={locked} onClick={() => setOffset(0)}>核对本方结单（{own.length}）</RowAction> : <>
        <RowAction disabled={busy} onClick={() => { for (const query of queries) void query.refetch(); }}>重新核对本页</RowAction>
        {own.length > size && <><span>{offset + 1}–{offset + page.length} / {own.length}</span>
          <RowAction disabled={busy || !offset} onClick={() => setOffset(offset - size)}>上一页合同</RowAction>
          <RowAction disabled={busy || offset + size >= own.length} onClick={() => setOffset(offset + size)}>下一页合同</RowAction></>}
        <RowAction onClick={() => setOffset(undefined)}>收起核对</RowAction>
      </>}
    </RowActions>
    {offset !== undefined && <Table rowKey={row => row.contract.orderId} pagination={false} dataSource={rows} columns={[
      { title: "销售合同 / 范围", key: "order", ...columnRole.primary(203), render: (_, row) =>
        <DataTableText primary={row.contract.number} secondary={row.contract.scopeTitle} /> },
      { title: "履约 / 单证", key: "performance", ...columnRole.text(143), render: (_, { report, status }) => report
        ? <DataTableText primary={fact(report.fulfillmentComplete, "履约完成", "履约未完")} secondary={"单证" + fact(report.documentsComplete, "齐备", "未齐")} /> : status },
      { title: "财务 / 原报告", key: "finance", ...columnRole.text(155), render: (_, { report, saved, changed }) => report
        ? <DataTableText primary={report.financialState === "settled" ? "已结清" : "未结清"} secondary={changed ? "原依据已变化" : saved ? "已存 " + saved + " 版" : "尚未存档"} /> : "—" },
      { title: "未结费用 / 元", key: "fees", ...columnRole.text(164), render: (_, { report }) => {
        if (!report) return "—";
        const pending = report.balances.filter(row => !/^-?0(?:\.0+)?$/.test(row.outstandingGross));
        if (!pending.length) return report.balances.length ? "已列费用无余额" : "未见费用行";
        return <DataTableText primary={pending.length + " 笔"} secondary={pending.length > 3 ? "查看逐笔余额" : pending.map(row => row.outstandingGross).join("、")} />;
      } },
      { title: "票据", key: "invoices", ...columnRole.status(109), render: (_, { report }) =>
        report ? fact(report.invoicesComplete, "齐备", "未齐") : "—" },
      { title: "操作", ...columnRole.actions(119), render: (_, { contract }) => <RowAction disabled={locked}
        onClick={() => navigate("settlement-closeout-business", { enterpriseId, businessKind: "transport", businessId: contract.orderId })}>核对原报告</RowAction> }
    ]} />}
  </ListSection>;
}

function ProjectDispatch({ enterpriseId, overview, manage, locked }: {
  enterpriseId: string; overview: ReturnType<typeof ProjectPlansOverview.parse>; manage: boolean; locked: boolean;
}) {
  const { can, navigate } = usePlansNavigation(), { request, queryKey } = useCoreRequest();
  const own = overview.contracts.filter(contract => contract.own);
  const plan = overview.plans.find(item => item.state === "confirmed");
  const [view, setView] = useMultimodalListState([...queryKey, enterpriseId, overview.projectId, plan?.id], "dispatch-contract",
    { orderId: "", offset: 0 });
  const contract = own.find(item => item.orderId === view.orderId) ?? own[0], orderId = contract?.orderId;
  const offset = view.orderId === orderId ? view.offset : 0;
  const binding = plan?.bindings.find(item => item.orderId === orderId);
  const flowIds = new Set(binding?.flowIds);
  const bills = useQuery({ queryKey: [...queryKey, "dispatch-waybills", enterpriseId, orderId, overview.projectId, plan?.id, plan?.revision, offset],
    enabled: Boolean(binding && orderId && plan), retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const page = WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`,
        { signal, params: { kind: "waybill", orderId, offset, limit: 100 } }));
      const rows = page.rows.map(row => {
        if (row.kind !== "waybill" || row.value.enterpriseId !== enterpriseId || row.value.orderId !== orderId)
          throw new Error("运单与本企业合同不符");
        return row.value;
      });
      if (rows.length !== Math.min(100, Math.max(0, page.total - offset)) || new Set(rows.map(row => row.id)).size !== rows.length)
        throw new Error("运单页不完整，请重新核对");
      return { rows, total: page.total };
    } });
  const [segmentId, chooseSegment] = useState<string>();
  const segment = plan?.segments.find(item => item.id === segmentId);
  const selected = plan?.flows.filter(flow => flow.segmentId === segmentId && flowIds.has(flow.id)) ?? [];
  const detail = useQuery({ queryKey: [...queryKey, "dispatch-range", enterpriseId, orderId, plan?.id, plan?.revision, segmentId],
    enabled: !!segment && selected.length > 0 && !!binding, retry: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!segment || !plan || !contract) throw new Error("请重新选择本合同运输段");
      const task = DirectContractTaskSchema.parse(await request(`/enterprises/${enterpriseId}/transport-contract-tasks/${contract.orderId}`,
        { params: { planId: plan.id, segmentId: segment.id }, signal }));
      if (task.enterpriseId !== enterpriseId || task.ownerEnterpriseId !== enterpriseId || task.orderId !== contract.orderId
        || task.planId !== plan.id || task.segment.id !== segment.id || task.segment.mode !== segment.mode
        || task.flows.length !== selected.length || new Set(task.flows.map(flow => flow.id)).size !== selected.length
        || task.flows.some(flow => {
          const ref = flow.projectExecution;
          return !selected.some(row => row.id === flow.id) || ref.projectId !== overview.projectId || ref.orderId !== contract.orderId
            || ref.planId !== plan.id || ref.planVersion !== plan.version || ref.flowId !== flow.id || ref.basis.kind !== "direct_contract";
        })) throw new Error("本段执行任务与当前合同批次不一致");
      return task;
    } });
  if (!contract || !plan) return null;
  const page = bills.isSuccess && !bills.isPlaceholderData ? bills.data : undefined;
  const complete = page && offset === 0 && page.total === page.rows.length;
  const current = !!binding && binding.orderRevision === contract.orderRevision && binding.quoteId === contract.quoteId
    && binding.quoteVersion === contract.quoteVersion && binding.scopeId === contract.scopeId && binding.scopeRevision === contract.scopeRevision;
  const blocked = locked || bills.isFetching;
  const rows = plan.flows.filter(flow => flowIds.has(flow.id)).flatMap(flow => {
    const segment = plan.segments.find(s => s.id === flow.segmentId);
    if (!segment) return [];
    const matches = page?.rows.filter(bill => {
      const ref = bill.projectExecution;
      return ref?.projectId === overview.projectId && ref.orderId === orderId && ref.planVersion === plan.version
        && ref.planId === plan.id && bill.planId === plan.id && bill.mode === segment.mode
        && bill.segmentId === segment.id && ref.flowId === flow.id && bill.flowId === flow.id;
    }) ?? [];
    const task = detail.isSuccess && !detail.isPlaceholderData && detail.data.segment.id === segment.id
      ? detail.data.flows.find(item => item.id === flow.id) : undefined;
    const cargo = task?.cargo;
    const balance = complete && cargo ? batchBalance(cargo, matches) : undefined;
    const full = balance && !balance.some(line => line.remaining > 0);
    return [{ id: flow.id, flow, segment, matches, cargo, balance, full, title: task?.title }];
  });
  if (binding && rows.length !== binding.flowIds.length) return <Alert type="warning" title="计划批次与合同绑定不完整，请重新核对计划" />;
  const matched = new Set(rows.flatMap(row => row.matches.map(bill => bill.id)));
  return <ListSection title={overview.mode === "SINGLE_LEAD" ? "全程分段调度" : "本方直签段调度"}>
    <RowActions>
      {own.length > 1 && <Select aria-label="调度合同" value={orderId} options={own.map(item => ({ value: item.orderId, label: item.number + " · " + item.scopeTitle }))}
        disabled={locked} onChange={id => setView({ orderId: id, offset: 0 })} />}
      {can("orders:read") && <RowAction disabled={locked} onClick={() => navigate("orders-detail", { enterpriseId, kind: "order", recordId: orderId })}>合同全部运单</RowAction>}
      {can("settlements:read") && <RowAction disabled={locked} onClick={() => navigate("settlement-closeout-business", { enterpriseId, businessKind: "transport", businessId: orderId })}>本合同结单核对</RowAction>}
      {binding && <RowAction disabled={blocked} onClick={() => void bills.refetch()}>刷新运单</RowAction>}
    </RowActions>
    {!binding ? <Alert type="info" title="当前计划尚未纳入这份合同" /> : <QueryState loading={bills.isPending} error={bills.error} onRetry={() => bills.refetch({ throwOnError: true })}>
      {detail.isError && selected.length > 0 && <Alert type="warning" title="未能核对本段执行范围，请重试或查看合同原单" />}
      {page && <>
        {!complete && <RowActions>
          <span>合同运单共 {page.total} 张，按每 100 张核对当前页</span>
          <RowAction disabled={blocked || !offset} onClick={() => setView({ orderId, offset: Math.max(0, offset - 100) })}>上一页运单</RowAction>
          <RowAction disabled={blocked || offset + page.rows.length >= page.total} onClick={() => setView({ orderId, offset: offset + 100 })}>下一页运单</RowAction>
        </RowActions>}
        {page.rows.length > matched.size && <Alert type="info" title={`本页另有 ${page.rows.length - matched.size} 张运单未匹配本版计划，请在合同中核对`} />}
        <Table rowKey="id" dataSource={rows} pagination={{ pageSize: 10 }} columns={[
          { title: "运输段 / 方式", key: "segment", ...columnRole.primary(210), render: (_, row) =>
            <DataTableText primary={row.segment.title} secondary={modeLabels[row.segment.mode]} /> },
          { title: "计划发运 / 最迟到达", key: "window", ...columnRole.dateTime(174), render: (_, row) =>
            <DataTableText primary={shortAt(row.segment.departureFrom) + " 起"} secondary={shortAt(row.segment.arrivalUntil) + " 前"} /> },
          { title: "计划批次 / 数量", key: "batch", ...columnRole.text(170), render: (_, row) =>
            <DataTableText primary={row.title ?? <ShortCode value={row.id} />} secondary={row.cargo
              ? row.cargo.map(line => line.quantity + " " + unitName(line.unit)).join("、")
              : <RowAction disabled={blocked || detail.isFetching} onClick={() => segmentId === row.segment.id
                ? void detail.refetch() : chooseSegment(row.segment.id)}>核对本段批量</RowAction>} /> },
          { title: "批次余量 / 可见运单", key: "balance", ...columnRole.text(202), render: (_, row) =>
            !complete ? "分页中，暂不估算" : row.balance ? row.balance.map(line =>
              <DataTableText key={line.lineId} primary={(contract.cargo.find(item => item.lineId === line.lineId && item.unit === line.unit)?.title ?? "货物")
                + (line.remaining < 0 ? " · 超计划 " + line.label : line.remaining === 0 ? " · 已排满" : " · 余 " + line.label)
                + (line.remaining === 0 ? "" : " " + unitName(line.unit))} secondary={line.split || "未见拟单"} />) : "待核对" },
          { title: "本批运单 / 装运状态", key: "bills", ...columnRole.text(225), render: (_, row) => row.matches.length
            ? row.matches.map(bill => <RowActions key={bill.id}>
              <RowAction disabled={blocked} onClick={() => navigate("waybills-detail", { enterpriseId, kind: "waybill", recordId: bill.id })}>{bill.number}</RowAction>
              <span>{waybillStates[bill.state] ?? bill.state}</span>
              {bill.tripId && bill.operatorEnterpriseId === enterpriseId && <RowAction disabled={blocked}
                onClick={() => navigate("waybills-linked-trip", { enterpriseId, sourceWaybillId: bill.id, recordId: bill.tripId! })}>查看趟次</RowAction>}
            </RowActions>) : complete ? "未见关联运单" : "本页无关联运单" },
          { title: "逐单货量 / 实际进度", key: "progress", ...columnRole.text(194), render: (_, row) => !row.matches.length ? "—" : row.matches.map(bill =>
            <DataTableText key={bill.id} primary={bill.cargo.map(line => line.title + " " + line.quantity + " " + unitName(line.unit)).join("、")}
              secondary={bill.arrivedAt ? "到达 " + shortAt(bill.arrivedAt) : bill.departedAt ? "发运 " + shortAt(bill.departedAt)
                : bill.loadedAt ? "装载 " + shortAt(bill.loadedAt) : bill.tripId ? "已关联趟次" : bill.state === "draft" ? "待排趟次" : "—"} />) },
          ...(manage && current && !!binding && can("waybills:manage") ? [{ title: "操作", ...columnRole.actions(120),
            render: (_: unknown, row: typeof rows[number]) => !row.balance ? "请先核对批量" : row.balance.some(line => line.remaining < 0) ? "请核对超量" : row.full ? "已排满" : <RowAction disabled={blocked || detail.isFetching} onClick={() => navigate("waybills-project-batch-edit",
              { enterpriseId, orderId, planId: plan.id, segmentId: row.segment.id, projectId: overview.projectId, sourceFlowId: row.id, sourceVersion: String(plan.version) })}>按批次制单</RowAction> }] : [])
        ]} />
      </>}
    </QueryState>}
  </ListSection>;
}
type PlanOverview = ReturnType<typeof ProjectPlansOverview.parse>;
type CargoView = ReturnType<typeof ProjectCargoView.parse>;
type ProjectBalances = Extract<CargoView, { visibility: "coordination" }>["ledger"]["balances"];
const positiveQty = (value: string) => compare(decimal(value), exact(0n)) > 0;
function cargoName(overview: PlanOverview, id: string, unit: string) {
  const names = new Set(overview.contracts.flatMap(c => c.cargo.filter(l => l.lineId === id && l.unit === unit).map(l => l.title)));
  return names.size === 1 ? [...names][0] : `货物行 ${id.slice(0, 8)}`;
}

// 项目账已按原货物行去重。冻结和预留是位置内的限制，不能再加到未交付量。
function ProjectQuantityReview({ overview, rows, selected, select }: {
  overview: PlanOverview; rows: ProjectBalances; selected?: string; select(value?: string): void;
}) {
  const items = rows.map(line => {
    const states = [positiveQty(line.unreceived) && "待首接", positiveQty(line.frozen) && "有隔离",
      positiveQty(line.inCustody) && "运单保管", positiveQty(line.atNodes) && "在库待处置",
      positiveQty(line.returned) && "有退回", positiveQty(line.lost) && "有损失"].filter(Boolean);
    const delivered = line.quantitySettled && compare(decimal(line.delivered), decimal(line.contracted)) === 0;
    return { ...line, title: cargoName(overview, line.lineId, line.unit), deliveredInFull: delivered,
      status: states.join(" · ") || (delivered ? "全量交付" : "数量待核") };
  });
  return <ListSection title="整票交付核对">
    <RowActions>
      <span>货物 {items.length} 行 · 全量交付 {items.filter(r => r.deliveredInFull).length} 行 · 已处置含退损 {items.filter(r => r.quantitySettled && !r.deliveredInFull).length} 行 · 待处理 {items.filter(r => !r.quantitySettled).length} 行</span>
      {selected && <RowAction onClick={() => select()}>查看全部货物位置</RowAction>}
    </RowActions>
    <Table rowKey="lineId" dataSource={items} pagination={items.length > 10 ? { pageSize: 10 } : false} columns={[
      { title: "货物与单位", key: "title", ...columnRole.primary(179), render: (_, r) => <DataTableText primary={r.title} secondary={`${unitName(r.unit)} · ${r.lineId.slice(0, 8)}`} /> },
      { title: "项目量 / 已首接", key: "received", ...columnRole.text(139), render: (_, r) => <DataTableText primary={r.contracted} secondary={`已接 ${r.received} · 未接 ${r.unreceived}`} /> },
      { title: "在库 / 可用", key: "node", ...columnRole.text(121), render: (_, r) => <DataTableText primary={r.atNodes} secondary={`可用 ${r.available}`} /> },
      { title: "预留 / 隔离", key: "held", ...columnRole.text(110), render: (_, r) => <DataTableText primary={r.reserved} secondary={`隔离 ${r.frozen}`} /> },
      { title: "运单保管", dataIndex: "inCustody", ...columnRole.code(105) },
      { title: "最终净交付", key: "delivered", ...columnRole.text(153), render: (_, r) => <DataTableText primary={r.delivered} secondary={`退回 ${r.returned} · 损失 ${r.lost}`} /> },
      { title: "货物去向", dataIndex: "status", ...columnRole.text(167) },
      { title: "操作", ...columnRole.actions(104), render: (_, r) => <RowAction onClick={() => select(selected === r.lineId ? undefined : r.lineId)}>
        {selected === r.lineId ? "全部位置" : "查看位置"}</RowAction> }
    ]} />
  </ListSection>;
}

function contractPlanFacts(data: PlanOverview, contract: PlanOverview["contracts"][number]) {
  if (!contract.own) return [];
  const facts = [{ label: "模式", value: data.mode === "SINGLE_LEAD" ? "单主承运" : "分段直签" },
    { label: "当前范围", value: data.visibility === "coordination" ? "共同协调" : "本方合同" },
    { label: "合同货物", value: `${contract.cargo.length} 行` }];
  for (const state of ["confirmed", "draft"] as const) {
    const plan = data.plans.find(p => p.state === state), binding = plan?.bindings.find(b => b.orderId === contract.orderId);
    if (!plan || !binding) continue;
    const label = state === "draft" ? "待定方案" : "已确认版本";
    if (binding.orderRevision !== contract.orderRevision || binding.scopeRevision !== contract.scopeRevision
      || binding.scopeId !== contract.scopeId || binding.quoteId !== contract.quoteId || binding.quoteVersion !== contract.quoteVersion) {
      facts.push({ label, value: `第 ${plan.version} 版 · 合同依据待核` }); continue;
    }
    const flows = plan.flows.filter(flow => binding.flowIds.includes(flow.id));
    const approved = plan.approvals.some(a => a.orderId === contract.orderId && a.orderRevision === contract.orderRevision);
    facts.push({ label, value: `第 ${plan.version} 版 · ${new Set(flows.map(flow => flow.segmentId)).size} 段 · ${flows.length} 批` });
    if (state === "draft") facts.push({ label: "本方确认", value: approved ? "已确认本合同" : "待本方确认" });
  }
  return facts;
}

export function ProjectPlansPage({ projectId: supplied }: { projectId?: string }) {
  const { params } = usePlansNavigation(), projectId = supplied ?? params.projectId;
  return <ProjectWorkspace key={`${params.enterpriseId}:${projectId}`} enterpriseId={params.enterpriseId} projectId={projectId} />;
}
function ProjectWorkspace({ enterpriseId, projectId }: { enterpriseId: string; projectId: string }) {
  const { request, queryKey } = useCoreRequest(), { can, params, navigate } = usePlansNavigation(), [form] = Form.useForm<Values>(), [selectedAction, setAction] = useState<"prepare" | "confirm" | "receive" | "reserve" | "release">(), [preparing, setPreparing] = useState(false);
  const operation = useMultimodalOriginalOperation({ module: "project-plans", receipt: ProjectPlansReceiptSchema.parse, lookup: ProjectPlansReceiptLookup.parse,
    identity: receipt => ({ id: receipt.projectId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }) }, projectId, enterpriseId);
  const prefix = `/enterprises/${enterpriseId}`, query = useQuery({ queryKey: [...queryKey, "project-plans", enterpriseId, projectId], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const page = ProjectPlansOverview.parse(await request(`${prefix}/transport-projects/${projectId}/plans`, { signal }));
      if (page.projectId !== projectId) throw new Error("项目计划与原项目不一致");
      return page;
    } });
  const ledger = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "project-cargo", enterpriseId, projectId], queryFn: async ({ signal }) => {
    const page = ProjectCargoView.parse(await request(`${prefix}/transport-projects/${projectId}/cargo`, { signal }));
    const scope = page.visibility === "coordination" ? page.ledger : page;
    if (scope.projectId !== projectId || scope.positions.some(row => row.projectId !== projectId) || scope.holds.some(row => row.projectId !== projectId)
      || scope.reservations.some(row => row.projectId !== projectId)) throw new Error("项目货物账范围不符");
    return page;
  } });
  const prepared = useQuery({ queryKey: [...queryKey, "project-plan-preparation", enterpriseId, projectId], enabled: preparing, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => ProjectPlanPreparation.parse(await request(`${prefix}/transport-projects/${projectId}/plan-preparation`, { signal })) });
  const data = query.data, own = data?.contracts.filter(value => value.own) ?? [], draft = data?.plans.find(value => value.state === "draft"), confirmed = data?.plans.find(value => value.state === "confirmed");
  const [lineFocus, focusLine] = useState<{ project: string; line: string }>();
  const differentScope = !!data && !!ledger.data && (data.visibility !== ledger.data.visibility || ledger.data.visibility === "coordination"
    && ledger.data.ledger.projectRevision !== data.projectRevision);
  const scoped = differentScope || query.error || ledger.error || query.isPlaceholderData || ledger.isPlaceholderData || !data ? undefined : ledger.data;
  const cargo = scoped?.visibility === "coordination" ? scoped.ledger : null, positions = cargo?.positions ?? (scoped?.visibility === "contract" ? scoped.positions : []),
    reservations = cargo?.reservations ?? (scoped?.visibility === "contract" ? scoped.reservations : []);
  const focus = lineFocus && lineFocus.project === projectId && cargo?.balances.some(line => line.lineId === lineFocus.line) ? lineFocus.line : undefined;
  const inStock = positions.filter(item => compare(decimal(item.quantity), exact(0n)) > 0);
  const nodeStock = inStock.filter(item => item.location.kind === "node" && item.custodianEnterpriseId === enterpriseId
    && own.some(contract => contract.orderId === item.contractId));
  // 仅共同协调视图持有项目总账。合同视图不能据缺少总账推定全部首接完毕。
  const remaining = (line: { lineId: string; unit: string }) => !cargo || cargo.balances.some(balance =>
    balance.lineId === line.lineId && balance.unit === line.unit && compare(decimal(balance.unreceived), exact(0n)) > 0);
  const receiveContracts = own.filter(contract => contract.cargo.some(line => remaining(line) && compare(decimal(line.quantity), exact(0n)) > 0));
  const workplace = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const canDispatch = workplace.allowed && workplace.active && !query.error && !query.isFetching && data?.projectId === projectId;
  const canManage = canDispatch && can("plans:manage");
  const actionOptions = [
        ...(data?.visibility === "coordination" && !data.plans.length ? [{ value: "prepare", label: "按合同准备共同计划" }] : []),
        ...(draft ? [{ value: "confirm", label: "确认本方合同计划" }] : []),
        ...(confirmed && receiveContracts.length ? [{ value: "receive", label: "登记原始首接" }] : []),
        ...(confirmed && nodeStock.length ? [{ value: "reserve", label: "预留本合同货物" }] : []),
        ...(reservations.some(value => value.state === "reserved" && value.executorEnterpriseId === enterpriseId && !value.waybillId) ? [{ value: "release", label: "释放未交运单的预留" }] : [])
      ].filter(option => option.value === "confirm" ? canDispatch && can("plans:confirm") : option.value === "release" ? workplace.allowed && can("plans:manage") : canManage);
  const action = actionOptions.some(option => option.value === selectedAction) ? selectedAction : undefined;
  const eligible = action === "receive" ? receiveContracts : own.filter(contract => nodeStock.some(item => item.contractId === contract.orderId));
  const selectedOrder = Form.useWatch("orderId", form), selectedSegment = Form.useWatch("segmentId", form), selectedCargo = own.find(value => value.orderId === selectedOrder)?.cargo ?? [];
  const needsLedger = action === "receive" || action === "reserve" || action === "release";
  const disabled = !workplace.allowed || !data || data.projectId !== projectId || Boolean(query.error) || query.isFetching || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || needsLedger && (!scoped || ledger.isFetching), permission = action === "confirm" ? "plans:confirm" : "plans:manage";
  const editor = useCoreForm({ form, permissions: permit(permission), disabled, onSave: async values => {
    if (disabled || !action) throw new Error("请选择可办理的项目事项"); const evidence = values.evidence, operationId = crypto.randomUUID();
    if (action === "prepare") {
      if (!prepared.data || prepared.isFetching || prepared.error) throw new Error("原共同计划准备资料待核");
      const { title: _title, contractLabels: _labels, ...input } = prepared.data;
      return operation.execute(`${prefix}/project-plans`, SaveProjectPlan.parse({ ...input, operationId, evidence }));
    }
    if (action === "confirm") {
      if (!draft) throw new Error("没有当前共同计划草稿");
      return operation.execute(`${prefix}/project-plans/${draft.id}/confirm`, ConfirmProjectPlan.parse({ operationId, expectedRevision: draft.revision, orderIds: values.orderIds, evidence }));
    }
    if (action === "release") {
      const reservation = reservations.find(value => value.id === values.reservationId);
      if (!reservation || reservation.executorEnterpriseId !== enterpriseId || reservation.state !== "reserved" || reservation.waybillId) throw new Error("请选择本企业尚未交运单的原预留");
      return operation.execute(`${prefix}/project-cargo/reservations/${reservation.id}/release`, EndCargoReservation.parse({ operationId, expectedRevision: reservation.revision, evidence }));
    }
    const contract = own.find(value => value.orderId === values.orderId), segment = confirmed?.segments.find(value => value.id === values.segmentId);
    if (!contract || !confirmed || !segment) throw new Error("请选择本方合同和已确认计划的真实起点");
    if (action === "reserve") {
      const position = positions.find(value => value.id === values.positionId);
      if (!position || position.contractId !== contract.orderId || position.custodianEnterpriseId !== enterpriseId) throw new Error("请选择本合同当前保管的货物位置");
      return operation.execute(`${prefix}/project-cargo/reserve`, ReserveProjectCargo.parse({ operationId, projectId, planId: confirmed.id, orderId: contract.orderId,
        segmentId: segment.id, positionId: position.id, expectedRevision: position.revision, quantity: values.quantity, evidence }));
    }
    const line = (values.line as string)?.split("|");
    return operation.execute(`${prefix}/project-cargo/receive`, ReceiveProjectCargo.parse({ operationId, projectId, orderId: contract.orderId,
      expectedOrderRevision: contract.orderRevision, planId: confirmed.id, node: segment.from, cargo: { lineId: line?.[0], unit: line?.[1], quantity: values.quantity },
      batchTitle: values.batchTitle, receivedAt: values.receivedAt, measurement: { gross: values.gross || null, tare: values.tare || null, net: values.net || null,
        weightUnit: values.weightUnit, volumeM3: values.volumeM3 || null, measuredAt: values.measuredAt, source: values.source, externalReference: values.externalReference, evidence }, evidence }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [params.sourceWaybillId
      ? { id: "back", kind: "navigate", label: "返回原运单", slot: "navigation", permissions: permit("waybills:read"),
        to: destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: params.sourceWaybillId }) }
      : { id: "back", kind: "navigate", label: "企业运输", slot: "navigation", to: destination("transport-plans-enterprise", { enterpriseId }) }];
  if (canManage && data?.visibility === "coordination") actions.push({ id: "edit", kind: "navigate", label: draft ? "编辑共同计划" : confirmed ? "准备后继计划" : "编辑首版共同计划", permissions: permit("plans:manage"),
    to: destination("transport-project-plan-edit", { enterpriseId, projectId, recordId: draft?.id ?? confirmed?.id ?? "new", mode: draft ? "edit" : "new" }) });
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "读取原办理结果", execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (operation.receipt) actions.push({ id: "next", kind: "command", label: "重新读取并继续", execute: async () => { await query.refetch({ throwOnError: true }); await ledger.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); editor.markClean(); } });
  else if (action) actions.push({ id: "execute", kind: "command", label: ({ prepare: "保存共同计划草稿", confirm: "确认本方合同范围", receive: "登记项目真实首接", reserve: "预留本合同货物", release: "释放原预留" })[action],
    permissions: permit(permission), disabled: disabled || !can(permission), pending: editor.busy, emphasis: "primary", confirmation: "确认按所示合同、版本和真实依据办理？",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="项目共同计划与货物" actions={actions}>
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{data && <>
        <ListSection title="项目概况"><RecordFacts items={[
          { key: "mode", label: "交易模式", value: data.mode === "SINGLE_LEAD" ? "单主承运" : "多直接合同" },
          { key: "scope", label: "当前范围", value: data.visibility === "coordination" ? "共同协调" : "本方合同" },
          { key: "contracts", label: "关联主合同", value: <TabularText>{`${data.contracts.length} 份`}</TabularText> },
          { key: "plans", label: "共同计划版本", value: <TabularText>{`${data.plans.length} 版`}</TabularText> }
        ]} /></ListSection>
        <ListSection title="合同服务范围"><Table rowKey="orderId" dataSource={data.contracts} pagination={false} columns={[
          { title: "合同", dataIndex: "number", ...columnRole.code(160), render: value => <TabularText>{value}</TabularText> },
          { title: "承接范围", dataIndex: "scopeTitle", ...columnRole.primary(220) },
          { title: "本合同货物", key: "cargo", ...columnRole.text(196), render: (_, value) => value.cargo.map(line => line.title + " " + line.quantity + " " + unitName(line.unit)).join("、") },
          { title: "合同与进度", key: "source", render: (_, value) => value.own && can("orders:read") ? <>
            {canDispatch && !query.isPlaceholderData && !operation.unknown && !operation.busy && !editor.dirty && <TransportAgentReference compact
              kind="record" id={value.orderId} revision={value.orderRevision} label={"运输合同 · " + value.number} skills={["freight-plan"]}
              facts={contractPlanFacts(data, value)} />}
            <Button disabled={editor.dirty || operation.busy || operation.unknown} onClick={() => navigate("orders-detail", { enterpriseId, kind: "order", recordId: value.orderId })}>查看合同运单</Button></> : "—" },
          { title: "办理主体", key: "own", ...columnRole.status(112), render: (_, value) => <StatusPill tone={value.own ? "info" : "neutral"}>{value.own ? "本企业" : "由原企业确认"}</StatusPill> }
        ]} /></ListSection>
        {can("settlements:read") && !query.isPlaceholderData && !query.error && !query.isFetching &&
          <ProjectCloseout key={JSON.stringify([enterpriseId, projectId, data.projectRevision])} enterpriseId={enterpriseId}
            overview={data} locked={editor.dirty || editor.busy || operation.busy || operation.unknown} />}
        <ProjectCommissions enterpriseId={enterpriseId} projectId={projectId} contracts={own} manage={canManage && Boolean(confirmed)} />
        {can("waybills:read") && own.length > 0 && !query.isPlaceholderData && !query.error && <ProjectDispatch enterpriseId={enterpriseId} overview={data} manage={canDispatch}
          locked={query.isFetching || editor.dirty || editor.busy || operation.busy || operation.unknown} />}
        <ListSection title="共同计划"><Table rowKey="id" dataSource={data.plans} pagination={false} columns={[
          { title: "版本", dataIndex: "version", ...columnRole.compact(80), render: value => <TabularText>{`v${value}`}</TabularText> },
          { title: "状态", key: "state", ...columnRole.status(112), render: (_, value) => <StatusPill tone={value.state === "confirmed" ? "success" : value.state === "draft" ? "warning" : "neutral"}>{({ draft: "待逐方确认", confirmed: "已确认", superseded: "历史版本" })[value.state]}</StatusPill> },
          { title: "当前获权运输段", key: "segments", ...columnRole.primary(240), render: (_, value) => value.segments.map(segment => `${segment.title} · ${shortAt(segment.arrivalUntil)}`).join("；") },
          { title: "已确认合同", key: "approvals", ...columnRole.text(180), render: (_, value) => value.approvals.map(approval => data.contracts.find(contract => contract.orderId === approval.orderId)?.number ?? "原合同").join("；") || "尚未确认" }
        ]} /></ListSection>
      </>}</QueryState>
      <QueryState loading={ledger.isPending} error={ledger.error} onRetry={() => ledger.refetch({ throwOnError: true })}>
        {differentScope && <><Alert type="warning" title="项目版本或可见范围已变化，请重新读取计划和货物账" />
          <Button htmlType="button" disabled={query.isFetching || ledger.isFetching || operation.busy || editor.busy}
            onClick={() => { void query.refetch(); void ledger.refetch(); }}>重新读取计划和货物账</Button></>}
        {cargo && data && <ProjectQuantityReview overview={data} rows={cargo.balances} selected={focus}
          select={line => focusLine(line ? { project: projectId, line } : undefined)} />}
        {scoped && data && <ListSection title={focus ? "所选货物位置" : "当前可见货物位置"}><Table rowKey="id" dataSource={focus ? inStock.filter(item => item.lineId === focus) : inStock} pagination={{ pageSize: 10 }} columns={[
          { title: "货物 / 承接合同", key: "order", ...columnRole.primary(203), render: (_, r) => <DataTableText primary={cargoName(data, r.lineId, r.unit)}
            secondary={data.contracts.find(c => c.orderId === r.contractId)?.number ?? "合同待核"} /> },
          { title: "数量", key: "quantity", ...columnRole.code(120), render: (_, value) => <TabularText>{`${value.quantity} ${unitName(value.unit)}`}</TabularText> },
          { title: "状态", key: "location", ...columnRole.status(108), render: (_, value) => <StatusPill tone={value.location.kind === "delivered" ? "success" : value.location.kind === "waybill" ? "info" : "neutral"}>{value.location.kind === "waybill" ? ({ loaded: "已装载", in_transit: "运输中", arrived: "已到达" })[value.location.phase]
            : ({ node: "节点在库", delivered: "已交付", returned: "已退回", lost: "已确认损失" } as Record<string, string>)[value.location.kind] ?? "其他位置"}</StatusPill> },
          { title: "实物批次", key: "batch", render: (_, value) => <ShortCode value={value.batchId} /> },
          { title: "运单", key: "bill", render: (_, value) => {
            const location = value.location;
            if (location.kind !== "waybill" || !can("waybills:read") || !own.some(contract => contract.orderId === value.contractId)) return "—";
            return <Button disabled={editor.dirty || operation.busy || operation.unknown || query.isFetching || ledger.isFetching}
              onClick={() => navigate("waybills-detail", { enterpriseId, kind:"waybill", recordId:location.waybillId })}>查看运单</Button>;
          } },
        ]} /></ListSection>}
      </QueryState>
      {operation.receipt && <Alert type="success" title="原办理结果已保存" />}{operation.unknown && <Alert type="warning" title="原结果待核，不能重发" />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure || editor.error)} />}
      {actionOptions.length > 0 && <ActionPanel title="本次办理"><Form.Item label="办理事项"><Select value={action} disabled={disabled} options={actionOptions} placeholder="选择办理事项" aria-label="办理事项" onChange={value => { setAction(value as typeof selectedAction); setPreparing(value === "prepare"); }} /></Form.Item>
        {action === "prepare" && <><Button disabled={disabled} onClick={() => setPreparing(true)}>读取原合同计划建议</Button><QueryState loading={preparing && prepared.isPending} error={prepared.error} onRetry={() => prepared.refetch({ throwOnError: true })}>{prepared.data && <Table rowKey="id" dataSource={prepared.data.segments} pagination={false} columns={[
          { title: "运输段", dataIndex: "title", ...columnRole.primary(200) },
          { title: "出发", dataIndex: "departureFrom", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
          { title: "到达", dataIndex: "arrivalUntil", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> }
        ]} />}</QueryState></>}
        {action === "confirm" && <Form.Item name="orderIds" label="本次确认的本企业合同" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled} options={own.filter(value => !draft?.approvals.some(approval => approval.orderId === value.orderId)).map(value => ({ value: value.orderId, label: `${value.number} · ${value.scopeTitle}` }))} /></Form.Item>}
        {(action === "receive" || action === "reserve") && <>
          <Form.Item name="orderId" label="本方办理合同" rules={[{ required: true }]}><Select disabled={disabled} onChange={() => form.setFieldsValue({ segmentId: undefined, line: undefined, positionId: undefined, quantity: undefined })} options={eligible.map(value => ({ value: value.orderId, label: `${value.number} · ${value.scopeTitle}` }))} /></Form.Item>
          <Form.Item name="segmentId" label="实际接收起点段" rules={[{ required: true }]}><Select disabled={disabled} onChange={() => form.setFieldsValue({ line: undefined, positionId: undefined, quantity: undefined })} options={confirmed?.segments.map(value => ({ value: value.id, label: value.title }))} /></Form.Item>
        </>}
        {action === "reserve" && <><Form.Item name="positionId" label="本合同已实收节点位置" rules={[{ required: true }]}><Select disabled={disabled} options={nodeStock.filter(value => {
            const segment = confirmed?.segments.find(row => row.id === selectedSegment);
            return value.contractId === selectedOrder && value.location.kind === "node" && segment
              && value.location.node.id === segment.from.id && value.location.node.version === segment.from.version;
          }).map(value => ({ value: value.id, label: `${selectedCargo.find(line => line.lineId === value.lineId)?.title ?? "本合同货物"} · ${value.quantity} ${unitName(value.unit)}` }))} /></Form.Item>{quantityField(["quantity"], "本次预留量", disabled)}</>}
        {action === "release" && <Form.Item name="reservationId" label="本次释放的原预留" rules={[{ required: true }]}><Select disabled={disabled} options={reservations.filter(value => value.executorEnterpriseId === enterpriseId && value.state === "reserved" && !value.waybillId).map(value => ({ value: value.id, label: `${data?.contracts.find(contract => contract.orderId === value.contractId)?.number ?? "本方合同"} · ${value.quantity} ${unitName(value.unit)}` }))} /></Form.Item>}
        {action === "receive" && <>
          <Form.Item name="line" label="货物行／单位" rules={[{ required: true }]}><Select disabled={disabled} options={selectedCargo.filter(remaining).map(value => ({ value: `${value.lineId}|${value.unit}`, label: `${value.quantity} ${unitName(value.unit)} · 本合同货物` }))} /></Form.Item>
          {textField(["batchTitle"], "实收批次名称", 160, disabled)}{quantityField(["quantity"], "本次实收量", disabled)}{dateField(["receivedAt"], "实际接收时间", disabled)}
          {quantityField(["gross"], "毛重（可留空）", disabled)}{quantityField(["tare"], "皮重（可留空）", disabled)}{quantityField(["net"], "净重（重量货物必填）", disabled)}
          <Form.Item name="weightUnit" label="原计量重量单位" rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: "tonne", label: "吨" }, { value: "kg", label: "千克" }]} /></Form.Item>
          {dateField(["measuredAt"], "实际计量时间", disabled)}{textField(["source"], "计量来源", 160, disabled)}{textField(["externalReference"], "原计量凭证号", 160, disabled)}
        </>}
        {action && noteField(["evidence"], "办理依据", disabled)}
      </ActionPanel>}
    </CorePage></Form>;
}

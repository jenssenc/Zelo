/** 运单与调度模块页贡献；企业选择、任务、趟次和运单共用公共宿主，不创建业务外壳。 */
import { assignedResource, executionStatus, useDispatchAccess } from "./shared";
import type { ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Package, Truck } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, EnterpriseEntry, EnterprisePickerList, useMultimodalListState } from "../transport-resources/shared";
import { Alert, Button, CorePage, DataTableText, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DatePicker, ListFilterItem, Segmented, Select, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { WaybillsPage, WaybillTasksPage, type Waybill, type WaybillRecord, type WaybillRecordKind, type WaybillTaskSchema } from "../../src/waybills/contracts";
import type { z } from "zod";
import dayjs from "dayjs";
import { transportUnit, destination, modeLabels, options, permit, useWaybillsNavigation, waybillKinds, waybillStates } from "./shared";
import { WaybillEditorPage } from "./editor";
import { WaybillDetailPage } from "./detail";
import { TransportEventDraftsPage, TransportEventDraftEditorPage, TransportEventDraftDetailPage } from "./event-drafts";
import { RailwayRequestCreatePage, RailwayRequestDetailPage, RailwayRequestsPage } from "./railway-requests";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardScheduleStrip,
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

function bookingResult(row: Extract<WaybillRecord, { kind: "booking" }>["value"]) {
  const latest = row.observations.at(-1);
  if (!latest) return "暂无回执";
  return ({ pending: "处理中", unknown: "结果未知", confirmed: "已确认", rejected: "已拒绝", cancelled: "已取消",
    cancel_rejected: "取消未获准" } as Record<string, string>)[latest.status] ?? "待核实";
}

function waybillStateTone(state: string) {
  if (["completed", "confirmed", "allocated", "released"].includes(state)) return "success" as const;
  if (["planned", "scheduled", "loaded", "departed", "occupied", "accepted"].includes(state)) return "info" as const;
  if (["draft", "arrived", "handover", "reserved", "submitted", "offered", "pending_external", "unknown", "cancel_requested"].includes(state)) return "warning" as const;
  if (["rejected", "cancelled"].includes(state)) return "error" as const;
  return "neutral" as const;
}

// 补录按实作时间排序；同一时点以最后登记的记录为准。
function lastWork(bill: Waybill) {
  const last = bill.occurrences.reduce<typeof bill.occurrences[number] | undefined>((prior, next) =>
    !prior || Date.parse(next.occurredAt) >= Date.parse(prior.occurredAt) ? next : prior, undefined);
  return last && { label: ({ load: "装载", unload: "卸回", depart: "发运", arrive: "到达" })[last.action], at: shortAt(last.occurredAt) };
}

function WaybillsHome() {
  const { can, navigate } = useWaybillsNavigation();
  return <EnterpriseEntry pageId="waybills-enterprise" render={id => <EnterpriseWaybills direct={id} />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("waybills-enterprise", { enterpriseId: row.id })}>查看运输执行</RowAction>}
    cardActions={(row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("waybills-enterprise", { enterpriseId: row.id }))}>查看运输执行</NativeButton>
    )}
  /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function TaskList({ enterpriseId, writable }: { enterpriseId: string; writable: boolean }) {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = useWaybillsNavigation();
  const [{ side, offset, limit }, setTaskPage] = useMultimodalListState(queryKey, "dispatch-tasks:" + enterpriseId,
    { side: "supplier" as "owner" | "supplier", offset: 0, limit: 20 });
  const key = [...queryKey, "waybill-tasks", enterpriseId, side, offset, limit], query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => WaybillTasksPage.parse(await request(`/enterprises/${enterpriseId}/transport-tasks`, { signal, params: { side, offset, limit } })) });
  const taskCardView: ListCard<z.infer<typeof WaybillTaskSchema>> & { defaultView: "list" } = {
    defaultView: "list",
    title: value => value.segment.title,
    subtitle: value => `委托版本 v${value.commissionVersion}`,
    status: value => <CardBadge>{modeLabels[value.segment.mode]}</CardBadge>,
    body: value => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={FileText}>关联合同：{value.orderNumber}</CardMetaRow>
          <CardMetaRow icon={Truck} muted>{value.cargo.map(line => `${line.title} ${line.quantity} ${transportUnit(line.unit)}`).join("、")}</CardMetaRow>
        </CardMetaList>
      </CardStack>
    ),
    details: value => (
      <CardSection title="承运任务信息">
        <CardFacts items={[
          { label: "任务段", value: value.segment.title },
          { label: "关联合同号", value: value.orderNumber },
          { label: "运输方式", value: modeLabels[value.segment.mode] },
          { label: "委托版本", value: `v${value.commissionVersion}` },
          { label: "受托货物", value: value.cargo.map(line => `${line.title} ${line.quantity} ${transportUnit(line.unit)}`).join("、") },
        ]} />
      </CardSection>
    ),
    actions: (value, afterClose) => writable && (
      <NativeButton variant="secondary" size="sm" disabled={!can("waybills:manage")} onClick={() => afterClose(() => navigate("waybills-edit", { enterpriseId, kind: "waybill", recordId: "new", commissionId: value.commissionId }))}>准备运单</NativeButton>
    ),
  };
  return <MultimodalList<z.infer<typeof WaybillTaskSchema>> query={query} queryKey={key} rowKey="commissionId" caption="已接受的承运任务" cardView={taskCardView}
    controls={<Segmented aria-label="任务来源" value={side} options={[{ value: "supplier", label: "其他企业委托" }, { value: "owner", label: "本方组织执行" }]} onChange={next => setTaskPage({ side: next as typeof side, offset: 0, limit })} />}
    pagination={{ offset, limit, onChange: (next, size) => setTaskPage({ side, offset: next, limit: size }) }} columns={[
      { title: "承运任务", key: "task", ...columnRole.primary(220), render: (_, value) => <DataTableText primary={value.segment.title} secondary={`委托版本 v${value.commissionVersion}`} /> },
      { title: "关联合同号", key: "order", ...columnRole.code(156), render: (_, value) => <ShortCode value={value.orderNumber} /> },
      { title: "运输方式", key: "mode", ...columnRole.compact(88), render: (_, value) => modeLabels[value.segment.mode] },
      { title: "受托货物", key: "cargo", ...columnRole.text(200), render: (_, value) => value.cargo.map(line => `${line.title} ${line.quantity} ${transportUnit(line.unit)}`).join("、") },
      { title: "发运时窗", key: "departureWindow", ...columnRole.dateTime(148), render: (_, value) => <DataTableText primary={shortAt(value.segment.departureFrom)} secondary={"至 " + shortAt(value.segment.departureUntil)} /> },
      { title: "最迟到达", key: "arrivalUntil", ...columnRole.dateTime(144), render: (_, value) => shortAt(value.segment.arrivalUntil) },
      { title: "批次", key: "flows", ...columnRole.compact(74), render: (_, value) => value.flows.length },
      { title: "委托编号", key: "commission", ...columnRole.code(144), render: (_, value) => <ShortCode value={value.commissionId} /> },
      { title: "操作", ...columnRole.actions(168), render: (_, value) => !writable ? "仅查看" : <RowActions>
        <RowAction disabled={!can("waybills:manage")} onClick={() => navigate("waybills-edit", { enterpriseId, kind: "waybill", recordId: "new", commissionId: value.commissionId })}>准备运单</RowAction>
        {value.segment.mode === "rail" && <RowAction disabled={!can("waybills:manage")} onClick={() => navigate("railway-request-from-commission", { enterpriseId, commissionId: value.commissionId })}>铁路请车</RowAction>}
      </RowActions> },
    ]} />;
}
function EnterpriseWaybills({ direct }: { direct?: string } = {}) {
  const { params, navigate } = useWaybillsNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest();
  // 深链保留业务类别，搜索、日期和页码只在当前登录范围内按类别记忆。
  const view = params.listView === "tasks" ? "tasks" : Object.prototype.hasOwnProperty.call(waybillKinds, params.listView)
    ? params.listView as WaybillRecordKind : "waybill";
  const [filters, setFilters] = useMultimodalListState(queryKey, "transport-execution:" + enterpriseId + ":" + view, { offset: 0, limit: 20,
    search: "", mode: undefined as string | undefined, state: undefined as string | undefined });
  const { allowed } = useDispatchAccess(enterpriseId);
  const { mode, state, search, offset, limit } = filters;
  const [range, setRange] = useMultimodalListState<{ from?: string; until?: string }>(queryKey, "execution-period:" + enterpriseId + ":" + view, {});
  const key = [...queryKey, "waybill-records", enterpriseId, view, filters, range], query = useQuery({ queryKey: key, meta: { liveRefresh: false }, enabled: view !== "tasks", queryFn: async ({ signal }) =>
    WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, { signal, params: { kind: view, state, ...range, ...(view === "waybill" ? { summary: "dispatch" } : {}), ...(view === "capacity" ? {} : { mode, search: search || undefined }), offset, limit } })) });

  const summaries = new Map(query.data?.dispatch?.map(item => [item.waybillId, item]));
  const summary = (bill: Waybill) => {
    const item = summaries.get(bill.id);
    return item?.revision === bill.revision && item.segmentId === bill.segmentId ? item : undefined;
  };
  const status = (row: WaybillRecord) => executionStatus(row.value.state, row.kind === "waybill" ? summary(row.value)?.arrivalRoute : undefined);
  const contract = (bill: Waybill) => {
    const kind = summary(bill)?.contractMode;
    return kind === "SINGLE_LEAD" ? "主合同" : kind === "MULTI_DIRECT" ? "本段合同" : "关联合同";
  };
  const route = (bill: Waybill) => summary(bill)?.segmentTitle ?? <>运输段 <ShortCode value={bill.segmentId} /></>;
  const operator = (bill: Waybill) => summary(bill)?.operatorName ?? <ShortCode value={bill.operatorEnterpriseId} />;

  const openDetail = (record: WaybillRecord) => record.kind === "booking" && record.value.railwayRequest
    ? navigate("railway-request-detail", { enterpriseId, bookingId: record.value.id })
    : navigate("waybills-detail", { enterpriseId, kind: record.kind, recordId: record.value.id });

  const cardView: ListCard<WaybillRecord> & { defaultView: "list"; preferCardsOnPhone: boolean } = {
    preferCardsOnPhone: true,
    defaultView: "list",
    kind: "catalog",
    title: row => "number" in row.value ? row.value.number : row.kind === "booking" ? row.value.railwayRequest?.number ?? row.value.requestedSchedule?.code ?? "班期申请"
      : row.value.unit === "exclusive" ? "独占容量" : `${row.value.quantity} ${transportUnit(row.value.unit)}`,
    subtitle: row => row.kind === "waybill" ? `${modeLabels[row.value.mode]}运单` : row.kind === "trip" ? `${modeLabels[row.value.assignment.mode]}趟次` : waybillKinds[row.kind],
    status: row => <>
          <StatusPill tone={waybillStateTone(row.value.state)}>{status(row)}</StatusPill>
      {row.kind === "waybill" || row.kind === "document" ? <CardBadge>{modeLabels[row.value.mode]}</CardBadge> : row.kind === "trip" ? <CardBadge>{modeLabels[row.value.assignment.mode]}</CardBadge> : null}
    </>,
    body: row => row.kind === "waybill" ? (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={FileText}>{contract(row.value)}：{row.value.orderNumber}</CardMetaRow>
          <CardMetaRow icon={Truck}>{route(row.value)}</CardMetaRow>
          <CardMetaRow icon={Package} muted>{row.value.cargo.map(line => `${line.title} ${line.quantity} ${transportUnit(line.unit)}`).join("、")}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="更新时间" value={shortAt(row.value.updatedAt)} />
      </CardStack>
    ) : row.kind === "trip" ? (
      <CardStack>
        <CardScheduleStrip fromLabel="计划发运" fromValue={shortAt(row.value.departureAt)} toLabel="计划到达" toValue={shortAt(row.value.arrivalAt)} />
        <CardDividerRow label="更新时间" value={shortAt(row.value.updatedAt)} />
      </CardStack>
    ) : row.kind === "capacity" ? (
      <CardStack>
        <CardScheduleStrip fromLabel="占用开始" fromValue={shortAt(row.value.from)} toLabel="占用结束" toValue={shortAt(row.value.until)} />
        <CardDividerRow label="更新时间" value={shortAt(row.value.updatedAt)} />
      </CardStack>
    ) : row.kind === "document" ? (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={FileText}>签发方：{row.value.issuer}</CardMetaRow>
          <CardMetaRow icon={Truck} muted>运输方式：{modeLabels[row.value.mode]}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="更新时间" value={shortAt(row.value.updatedAt)} />
      </CardStack>
    ) : (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={FileText}>联系人：{row.value.contactName}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="更新时间" value={shortAt(row.value.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title={waybillKinds[row.kind]}>
        <CardFacts items={[
          { label: "编号", value: "number" in row.value ? row.value.number : row.value.id },
          ...(row.kind === "waybill" ? [{ label: contract(row.value), value: row.value.orderNumber }, { label: "运输段", value: route(row.value) },
            { label: "执行企业", value: operator(row.value) }, { label: "趟次编号", value: row.value.tripId ?? "未分派" },
            { label: "运输方式", value: modeLabels[row.value.mode] }, { label: "实际发运", value: shortAt(row.value.departedAt, "未登记") },
            { label: "实际到达", value: shortAt(row.value.arrivedAt, "未登记") }] : []),
          ...(row.kind === "trip" ? [{ label: "运输方式", value: modeLabels[row.value.assignment.mode] }, { label: "计划发运", value: shortAt(row.value.departureAt) }, { label: "计划到达", value: shortAt(row.value.arrivalAt) }] : []),
          ...(row.kind === "capacity" ? [{ label: "占用开始", value: shortAt(row.value.from) }, { label: "占用结束", value: shortAt(row.value.until) }] : []),
          ...(row.kind === "document" ? [{ label: "签发方", value: row.value.issuer }, { label: "运输方式", value: modeLabels[row.value.mode] }] : []),
          ...(row.kind === "booking" ? [
            { label: "联系人", value: row.value.contactName },
            { label: "申请量", value: row.value.requested.map(x => x.quantity + " " + transportUnit(x.unit)).join("、") },
            { label: "企业可供", value: row.value.offer?.capacities.map(x => x.quantity + " " + transportUnit(x.unit)).join("、") ?? "暂无提议" },
            { label: "承运回执", value: bookingResult(row.value) },
          ] : []),
        { label: "状态", value: status(row) },
          { label: "更新时间", value: shortAt(row.value.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => openDetail(row))}>{allowed ? "查看办理" : "查看详情"}</NativeButton>
    ),
  };

  return <CorePage title="运单与调度"
    view={<Tabs className="uxd-section-tabs" activeKey={view} items={Object.entries({ ...waybillKinds, tasks: "承运任务" }).map(([key, label]) => ({ key, label }))} onChange={next => navigate("waybills-view", { enterpriseId, listView: next })} />}
    actions={[
      ...(direct || allowed ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("waybills") }]),
      ...(allowed && view === "waybill" ? [{ id: "event-drafts", kind: "navigate" as const, label: "本人物流材料", to: destination("transport-event-drafts", { enterpriseId }) }] : []),
      { id: "railway-requests", kind: "navigate", label: "铁路请车", to: destination("railway-requests", { enterpriseId }) },
      ...(allowed && view === "trip" ? [{ id: "trip", kind: "navigate" as const, label: "新建趟次", permissions: permit("waybills:manage"), to: destination("waybills-edit", { enterpriseId, kind: "trip", recordId: "new", commissionId: "none" }) }] : []),
      ...(allowed && view === "document" ? [{ id: "document", kind: "navigate" as const, label: "登记承运原单", permissions: permit("waybills:execute"), to: destination("waybills-edit", { enterpriseId, kind: "document", recordId: "new", commissionId: "none" }) }] : []),
    ]}>
    {view === "tasks" ? <TaskList enterpriseId={enterpriseId} writable={allowed} /> : <MultimodalList<WaybillRecord> key={view} query={query} queryKey={key} rowKey={record => record.value.id}
      caption={waybillKinds[view]} cardView={cardView}
      initiallyHidden={view === "waybill" ? ["trip", "content", "milestones"] : undefined}
      controls={<>{view !== "capacity" && <><ListFilterItem kind="search" active={Boolean(search)}><AppliedListSearch key={view} label={waybillKinds[view] + "编号查询"} value={search} placeholder={({ waybill: "运单号、合同号或承运原单号", trip: "趟次号", document: "承运原单号", booking: "班次编号或联系人" })[view]}
        onApply={search => setFilters({ ...filters, search, offset: 0 })} /></ListFilterItem>
        <ListFilterItem label="运输方式" width="field" active={Boolean(mode)} priority>
          <Segmented block aria-label="运输方式" value={mode ?? "all"} options={options({ all: "全部", ...modeLabels })}
            onChange={next => setFilters({ ...filters, mode: next === "all" ? undefined : String(next), offset: 0 })} />
        </ListFilterItem></>}
        {view !== "document" && <ListFilterItem label="业务状态" active={Boolean(state)}><Select value={state} aria-label="业务状态" placeholder="全部状态" allowClear
          options={options(Object.fromEntries((view === "waybill" ? ["draft", "planned", "loaded", "departed", "arrived", "handover", "completed", "cancelled"]
            : view === "trip" ? ["draft", "scheduled", "departed", "arrived", "completed", "cancelled"]
            : view === "capacity" ? ["reserved", "occupied", "released"] : ["submitted", "offered", "accepted", "pending_external", "unknown", "confirmed", "rejected", "cancel_requested", "cancelled", "allocated"])
            .map(key => [key, waybillStates[key]]).filter(([, label]) => Boolean(label))))}
          onChange={state => setFilters({ ...filters, state, offset: 0 })} /></ListFilterItem>}
        <ListFilterItem label="更新日期" width="dateRange" collapsed={view !== "capacity"} active={Boolean(range.from)}><DatePicker.RangePicker
          placeholder={["更新开始日期", "更新截止日期"]} value={range.from && range.until ? [dayjs(range.from), dayjs(range.until).subtract(1, "day")] : null}
          onChange={dates => { setFilters({ ...filters, offset: 0 }); setRange(dates?.[0] && dates?.[1]
            ? { from: dates[0].startOf("day").toISOString(), until: dates[1].startOf("day").add(1, "day").toISOString() } : {}); }} /></ListFilterItem>
        {(search || mode || state || range.from || range.until) && <Button data-list-filter-reset="" onClick={() => {
          setFilters({ offset: 0, limit, search: "", mode: undefined, state: undefined }); setRange({});
        }}>清除筛选</Button>}
      </>}
      pagination={{ offset, limit, onChange: (next, size) => setFilters({ ...filters, offset: next, limit: size }) }} columns={[
        { title: ({ waybill: "运单号 / 合同号", trip: "趟次号", capacity: "占用量 / 编号", document: "原单号", booking: "班次编号" })[view], key: "record", ...columnRole.primary(188),
          render: (_, row) => row.kind === "waybill"
            ? <DataTableText primary={row.value.number} secondary={<>{contract(row.value)} <ShortCode value={row.value.orderNumber} /></>} />
            : row.kind === "capacity"
            ? <DataTableText primary={row.value.unit === "exclusive" ? "独占" : row.value.quantity + " " + transportUnit(row.value.unit)}
              secondary={<ShortCode value={row.value.id} />} />
            : <TabularText>{"number" in row.value ? row.value.number : row.kind === "booking" ? row.value.railwayRequest?.number ?? row.value.requestedSchedule?.code ?? "未指定班次"
            : "—"}</TabularText> },
        { title: ({ waybill: "运输区间", trip: "计划发运", capacity: "占用开始", document: "签发方", booking: "联系人" })[view], key: "relation", ...(view === "trip" || view === "capacity" ? columnRole.dateTime(148) : columnRole.text(148)),
          render: (_, row) => row.kind === "waybill" ? route(row.value) : row.kind === "trip" ? <TabularText>{shortAt(row.value.departureAt)}</TabularText>
            : row.kind === "capacity" ? <TabularText>{shortAt(row.value.from)}</TabularText> : row.kind === "document" ? row.value.issuer : row.value.contactName },
        { title: view === "capacity" ? "占用结束" : view === "trip" ? "计划到达" : view === "booking" ? "申请编号" : "运输方式", key: "transport", ...(view === "capacity" || view === "trip" ? columnRole.dateTime(148) : view === "booking" ? columnRole.code(148) : columnRole.compact(88)),
          render: (_, row) => row.kind === "trip" ? <TabularText>{shortAt(row.value.arrivalAt)}</TabularText> : row.kind === "capacity" ? <TabularText>{shortAt(row.value.until)}</TabularText>
            : row.kind === "booking" ? <ShortCode value={row.value.id} /> : modeLabels[row.value.mode] },
        ...(view === "capacity" ? [
          { title: "资源 / 版本", key: "resource", ...columnRole.code(138), render: (_: unknown, row: WaybillRecord) => row.kind === "capacity" && <DataTableText primary={<ShortCode value={row.value.target.id} />} secondary={"v" + row.value.target.version} /> },
          { title: "关联趟次", key: "trip", ...columnRole.code(138), render: (_: unknown, row: WaybillRecord) => row.kind === "capacity" && (row.value.tripId ? <ShortCode value={row.value.tripId} /> : "—") },
        ] : []),
        ...(view === "waybill" ? [
          { title: "执行企业 / 趟次", key: "execution", ...columnRole.text(156), render: (_: unknown, row: WaybillRecord) => row.kind === "waybill" &&
            <DataTableText primary={operator(row.value)} secondary={<ShortCode value={row.value.tripId} empty="未分派" />} /> },
          { title: "运输段 / 装载时间", key: "trip", ...columnRole.text(148), render: (_: unknown, row: WaybillRecord) => row.kind === "waybill" &&
            <DataTableText primary={<ShortCode value={row.value.segmentId} />} secondary={shortAt(row.value.loadedAt, "无装载记录")} /> },
          { title: "最近作业", key: "lastEvent", ...columnRole.text(146), render: (_: unknown, row: WaybillRecord) => {
            if (row.kind !== "waybill") return null;
            const last = lastWork(row.value);
            return last ? <DataTableText primary={last.label} secondary={last.at} /> : "暂无作业";
          } },
        ] : []),
        ...(view === "trip" ? [
          { title: "执行资源", key: "assignment", ...columnRole.text(176), render: (_: unknown, row: WaybillRecord) => {
            if (row.kind !== "trip") return null;
            const info = assignedResource(row.value.assignment);
            return <DataTableText primary={info.label + " " + info.text} secondary={<ShortCode value={info.id} />} />;
          } },
          { title: "起点 / 终点编号", key: "nodes", ...columnRole.text(144), render: (_: unknown, row: WaybillRecord) => row.kind === "trip" &&
            <DataTableText primary={<ShortCode value={row.value.from.id} />} secondary={<ShortCode value={row.value.to.id} />} /> },
          { title: "运输方式", key: "tripMode", ...columnRole.compact(88), render: (_: unknown, row: WaybillRecord) => row.kind === "trip" ? modeLabels[row.value.assignment.mode] : "—" }] : []),
        { title: ({ waybill: "承运货物", trip: "装载 / 释放", capacity: "关联业务", document: "单证类型", booking: "申请运力" })[view],
          key: "content", ...columnRole.text(162), render: (_, row) => {
            if (row.kind === "waybill") return <DataTableText primary={row.value.cargo.map(x => x.title).join("、")}
              secondary={row.value.cargo.map(x => x.quantity + " " + transportUnit(x.unit)).join("、")} />;
            if (row.kind === "trip") return <DataTableText primary={shortAt(row.value.loadFrom)} secondary={shortAt(row.value.releaseUntil)} />;
            if (row.kind === "capacity") return <DataTableText primary={row.value.waybillId ? "运单" : row.value.bookingId ? "班期申请" : row.value.tripId ? "趟次" : "—"}
              secondary={row.value.waybillId || row.value.bookingId ? <ShortCode value={row.value.waybillId ?? row.value.bookingId} /> : undefined} />;
            if (row.kind === "document") return <DataTableText primary={({ road_original: "公路运单", rail_original: "铁路运单", water_original: "水运单", air_master: "航空主单", air_house: "航空分单", related: "关联单证" })[row.value.documentType]} secondary={row.value.allocations.length + " 份运单"} />;
            return row.value.requested.map(x => x.quantity + " " + transportUnit(x.unit)).join("、") || "—";
          } },
        ...(view === "booking" ? [
          { title: "企业可供", key: "offered", ...columnRole.text(136), render: (_: unknown, row: WaybillRecord) => row.kind === "booking" &&
            (row.value.offer ? <DataTableText primary={row.value.offer.capacities.map(x => x.quantity + " " + transportUnit(x.unit)).join("、")}
              secondary={row.value.offer.schedule.code + " · v" + row.value.offer.version} /> : "暂无提议") },
          { title: "客户决定", key: "decision", ...columnRole.text(142), render: (_: unknown, row: WaybillRecord) => row.kind === "booking" &&
            (row.value.customerDecision ? <DataTableText primary={row.value.customerDecision.decision === "accept" ? "接受" : "拒绝"}
              secondary={shortAt(row.value.customerDecision.decidedAt)} /> : "暂无记录") },
          { title: "承运回执", key: "carrier", ...columnRole.text(156), render: (_: unknown, row: WaybillRecord) => row.kind === "booking" &&
            <DataTableText primary={bookingResult(row.value)} secondary={row.value.observations.at(-1)?.reference} /> },
          { title: "转配运单", key: "allocated", ...columnRole.code(144), render: (_: unknown, row: WaybillRecord) => row.kind === "booking" &&
            <ShortCode value={row.value.linkedWaybillId} empty={row.value.state === "allocated" ? "待核实" : "—"} /> },
        ] : []),
        { title: ({ waybill: "实际发运 / 到达", trip: "实际发运 / 到达", capacity: "释放时间", document: "签发时间", booking: "申请班期起讫" })[view],
          key: "milestones", ...columnRole.dateTime(154), render: (_, row) => {
            if (row.kind === "waybill") return <DataTableText primary={shortAt(row.value.departedAt, "未发运")} secondary={shortAt(row.value.arrivedAt, "未到达")} />;
            if (row.kind === "trip") return <DataTableText primary={shortAt(row.value.actualDepartureAt, "未发运")} secondary={shortAt(row.value.actualArrivalAt, "未到达")} />;
            if (row.kind === "document") return shortAt(row.value.issuedAt);
            if (row.kind === "capacity") return shortAt(row.value.releasedAt, row.value.state === "released" ? "时间待核实" : "未释放");
            return row.value.requestedSchedule ? <DataTableText primary={shortAt(row.value.requestedSchedule.departureAt)} secondary={shortAt(row.value.requestedSchedule.arrivalAt)} /> : "未指定班次";
          } },
        { title: "状态", key: "state", ...columnRole.status(112), render: (_, record) => <StatusPill tone={waybillStateTone(record.value.state)}>
        {status(record)}</StatusPill> },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, record) => <RowActions><RowAction onClick={() => openDetail(record)}>{allowed ? "查看办理" : "查看详情"}</RowAction></RowActions> },
      ]} />}
  </CorePage>;
}
export function waybillsPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "waybills", path: "/waybills", title: "运单与调度", menu: { order: 7 }, permissions: permit("waybills:read"), component: WaybillsHome },
    { id: "waybills-enterprise", path: "/waybills/enterprises/:enterpriseId", title: "企业运输执行", parent: "waybills", permissions: permit("waybills:read"), component: EnterpriseWaybills },
    { id: "waybills-view", path: "/waybills/enterprises/:enterpriseId/views/:listView/records", title: "运单与调度", parent: "waybills", permissions: permit("waybills:read"), component: EnterpriseWaybills },
    { id: "waybills-booking-waybill", path: "/waybills/enterprises/:enterpriseId/bookings/:sourceBookingId/waybill/:recordId", title: "班期关联运单", parent: "waybills", permissions: permit("waybills:read"), component: WaybillDetailPage },
    { id: "waybills-capacity-source", path: "/waybills/enterprises/:enterpriseId/reservations/:sourceCapacityId/:kind/:recordId", title: "占用来源", parent: "waybills", permissions: permit("waybills:read"), component: WaybillDetailPage },
    { id: "waybills-linked-trip", path: "/waybills/enterprises/:enterpriseId/waybills/:sourceWaybillId/trips/:recordId", title: "关联趟次", parent: "waybills", permissions: permit("waybills:read"), component: WaybillDetailPage },
    { id: "waybills-detail", path: "/waybills/enterprises/:enterpriseId/:kind/:recordId", title: "运输执行办理", parent: "waybills", permissions: permit("waybills:read"), component: WaybillDetailPage },
    { id: "waybills-edit", path: "/waybills/enterprises/:enterpriseId/edit/:kind/:recordId/:commissionId", title: "准备运输资料", parent: "waybills", permissions: permit("waybills:read"), component: WaybillEditorPage },
    { id: "waybills-from-receiving", path: "/waybills/enterprises/:enterpriseId/from-receiving/:receivingKind/:receivingId", title: "从原实收准备下段运单", parent: "waybills",
      permissions: [...permit("handovers:read"), ...permit("waybills:read"), ...permit("waybills:manage")], component: WaybillEditorPage },
    { id: "waybills-project-batch-edit", path: "/waybills/enterprises/:enterpriseId/projects/:projectId/contracts/:orderId/plans/:planId/versions/:sourceVersion/segments/:segmentId/flows/:sourceFlowId", title: "按计划批次准备运单", parent: "waybills", permissions: [...permit("waybills:read"), ...permit("waybills:manage"), ...permit("plans:read")], component: WaybillEditorPage },
    { id: "waybills-project-edit", path: "/waybills/enterprises/:enterpriseId/project-contract/:orderId/:planId/:segmentId/edit", title: "准备本合同运单", parent: "waybills", permissions: permit("waybills:read"), component: WaybillEditorPage },
    { id: "waybills-reverse-commission-edit", path: "/waybills/enterprises/:enterpriseId/reverse-plan/:reversePlanId/:segmentId/commissions/:commissionId/edit", title: "准备逆向受托运单", parent: "waybills", permissions: permit("waybills:read"), component: WaybillEditorPage },
    { id: "waybills-reverse-edit", path: "/waybills/enterprises/:enterpriseId/reverse-plan/:reversePlanId/:segmentId/edit", title: "准备逆向运单", parent: "waybills", permissions: permit("waybills:read"), component: WaybillEditorPage },
    { id: "railway-requests", path: "/waybills/enterprises/:enterpriseId/railway-requests", title: "铁路请车", parent: "waybills", permissions: permit("waybills:read"), component: RailwayRequestsPage },
    { id: "railway-document-create", path: "/waybills/enterprises/:enterpriseId/railway-requests/:bookingId/waybills/:waybillId/document", title: "登记本运单铁路货票", parent: "waybills",
      permissions: [...permit("waybills:read"), ...permit("waybills:execute")], component: WaybillEditorPage },
    { id: "railway-request-detail", path: "/waybills/enterprises/:enterpriseId/railway-requests/:bookingId", title: "原铁路请车办理", parent: "waybills", permissions: permit("waybills:read"), component: RailwayRequestDetailPage },
    { id: "railway-request-from-commission", path: "/waybills/enterprises/:enterpriseId/railway-requests/from-commission/:commissionId", title: "建立原铁路请车", parent: "waybills", permissions: permit("waybills:read"), component: RailwayRequestCreatePage },
    { id: "railway-request-from-contract", path: "/waybills/enterprises/:enterpriseId/railway-requests/from-contract/:orderId/:planId/:segmentId", title: "建立本合同铁路请车", parent: "waybills", permissions: permit("waybills:read"), component: RailwayRequestCreatePage },
    { id: "railway-request-from-reverse", path: "/waybills/enterprises/:enterpriseId/railway-requests/from-reverse/:reversePlanId/:segmentId", title: "建立原逆向铁路请车", parent: "waybills", permissions: permit("waybills:read"), component: RailwayRequestCreatePage },
    { id: "railway-request-from-reverse-commission", path: "/waybills/enterprises/:enterpriseId/railway-requests/from-reverse/:reversePlanId/:segmentId/:commissionId", title: "建立原逆向受托请车", parent: "waybills", permissions: permit("waybills:read"), component: RailwayRequestCreatePage },
    { id: "transport-event-drafts", path: "/waybills/enterprises/:enterpriseId/event-drafts", title: "本人物流材料", parent: "waybills", permissions: permit("waybills:read"), component: TransportEventDraftsPage },
    { id: "transport-event-draft-create", path: "/waybills/enterprises/:enterpriseId/event-drafts/create/:waybillId/:eventKind", title: "准备物流材料", parent: "waybills", permissions: permit("waybills:read"), component: TransportEventDraftEditorPage },
    { id: "transport-event-draft-edit", path: "/waybills/enterprises/:enterpriseId/event-drafts/:draftId/edit", title: "编辑物流材料", parent: "waybills", permissions: permit("waybills:read"), component: TransportEventDraftEditorPage },
    { id: "transport-event-draft-detail", path: "/waybills/enterprises/:enterpriseId/event-drafts/:draftId", title: "核对物流材料", parent: "waybills", permissions: permit("waybills:read"), component: TransportEventDraftDetailPage }
  ];
}

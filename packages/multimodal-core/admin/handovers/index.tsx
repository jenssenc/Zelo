/** 交接和场站普通后台页贡献。中心注册公共路由/菜单；经营字段仅供operator，不参与客户展示。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Warehouse } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { EnterpriseEntry, EnterprisePickerList, useMultimodalListState } from "../transport-resources/shared";
import { Alert, Button, CorePage, DataTableText, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardFacts, CardSection, ListFilterItem, SearchField, Select, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { Id } from "../../src/enterprise-contracts";
import { HandoverSchema, PickupHandoverSchema, QualitySchema, HandoversPage, HandoversQuery, type HandoverRecord, type HandoverRecordKind } from "../../src/handovers/contracts";
import { StationSchema, StationStaySchema, StationTaskSchema } from "../../src/handovers/station-contracts";
import { HandoverDetailPage } from "./detail";
import { HandoverEditorPage } from "./editor";
import { DirectTransferLoadPage, DirectTransferSourcePage } from "./direct-transfer";
import { PickupHandoverSuccessorsPage } from "./pickup-successors";
import { destination, kinds, permit, recordTitle, states, useHandoverNavigation } from "./shared";
import { executionLabel } from "./project-selection";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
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

function handoverStateTone(state: string) {
  if (["confirmed", "active", "completed", "passed", "closed", "released"].includes(state)) return "success" as const;
  if (["draft", "submitted", "pending", "in_progress", "stored", "needs_review"].includes(state)) return "warning" as const;
  if (["disputed", "failed", "rejected", "cancelled", "suspended", "retired"].includes(state)) return "error" as const;
  return "neutral" as const;
}

const kindStates = { pickup_handover: PickupHandoverSchema.shape.state.options, handover: HandoverSchema.shape.state.options, quality: QualitySchema.shape.state.options, station: StationSchema.shape.state.options,
  stay: StationStaySchema.shape.state.options, task: StationTaskSchema.shape.state.options };
type Filters = { orderId: string; waybillId: string; stationId: string };
const emptyFilters: Filters = { orderId: "", waybillId: "", stationId: "" };

function HandoversHomePage() {
  const { can, navigate } = useHandoverNavigation();
  return <EnterpriseEntry pageId="handovers-enterprise" render={id => <EnterpriseHandovers enterpriseId={id} direct />}>
    <CorePage>{can("enterprise:read") ? <EnterprisePickerList
    actions={row => <RowAction onClick={() => navigate("handovers-enterprise", { enterpriseId: row.id })}>查看交接与场站</RowAction>}
    cardActions={(row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("handovers-enterprise", { enterpriseId: row.id }))}>查看交接与场站</NativeButton>
    )}
  /> : <Alert type="info" title="缺少企业目录读取权限" />}</CorePage>
  </EnterpriseEntry>;
}
function EnterpriseHandoversPage() {
  const { params } = useHandoverNavigation(), { queryKey } = useCoreRequest();
  return <EnterpriseHandovers key={JSON.stringify([queryKey, params])} enterpriseId={Id.parse(params.enterpriseId)} />;
}
function EnterpriseHandovers({ enterpriseId, direct }: { enterpriseId: string; direct?: boolean }) {
  const { request, queryKey } = useCoreRequest(), { navigate } = useHandoverNavigation(), [kind, setKind] = useMultimodalListState<HandoverRecordKind>([...queryKey, enterpriseId], "handover-tab", "handover");
  const scope = [...queryKey, enterpriseId, kind];
  const [offset, setOffset] = useMultimodalListState(scope, "offset", 0), [limit, setLimit] = useMultimodalListState(scope, "limit", 20);
  const [storedState, storeState] = useMultimodalListState<string | null>(scope, "state", null);
  const state = storedState ?? undefined, setState = (value?: string) => storeState(value ?? null);
  const [filters, setFilters] = useMultimodalListState(scope, "filters", emptyFilters), [draft, setInput] = useState<Filters>(), input = draft ?? filters, [filterError, setFilterError] = useState<string>();
  const key = [...queryKey, "handover-records", enterpriseId, kind, state, filters, offset, limit];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => HandoversPage.parse(await request(`/enterprises/${enterpriseId}/handovers`, { signal,
    params: { kind, state, orderId: filters.orderId || undefined, waybillId: filters.waybillId || undefined, stationId: filters.stationId || undefined, offset, limit } })) });
  const applyFilters = () => {
    const next = { orderId: input.orderId.trim(), waybillId: input.waybillId.trim(), stationId: input.stationId.trim() };
    const parsed = HandoversQuery.safeParse({ kind, orderId: next.orderId || undefined, waybillId: next.waybillId || undefined, stationId: next.stationId || undefined, offset: 0, limit });
    if (!parsed.success) { setFilterError("请填写有效的原订单、运单或场站标识；没有筛选条件可留空。"); return; }
    setFilterError(undefined); setFilters(next); setOffset(0);
  };
  const stationCardView: ListCard<HandoverRecord> & { defaultView: "list" } = {
    defaultView: "list",
    kind: kind === "station" ? "location" : "catalog",
    title: record => recordTitle(record),
    subtitle: record => `${kinds[record.kind]} · v${record.value.revision}`,
    status: record => <StatusPill tone={handoverStateTone(record.value.state)}>{states[record.value.state] ?? record.value.state}</StatusPill>,
    body: record => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Warehouse}>{record.value.orderId ? `原订单：${record.value.orderId.slice(0, 8)}…${record.value.orderId.slice(-4)}` : "场站经营配置"}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="更新时间" value={shortAt(record.value.updatedAt)} />
      </CardStack>
    ),
    details: record => (
      <CardSection title={kinds[record.kind]}>
        <CardFacts items={[
          { label: "业务对象", value: recordTitle(record) },
          { label: "记录编号", value: record.value.id },
          { label: "状态", value: states[record.value.state] ?? record.value.state },
          { label: "原订单", value: record.value.orderId ?? "场站经营配置" },
          { label: "修订版本", value: `v${record.value.revision}` },
          { label: "更新时间", value: shortAt(record.value.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (record, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("handovers-detail", { enterpriseId, kind: record.kind, recordId: record.value.id }))}>查看办理</NativeButton>
    ),
  };
  return <CorePage title="交接与场站"
    view={<Tabs activeKey={kind} items={Object.entries(kinds).map(([key, label]) => ({ key, label }))} onChange={next => { setKind(next as HandoverRecordKind); setInput(undefined); setFilterError(undefined); }} />}
    actions={[
      ...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("handovers") }]),
      { id: "new", kind: "navigate", label: `准备${kinds[kind]}`, emphasis: "primary", permissions: permit(kind === "quality" ? "handovers:inspect" : "handovers:manage"), to: destination("handovers-edit", { enterpriseId, kind, recordId: "new" }) }
    ]}>
    {filterError && <Alert type="warning" title={filterError} />}
    <MultimodalList<HandoverRecord> key={kind} query={query} queryKey={key} rowKey={record => `${record.kind}:${record.value.id}`} caption={kinds[kind]} cardView={stationCardView}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      controls={<>
        <ListFilterItem label="状态"><Select aria-label="状态筛选" value={state} allowClear placeholder="全部状态" options={kindStates[kind].map(value => ({ value, label: states[value] }))} onChange={next => { setState(next); setOffset(0); }} /></ListFilterItem>
        {(["orderId", "waybillId", "stationId"] as const).filter(name => kind !== "station" && (name !== "waybillId" || kind === "handover" || kind === "stay") && (name !== "stationId" || kind === "stay" || kind === "task")).map(name =>
          <ListFilterItem key={name} label={{ orderId: "原订单", waybillId: "原运单", stationId: "原场站" }[name]} width="search"><SearchField label={{ orderId: "按原订单筛选", waybillId: "按原运单筛选", stationId: "按原场站筛选" }[name]} value={input[name]} placeholder="填写原业务编号" onValueChange={value => setInput({ ...input, [name]: value })} onSearch={applyFilters} /></ListFilterItem>)}
        {kind !== "station" && <><Button onClick={applyFilters}>查询</Button><Button onClick={() => { setInput(emptyFilters); setFilters(emptyFilters); setState(undefined); setOffset(0); setFilterError(undefined); }}>清除筛选</Button></>}
      </>} columns={[
        { title: "业务对象", key: "record", ...columnRole.primary(200), render: (_, record) => <DataTableText primary={"receiverLegalName" in record.value ? record.value.receiverLegalName : record.kind === "quality" ? record.value.performedBy : recordTitle(record)} secondary={<ShortCode value={record.value.id} />} /> },
        { title: ({ pickup_handover: "首接交接", handover: "交接 / 接收", quality: "检验 / 登记", station: "联系人", stay: "进场 / 离场", task: "计划作业时间" })[kind],
          key: "handling", ...columnRole.dateTime(148), render: (_, row) => {
            if (row.kind === "station") return row.value.contact;
            if (row.kind === "quality") return <DataTableText primary={shortAt(row.value.performedAt)} secondary={shortAt(row.value.recordedAt, "未登记")} />;
            if ("receiverLegalName" in row.value) return <DataTableText primary={shortAt(row.value.occurredAt)} secondary={shortAt(row.value.receivedAt, "未接收")} />;
            if (row.kind === "stay") return <DataTableText primary={shortAt(row.value.receivedAt, "未进场")} secondary={shortAt(row.value.releasedAt, "未离场")} />;
            return <DataTableText primary={shortAt(row.value.from)} secondary={shortAt(row.value.until)} />;
          } },
        { title: ({ pickup_handover: "货项 / 差异", handover: "货项 / 差异", quality: "检验与隔离", station: "仓储容量", stay: "预约时段", task: "作业安排" })[kind],
          key: "progress", ...columnRole.text(156), render: (_, row) => {
            if ("receiverLegalName" in row.value) return <DataTableText primary={row.value.lines.length + " 项交接"} secondary={row.value.accepted.length
              ? row.value.accepted.filter(x => x.difference !== "none").length + " 项差异" : "待核实数量"} />;
            if (row.kind === "quality") return <DataTableText primary={row.value.observations.length + " 项观察"} secondary={({ not_evaluated: "未评估", not_required: "无需隔离", logical_hold: "隔离中", released_after_recheck: "复检放行" })[row.value.isolation]} />;
            if (row.kind === "station") return row.value.storage.map(x => x.quantity + " " + ({ tonne: "吨", m3: "立方米", teu: "标准箱" })[x.unit]).join("、");
            if (row.kind === "stay") return <DataTableText primary={shortAt(row.value.from)} secondary={shortAt(row.value.until)} />;
            return <DataTableText primary={row.value.assignedUserIds.length + " 人 · " + row.value.equipment.length + " 台设备"}
              secondary={"优先级 " + row.value.priority + (row.value.scheduleStatus === "overrun" ? " · 超时" : "")} />;
          } },
        { title: "状态", key: "state", ...columnRole.status(108), render: (_, record) => <StatusPill tone={handoverStateTone(record.value.state)}>{states[record.value.state] ?? record.value.state}</StatusPill> },
        { title: "原订单", key: "order", ...columnRole.code(148), render: (_, record) => record.value.orderId ? <ShortCode value={record.value.orderId} /> : "场站经营配置" },
        { title: "项目接收执行", key: "project", ...columnRole.text(176), render: (_, record) => {
          const transfer = "projectTransfer" in record.value ? record.value.projectTransfer : undefined;
          return transfer ? <DataTableText primary={<ShortCode value={transfer.receiver.projectId} />} secondary={`v${transfer.receiver.planVersion} · ${executionLabel(transfer.receiver)}`} /> : "—";
        } },
        { title: "当前企业关系", key: "role", ...columnRole.compact(128), render: (_, record) => [record.value.enterpriseId === enterpriseId ? "原合同企业" : "", record.value.operatorEnterpriseId === enterpriseId ? record.kind === "handover" ? "交出方" : "原办理方" : "", (record.kind === "handover" || record.kind === "pickup_handover") && record.value.receiverEnterpriseId === enterpriseId ? "接收方" : ""].filter(Boolean).join("、") || "—" },
        { title: "版本", key: "revision", ...columnRole.compact(68), render: (_, record) => <TabularText>v{record.value.revision}</TabularText> },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, record) => <RowActions><RowAction disabled={query.isFetching || Boolean(query.error)} onClick={() => navigate("handovers-detail", { enterpriseId, kind: record.kind, recordId: record.value.id })}>查看办理</RowAction></RowActions> },
      ]} />
  </CorePage>;
}
export function handoverPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "handovers", path: "/handovers", title: "交接与场站", permissions: permit("handovers:read"), component: HandoversHomePage },
    { id: "handovers-enterprise", path: "/handovers/enterprises/:enterpriseId", title: "企业交接与场站", parent: "handovers", permissions: permit("handovers:read"), component: EnterpriseHandoversPage },
    { id: "direct-transfer-source", path: "/handovers/enterprises/:enterpriseId/direct-source/:recordId", title: "直接过驳交出", parent: "handovers",
      permissions: [...permit("handovers:read"), ...permit("handovers:manage")], component: DirectTransferSourcePage },
    { id: "direct-transfer-source-edit", path: "/handovers/enterprises/:enterpriseId/direct-source/:recordId/:handoverId", title: "修改过驳交出", parent: "handovers",
      permissions: [...permit("handovers:read"), ...permit("handovers:manage")], component: DirectTransferSourcePage },
    { id: "direct-transfer-load", path: "/handovers/enterprises/:enterpriseId/direct-load/:recordId", title: "直接过驳实收与装载", parent: "handovers",
      permissions: [...permit("handovers:read"), ...permit("handovers:confirm"), ...permit("waybills:read"), ...permit("waybills:manage"), ...permit("waybills:execute")], component: DirectTransferLoadPage },
    { id: "handovers-pickup-successors", path: "/handovers/enterprises/:enterpriseId/pickup-successors/:sourceId", title: "本方保管货物后继交出", parent: "handovers", permissions: permit("handovers:read"), component: PickupHandoverSuccessorsPage },
    { id: "handovers-detail", path: "/handovers/enterprises/:enterpriseId/:kind/:recordId", title: "交接与场站办理", parent: "handovers", permissions: permit("handovers:read"), component: HandoverDetailPage },
    { id: "handovers-edit", path: "/handovers/enterprises/:enterpriseId/edit/:kind/:recordId", title: "准备交接与场站资料", parent: "handovers", permissions: permit("handovers:read"), component: HandoverEditorPage },
    { id: "handovers-prepare", path: "/handovers/enterprises/:enterpriseId/prepare/:kind/:sourceId", title: "沿原资料准备草稿", parent: "handovers", permissions: permit("handovers:read"), component: HandoverEditorPage }
  ];
}

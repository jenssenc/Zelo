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
import { createLabels, destination, handoverProgress, handoverRole, handoverStatus, kinds, permit, recordTitle, states, useHandoverNavigation } from "./shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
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
  if (["confirmed", "active", "completed", "recorded", "received", "released"].includes(state)) return "success" as const;
  if (["submitted", "correction_requested", "reserved", "scheduled", "accepted", "running", "paused"].includes(state)) return "warning" as const;
  if (["rejected", "suspended", "reversed"].includes(state)) return "error" as const;
  return "neutral" as const;
}

function primaryName(record: HandoverRecord) {
  if ("receiverLegalName" in record.value) return record.value.receiverLegalName;
  return record.kind === "quality" ? record.value.performedBy : recordTitle(record);
}
function handlingTimes(record: HandoverRecord): [string, string] {
  if (record.kind === "station") return [record.value.contact, `${record.value.windows.length} 个经营时段`];
  if (record.kind === "quality") return [shortAt(record.value.performedAt), shortAt(record.value.recordedAt, "未登记")];
  if (record.kind === "stay") return [shortAt(record.value.receivedAt, "未进场"), shortAt(record.value.releasedAt, "未离场")];
  if (record.kind === "task") return [shortAt(record.value.from), shortAt(record.value.until)];
  return [shortAt(record.value.occurredAt), shortAt(record.value.receivedAt, "未接收")];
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
  const { allowed, active } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const timeLabel = ({ pickup_handover: "交出 / 接收", handover: "交出 / 接收", quality: "检验 / 登记", station: "联系人 / 经营时段", stay: "进场 / 离场", task: "计划开始 / 结束" })[kind];
  const progressLabel = ({ pickup_handover: "货项 / 差异", handover: "货项 / 差异", quality: "检验与隔离", station: "仓储 / 作业能力", stay: "预留 / 占用", task: "计划 / 已报量" })[kind];
  const [offset, setOffset] = useMultimodalListState(scope, "offset", 0), [limit, setLimit] = useMultimodalListState(scope, "limit", 20);
  const [storedState, storeState] = useMultimodalListState<string | null>(scope, "state", null);
  const state = storedState ?? undefined, setState = (value?: string) => storeState(value ?? null);
  const [filters, setFilters] = useMultimodalListState(scope, "filters", emptyFilters);
  const [draft, setDraft] = useState<{ key: string; input: Filters; error?: string }>();
  const identity = JSON.stringify(scope), current = draft?.key === identity ? draft : undefined;
  const input = current?.input ?? filters, filterError = current?.error;
  const fields = (["orderId", "waybillId", "stationId"] as const).filter(name => kind !== "station"
    && (name !== "waybillId" || kind === "handover" || kind === "stay") && (name !== "stationId" || kind === "stay" || kind === "task"));
  const labels = { orderId: "合同编号", waybillId: "运单标识", stationId: "场站标识" };
  const key = [...queryKey, "handover-records", enterpriseId, kind, state, filters, offset, limit];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => HandoversPage.parse(await request(`/enterprises/${enterpriseId}/handovers`, { signal,
    params: { kind, state, orderId: filters.orderId || undefined, waybillId: filters.waybillId || undefined, stationId: filters.stationId || undefined, offset, limit } })) });
  const applyFilters = () => {
    const next = { ...input, orderId: input.orderId.trim().replace(/^MM-/i, ""), waybillId: input.waybillId.trim(), stationId: input.stationId.trim() };
    const parsed = HandoversQuery.safeParse({ kind, orderId: next.orderId || undefined, waybillId: next.waybillId || undefined, stationId: next.stationId || undefined, offset: 0, limit });
    if (!parsed.success) {
      const invalid = fields.filter(name => next[name] && !Id.safeParse(next[name]).success).map(name => labels[name]);
      setDraft({ key: identity, input, error: `请填写完整的${invalid.join("、")}，当前列表仍按原条件显示。` }); return;
    }
    setDraft(undefined); setFilters(next); setOffset(0);
  };
  const stationCardView: ListCard<HandoverRecord> & { defaultView: "list" } = {
    defaultView: "list",
    kind: kind === "station" ? "location" : "catalog",
    title: primaryName,
    subtitle: record => `${handoverRole(record, enterpriseId)} · ${record.value.id.slice(0, 8)}…${record.value.id.slice(-4)}`,
    status: record => <StatusPill tone={handoverStateTone(record.value.state)}>{handoverStatus(record, enterpriseId)}</StatusPill>,
    body: record => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Warehouse}>{handoverProgress(record).join(" · ")}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label={timeLabel} value={handlingTimes(record).join(" / ")} />
      </CardStack>
    ),
    details: record => (
      <CardSection title={kinds[record.kind]}>
        <CardFacts items={[
          { label: kinds[record.kind], value: primaryName(record) },
          { label: "记录编号", value: record.value.id },
          { label: "状态", value: handoverStatus(record, enterpriseId) },
          { label: "本方角色", value: handoverRole(record, enterpriseId) },
          { label: progressLabel, value: handoverProgress(record).join(" · ") },
          { label: timeLabel, value: handlingTimes(record).join(" / ") },
          record.kind === "station" ? { label: "公共节点", value: record.value.node.id } : { label: "合同编号", value: `MM-${record.value.orderId}` },
          { label: "修订版本", value: `v${record.value.revision}` },
          { label: "更新时间", value: shortAt(record.value.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (record, afterClose) => (
      <NativeButton variant="secondary" size="sm" disabled={query.isFetching || Boolean(query.error)} onClick={() => afterClose(() => navigate("handovers-detail", { enterpriseId, kind: record.kind, recordId: record.value.id }))}>详情</NativeButton>
    ),
  };
  return <CorePage title={kinds[kind]}
    view={<Tabs className="uxd-section-tabs" activeKey={kind} items={Object.entries(kinds).map(([key, label]) => ({ key, label }))} onChange={next => { setKind(next as HandoverRecordKind); setDraft(undefined); }} />}
    actions={[
      ...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("handovers") }]),
      ...(allowed && active ? [{ id: "new", kind: "navigate" as const, label: createLabels[kind], emphasis: "primary" as const, permissions: permit(kind === "quality" ? "handovers:inspect" : "handovers:manage"), to: destination("handovers-edit", { enterpriseId, kind, recordId: "new" }) }] : [])
    ]}>
    {filterError && <Alert type="warning" title={filterError} />}
    <MultimodalList<HandoverRecord> key={kind} query={query} queryKey={key} rowKey={record => `${record.kind}:${record.value.id}`} caption={kinds[kind]} cardView={stationCardView}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      controls={<>
        <ListFilterItem label="状态" width="select" priority active={!!state}><Select aria-label="状态筛选" value={state} allowClear placeholder="全部状态" options={kindStates[kind].map(value => ({ value, label: states[value] }))} onChange={next => { setState(next); setOffset(0); }} /></ListFilterItem>
        {fields.map(name => <ListFilterItem key={name} kind={name === "orderId" ? "search" : "filter"} label={labels[name]} width="field" active={!!filters[name]}>
          <SearchField label={labels[name]} value={input[name]} placeholder={`完整${labels[name]}`} onValueChange={value => setDraft({ key: identity, input: { ...input, [name]: value } })} onSearch={applyFilters} />
        </ListFilterItem>)}
        {fields.some(name => input[name] !== filters[name]) && <Button onClick={applyFilters}>查询</Button>}
        {(state || fields.some(name => filters[name] || input[name])) && <Button data-list-filter-reset="" onClick={() => { setDraft(undefined); setFilters(emptyFilters); setState(undefined); setOffset(0); }}>清除筛选</Button>}
      </>} columns={[
        { title: ({ handover: "接收方 / 交接号", pickup_handover: "接收方 / 交出号", quality: "检验人 / 记录号", station: "场站名称 / 编号", stay: "库位 / 预留号", task: "作业 / 任务号" })[kind], key: "record", ...columnRole.primary(194), render: (_, record) => <DataTableText primary={primaryName(record)} secondary={<ShortCode value={record.value.id} />} /> },
        { title: timeLabel, key: "handling", ...columnRole.dateTime(148), render: (_, row) => {
            const [primary, secondary] = handlingTimes(row);
            return <DataTableText primary={primary} secondary={secondary} />;
          } },
        { title: progressLabel, key: "progress", ...columnRole.text(158), render: (_, row) => {
            const [primary, secondary] = handoverProgress(row);
            return <DataTableText primary={primary} secondary={secondary} />;
          } },
        { title: "状态", key: "state", ...columnRole.status(108), render: (_, record) => <StatusPill tone={handoverStateTone(record.value.state)}>{handoverStatus(record, enterpriseId)}</StatusPill> },
        ...(kind === "task" ? [{ title: "人员 / 设备", key: "staffing", ...columnRole.text(142), render: (_: unknown, row: HandoverRecord) => row.kind === "task" && <DataTableText
          primary={`${row.value.assignedUserIds.length} 人 · ${row.value.equipment.length} 台设备`} secondary={`优先级 ${row.value.priority}${row.value.scheduleStatus === "overrun" ? " · 超时" : ""}`} /> }] : []),
        ...(kind === "stay" ? [{ title: "预约时段", key: "reservation", ...columnRole.dateTime(148), render: (_: unknown, row: HandoverRecord) => row.kind === "stay" && <DataTableText
          primary={shortAt(row.value.from)} secondary={shortAt(row.value.until)} /> }] : []),
        { title: kind === "station" ? "公共节点" : "合同编号", key: "order", ...columnRole.code(142), render: (_, record) => <ShortCode value={record.kind === "station" ? record.value.node.id : record.value.orderId} /> },
        ...(["handover", "stay", "task"].includes(kind) ? [{ title: "接收项目 / 执行方式", key: "project", ...columnRole.text(176), render: (_: unknown, record: HandoverRecord) => {
          const transfer = "projectTransfer" in record.value ? record.value.projectTransfer : undefined;
          return transfer ? <DataTableText primary={<ShortCode value={transfer.receiver.projectId} />} secondary={`v${transfer.receiver.planVersion} · ${executionLabel(transfer.receiver)}`} /> : "—";
        } }] : []),
        { title: "本方角色", key: "role", ...columnRole.compact(123), render: (_, record) => handoverRole(record, enterpriseId) },
        { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, record) => <TabularText>{shortAt(record.value.updatedAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(82), render: (_, record) => <RowActions><RowAction disabled={query.isFetching || Boolean(query.error)} onClick={() => navigate("handovers-detail", { enterpriseId, kind: record.kind, recordId: record.value.id })}>详情</RowAction></RowActions> },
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

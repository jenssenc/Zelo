/** 模块级线路与运力入口；由原Core菜单注册，不引入外壳、私有客户端或主题。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Anchor,
  Building2,
  Calendar,
  Clock,
  Compass,
  MapPin,
  Package,
  Plane,
  Ship,
  TrainFront,
  Truck,
  type LucideIcon,
} from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, CorePage, DataTableText, Input, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import type { ColumnType } from "antd/es/table";
import { TransportKind, TransportPage, type RouteLeg, type TransportRecord } from "../../src/transport-resources/contracts";
import { TransportEditorPage } from "./editor";
import { TransportDetailPage } from "./detail";
import {
  AppliedListSearch,
  capacityLabels,
  confirmationLabels,
  destination,
  EnterpriseEntry, EnterprisePickerList,
  kindLabels,
  modeLabels,
  nodeLabels,
  options,
  permit,
  resourceLabels,
  stateLabels,
  TransportStatus,
  unitLabels,
  useTransportNavigation,
} from "./shared";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardPillRow,
  CardScheduleStrip,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  shortDate,
  StatusPill,
  TabularText,
} from "../list-ui";

const modeIcons: Record<keyof typeof modeLabels, LucideIcon> = {
  road: Truck,
  rail: TrainFront,
  water: Ship,
  air: Plane,
};

const controlLabels = { owned: "自有", contracted: "签约采购", reported: "企业申报" } as const;
const movementLabels = { planned: "计划中", delayed: "延误", cancelled: "已取消" } as const;
const dangerousLabels = { not_supported: "不支持危险品", subject_to_verification: "需专项核验", supported: "支持危险品" } as const;

type CapacityItem = { unit: keyof typeof unitLabels; confirmed: string | null; declared: string | null };
function formatCapacities(items: readonly CapacityItem[]): string {
  if (!items.length) return "未登记";
  return items
    .map(item => {
      const value = item.confirmed ?? item.declared;
      return value ? `${value} ${unitLabels[item.unit]}` : unitLabels[item.unit];
    })
    .join(" / ");
}

function summarizeLegs(legs: readonly RouteLeg[]) {
  const modes = [...new Set(legs.map(leg => leg.mode))];
  let km = 0;
  let hasKm = false;
  let minutes = 0;
  let hasMinutes = false;
  for (const leg of legs) {
    if (leg.distanceKm != null) {
      km += Number(leg.distanceKm);
      hasKm = true;
    }
    if (leg.travelMinutes != null) {
      minutes += leg.travelMinutes;
      hasMinutes = true;
    }
  }
  const distanceText = hasKm ? `${Number.isInteger(km) ? km : km.toFixed(1)} km` : null;
  const durationText = hasMinutes ? (minutes >= 60 ? `${(minutes / 60).toFixed(minutes % 60 === 0 ? 0 : 1)} 小时` : `${minutes} 分钟`) : null;
  return { modes, distanceText, durationText };
}

function transportHomeActions() {
  return [
    { id: "nodes", kind: "navigate" as const, label: "公共节点", to: destination("transport-public", { kind: "node" }) },
    { id: "routes", kind: "navigate" as const, label: "参考线路", to: destination("transport-public", { kind: "reference_route" }) },
    { id: "review", kind: "navigate" as const, label: "公开服务审核", permissions: permit("transport-public:review"), to: destination("transport-review", { kind: "service_route" }) }
  ];
}

function TransportHome() {
  const { can, navigate } = useTransportNavigation();
  return <EnterpriseEntry pageId="transport-enterprise" render={id => <TransportList scope="enterprise" kind="service_route" navigate={navigate} direct={id} />}>
    <CorePage actions={transportHomeActions()}>
    {can("enterprise:read") ? <EnterprisePickerList
      actions={row => <RowAction onClick={() => navigate("transport-enterprise", { enterpriseId: row.id, kind: "service_route" })}>查看线路与运力</RowAction>}
      cardActions={(row, afterClose) => (
        <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("transport-enterprise", { enterpriseId: row.id, kind: "service_route" }))}>查看线路与运力</NativeButton>
      )}
    /> : <Alert type="info" title="缺少企业目录读取权限" />}
  </CorePage>
  </EnterpriseEntry>;
}

function TransportListPage({ scope }: { scope: "public" | "enterprise" | "review" }) {
  const { params, navigate } = useTransportNavigation(), parsed = TransportKind.safeParse(params.kind);
  const allowed = scope === "public" ? ["node", "reference_route"] : scope === "enterprise" ? ["service_route", "resource", "schedule"] : ["service_route", "schedule"];
  if (!parsed.success || !allowed.includes(parsed.data)) return <CorePage><Alert type="error" title="资料类型不可用" description="请返回线路与运力入口。" /></CorePage>;
  return <TransportList key={`${scope}:${params.enterpriseId}:${parsed.data}`} scope={scope} kind={parsed.data} navigate={navigate} />;
}

function buildTransportCardView(
  kind: TransportKind,
  navigate: ReturnType<typeof useTransportNavigation>["navigate"],
): ListCard<TransportRecord> & { defaultView: "list" } {
  return {
    defaultView: "list",
    kind: kind === "node" ? "location" : kind === "resource" ? "asset" : "catalog",
    title: row => row.title,
    subtitle: row => {
      const d = row.data;
      if (d.kind === "node") return `${nodeLabels[d.nodeType]} · v${row.revision}`;
      if (d.kind === "resource") return `${resourceLabels[d.resourceType]} · ${d.identifier}`;
      if (d.kind === "schedule") return `${modeLabels[d.mode]} · ${d.code}`;
      return `${d.legs.length} 段联运 · v${row.revision}`;
    },
    status: row => {
      const d = row.data;
      return <>
        <TransportStatus state={row.state} />
        {d.kind === "node" && <CardBadge>{nodeLabels[d.nodeType]}</CardBadge>}
        {d.kind === "resource" && <CardBadge>{controlLabels[d.controlBasis]}</CardBadge>}
        {d.kind === "schedule" && <>
          <StatusPill tone={d.movementState === "cancelled" ? "error" : d.movementState === "delayed" ? "warning" : "info"}>{movementLabels[d.movementState]}</StatusPill>
          <CardBadge>{d.visibility === "public" ? "公开班期" : "内部班期"}</CardBadge>
        </>}
      </>;
    },
    body: row => {
      const d = row.data;
      if (d.kind === "node") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={MapPin}>{d.region}{d.address ? ` · ${d.address}` : ""}</CardMetaRow>
            <CardMetaRow icon={Building2} muted>{d.operatorName}</CardMetaRow>
            <CardMetaRow icon={Clock} muted>{d.operatingHours}</CardMetaRow>
          </CardMetaList>
          <CardPillRow label="支持运输方式" items={d.modes.map(m => ({ key: m, label: modeLabels[m], icon: modeIcons[m] }))} />
        </CardStack>;
      }
      if (d.kind === "reference_route" || d.kind === "service_route") {
        const info = summarizeLegs(d.legs);
        return <CardStack>
          <CardPillRow label="联运方式" items={info.modes.map(m => ({ key: m, label: modeLabels[m], icon: modeIcons[m] }))} />
          <CardMetaList>
            {d.kind === "service_route" && <CardMetaRow icon={Compass}>{d.serviceArea}</CardMetaRow>}
            <CardMetaRow icon={Package} muted>{d.limits.cargoDescription}</CardMetaRow>
            {d.kind === "service_route" && <CardMetaRow icon={Calendar} muted>{`${shortDate(d.validFrom)} 至 ${shortDate(d.validUntil)}`}</CardMetaRow>}
          </CardMetaList>
          <CardDividerRow label={`${d.legs.length} 段行程`} value={[info.distanceText, info.durationText].filter(Boolean).join(" · ") || "按段核算"} />
        </CardStack>;
      }
      if (d.kind === "resource") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={Anchor}>{d.identifier}（{d.registry}）</CardMetaRow>
            <CardMetaRow icon={Package} muted>{formatCapacities(d.capacities)}</CardMetaRow>
            <CardMetaRow icon={Calendar} muted>可用期：{shortDate(d.availableFrom)} 至 {shortDate(d.availableUntil)}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label="来源确认" value={confirmationLabels[row.source.confirmation]} />
        </CardStack>;
      }
      return <CardStack>
        <CardScheduleStrip fromLabel="计划发运" fromValue={shortAt(d.departureAt)} toLabel="计划到达" toValue={shortAt(d.arrivalAt)} />
        <CardMetaList>
          <CardMetaRow icon={Package}>{formatCapacities(d.capacities)}（{capacityLabels[d.capacityBasis]}）</CardMetaRow>
          {d.cutoffAt && <CardMetaRow icon={Clock} muted>截单／截港：{shortAt(d.cutoffAt)}</CardMetaRow>}
        </CardMetaList>
      </CardStack>;
    },
    details: row => {
      const d = row.data;
      const specific = d.kind === "node" ? [
        { label: "节点类型", value: nodeLabels[d.nodeType] },
        { label: "所在区域", value: d.region },
        { label: "详细地址", value: d.address },
        { label: "运营主体", value: d.operatorName },
        { label: "作业时间", value: d.operatingHours },
        { label: "装卸条件", value: d.handlingConditions },
      ] : d.kind === "reference_route" ? [
        { label: "联运段数", value: `${d.legs.length} 段` },
        { label: "联运方式", value: [...new Set(d.legs.map(l => modeLabels[l.mode]))].join(" + ") || "—" },
        { label: "货物范围", value: d.limits.cargoDescription },
        { label: "危险品政策", value: dangerousLabels[d.limits.dangerousGoods] },
      ] : d.kind === "service_route" ? [
        { label: "服务区域", value: d.serviceArea },
        { label: "联运段数", value: `${d.legs.length} 段` },
        { label: "有效期间", value: `${shortAt(d.validFrom)} 至 ${shortAt(d.validUntil)}` },
        { label: "参考时效", value: d.leadTimeMinutes ? `${d.leadTimeMinutes} 分钟` : "未填报" },
        { label: "配套服务", value: d.additionalServices.join("、") || "无" },
        { label: "货物范围", value: d.limits.cargoDescription },
      ] : d.kind === "resource" ? [
        { label: "资源类型", value: resourceLabels[d.resourceType] },
        { label: "登记机构", value: d.registry },
        { label: "标识号", value: d.identifier },
        { label: "权属来源", value: controlLabels[d.controlBasis] },
        { label: "核定能力", value: formatCapacities(d.capacities) },
        { label: "规格说明", value: d.specification },
        { label: "可用期间", value: `${shortAt(d.availableFrom)} 至 ${shortAt(d.availableUntil)}` },
      ] : [
        { label: "运输方式", value: modeLabels[d.mode] },
        { label: "班次号", value: d.code },
        { label: "计划发运", value: shortAt(d.departureAt) },
        { label: "计划到达", value: shortAt(d.arrivalAt) },
        { label: "截单时间", value: shortAt(d.cutoffAt, "未设置") },
        { label: "容量口径", value: capacityLabels[d.capacityBasis] },
        { label: "容量明细", value: formatCapacities(d.capacities) },
        { label: "公开范围", value: d.visibility === "public" ? "公开班期" : "仅企业内部" },
      ];
      return <>
        <CardSection title={kindLabels[kind]}>
          <CardFacts items={specific} />
        </CardSection>
        <CardSection title="来源与修订">
          <CardFacts items={[
            { label: "资料提供方", value: row.source.provider },
            { label: "来源确认", value: confirmationLabels[row.source.confirmation] },
            { label: "来源时间", value: shortAt(row.source.observedAt) },
            { label: "当前版本", value: `v${row.revision}` },
          ]} />
        </CardSection>
      </>;
    },
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("transport-detail", { recordId: row.id }))}>查看资料</NativeButton>
    ),
  };
}

function buildTransportColumns(
  kind: TransportKind,
  navigate: ReturnType<typeof useTransportNavigation>["navigate"],
): ColumnType<TransportRecord>[] {
  const actionColumn: ColumnType<TransportRecord> = {
    title: "操作",
    ...columnRole.actions(96),
    render: (_, row) => <RowActions><RowAction onClick={() => navigate("transport-detail", { recordId: row.id })}>查看资料</RowAction></RowActions>,
  };
  if (kind === "node") {
    return [
      { title: "节点名称", key: "title", ...columnRole.primary(210), render: (_, row) => <DataTableText primary={row.title} secondary={row.data.kind === "node" ? row.data.operatorName : `v${row.revision}`} /> },
      { title: "节点类型", key: "nodeType", ...columnRole.compact(104), render: (_, row) => row.data.kind === "node" ? nodeLabels[row.data.nodeType] : "—" },
      { title: "支持方式", key: "modes", ...columnRole.compact(128), render: (_, row) => row.data.kind === "node" ? row.data.modes.map(m => modeLabels[m]).join(" / ") : "—" },
      { title: "所在区域", key: "region", ...columnRole.text(160), render: (_, row) => row.data.kind === "node" ? <DataTableText primary={row.data.region} secondary={row.data.address} /> : "—" },
      { title: "状态", key: "state", ...columnRole.status(108), render: (_, row) => <TransportStatus state={row.state} /> },
      { title: "来源确认", key: "source", ...columnRole.compact(112), render: (_, row) => confirmationLabels[row.source.confirmation] },
      { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
      actionColumn,
    ];
  }
  if (kind === "reference_route" || kind === "service_route") {
    return [
      { title: kind === "service_route" ? "服务线路" : "参考线路", key: "title", ...columnRole.primary(220), render: (_, row) => <DataTableText primary={row.title} secondary={`版本 v${row.revision} · ${row.source.provider}`} /> },
      { title: "联运方式", key: "modes", ...columnRole.compact(128), render: (_, row) => row.data.kind === "reference_route" || row.data.kind === "service_route" ? summarizeLegs(row.data.legs).modes.map(m => modeLabels[m]).join(" + ") || "—" : "—" },
      { title: "段数 / 里程", key: "legs", ...columnRole.code(136), render: (_, row) => {
        if (row.data.kind !== "reference_route" && row.data.kind !== "service_route") return "—";
        const info = summarizeLegs(row.data.legs);
        return <TabularText>{`${row.data.legs.length} 段${info.distanceText ? ` · ${info.distanceText}` : ""}`}</TabularText>;
      } },
      ...(kind === "service_route"
        ? [{ title: "服务区域", key: "area", ...columnRole.text(168), render: (_: unknown, row: TransportRecord) => row.data.kind === "service_route" ? <DataTableText primary={row.data.serviceArea} secondary={`${shortDate(row.data.validFrom)} 至 ${shortDate(row.data.validUntil)}`} /> : "—" }]
        : [{ title: "货物范围", key: "cargo", ...columnRole.text(168), render: (_: unknown, row: TransportRecord) => row.data.kind === "reference_route" ? row.data.limits.cargoDescription : "—" }]),
      { title: "状态", key: "state", ...columnRole.status(108), render: (_, row) => <TransportStatus state={row.state} /> },
      { title: "更新时间", key: "updatedAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
      actionColumn,
    ];
  }
  if (kind === "resource") {
    return [
      { title: "资源名称", key: "title", ...columnRole.primary(200), render: (_, row) => <DataTableText primary={row.title} secondary={row.data.kind === "resource" ? row.data.registry : undefined} /> },
      { title: "资源类型", key: "resourceType", ...columnRole.compact(96), render: (_, row) => row.data.kind === "resource" ? resourceLabels[row.data.resourceType] : "—" },
      { title: "标识号", key: "identifier", ...columnRole.code(132), render: (_, row) => row.data.kind === "resource" ? <TabularText>{row.data.identifier}</TabularText> : "—" },
      { title: "权属来源", key: "control", ...columnRole.compact(88), render: (_, row) => row.data.kind === "resource" ? controlLabels[row.data.controlBasis] : "—" },
      { title: "核定能力", key: "capacity", ...columnRole.text(148), render: (_, row) => row.data.kind === "resource" ? formatCapacities(row.data.capacities) : "—" },
      { title: "状态", key: "state", ...columnRole.status(104), render: (_, row) => <TransportStatus state={row.state} /> },
      { title: "可用期至", key: "availableUntil", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{row.data.kind === "resource" ? shortAt(row.data.availableUntil) : "—"}</TabularText> },
      actionColumn,
    ];
  }
  return [
    { title: "班期名称", key: "title", ...columnRole.primary(200), render: (_, row) => <DataTableText primary={row.title} secondary={row.source.provider} /> },
    { title: "班次号", key: "code", ...columnRole.code(128), render: (_, row) => row.data.kind === "schedule" ? <TabularText>{row.data.code}</TabularText> : "—" },
    { title: "运输方式", key: "mode", ...columnRole.compact(84), render: (_, row) => row.data.kind === "schedule" ? modeLabels[row.data.mode] : "—" },
    { title: "发运 / 到达", key: "window", ...columnRole.dateTime(160), render: (_, row) => row.data.kind === "schedule" ? <DataTableText primary={<TabularText>{shortAt(row.data.departureAt)}</TabularText>} secondary={<TabularText>至 {shortAt(row.data.arrivalAt)}</TabularText>} /> : "—" },
    { title: "班期容量", key: "capacity", ...columnRole.text(140), render: (_, row) => row.data.kind === "schedule" ? formatCapacities(row.data.capacities) : "—" },
    { title: "公开范围", key: "visibility", ...columnRole.compact(84), render: (_, row) => row.data.kind === "schedule" ? (row.data.visibility === "public" ? "公开" : "内部") : "—" },
    { title: "状态", key: "state", ...columnRole.status(104), render: (_, row) => <TransportStatus state={row.state} /> },
    actionColumn,
  ];
}

function TransportList({ scope, kind, navigate, direct }: { direct?: string; scope: "public" | "enterprise" | "review"; kind: TransportKind; navigate: ReturnType<typeof useTransportNavigation>["navigate"] }) {
  const { params } = useTransportNavigation(), { request, queryKey } = useCoreRequest(), enterpriseId = scope === "enterprise" ? direct ?? params.enterpriseId : undefined;
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [search, setSearch] = useState(""), [state, setState] = useState<string | undefined>(scope === "review" ? "in_review" : undefined), [mode, setMode] = useState<string>(), [region, setRegion] = useState("");
  const [sort, setSort] = useState("updated_desc"), key = [...queryKey, "transport-list", scope, enterpriseId, kind, offset, limit, search, state, mode, region, sort];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => TransportPage.parse(await request("/transport-resource-pages",
    { params: { enterpriseId, kind, offset, limit, search, state, mode, region: kind === "node" ? region : undefined, sort }, signal })) });
  const kinds: TransportKind[] = scope === "public" ? ["node", "reference_route"] : scope === "enterprise" ? ["service_route", "resource", "schedule"] : ["service_route", "schedule"];
  return <CorePage title={scope === "review" ? `审核${kindLabels[kind]}` : kindLabels[kind]}
    view={<Tabs className="uxd-section-tabs" activeKey={kind} onChange={next => navigate(scope === "public" ? "transport-public" : scope === "enterprise" ? "transport-enterprise" : "transport-review", { kind: next, ...(enterpriseId ? { enterpriseId } : {}) })}
      items={kinds.map(value => ({ key: value, label: kindLabels[value] }))} />}
    actions={[...(direct ? transportHomeActions() : [{ id: "back", kind: "navigate" as const, label: "线路与运力", slot: "navigation" as const, to: destination("transport") }]), ...(scope !== "review" ? [{ id: "new", kind: "navigate" as const, label: `新增${kindLabels[kind]}`, emphasis: "primary" as const,
      permissions: permit(scope === "public" ? "transport-public:manage" : "transport:manage"), to: destination("transport-edit", { owner: enterpriseId ?? "public", kind, recordId: "new" }) }] : [])]}>
    <MultimodalList<TransportRecord> query={query} queryKey={key} rowKey="id" caption={kindLabels[kind]}
      cardView={buildTransportCardView(kind, navigate)}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      controls={<><AppliedListSearch label="按名称搜索运输资料" placeholder="资料名称" value={search} onApply={value => { setSearch(value); setOffset(0); }} />
        <Select value={state} aria-label="资料状态" placeholder="全部状态" allowClear options={options(scope === "review" ? { in_review: stateLabels.in_review, published: stateLabels.published } : { draft: stateLabels.draft, in_review: stateLabels.in_review, published: stateLabels.published, withdrawn: stateLabels.withdrawn })} onChange={value => { setState(value); setOffset(0); }} />
        <Select value={mode} aria-label="运输方式" placeholder="全部方式" allowClear options={options(modeLabels)} onChange={value => { setMode(value); setOffset(0); }} />
        {kind === "node" && <Input value={region} aria-label="节点区域" placeholder="按区域筛选" allowClear onChange={event => { setRegion(event.target.value); setOffset(0); }} />}
        <Select value={sort} aria-label="排序" options={options({ updated_desc: "最近更新", title_asc: "名称顺序", ...(kind === "schedule" ? { departure_asc: "计划发运先后" } : {}) })} onChange={value => { setSort(value); setOffset(0); }} />
      </>}
      columns={buildTransportColumns(kind, navigate)} />
  </CorePage>;
}

export function transportResourcesPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "transport", path: "/transport", title: "线路与运力", menu: { order: 2 }, permissions: permit("transport:read"), component: TransportHome },
    { id: "transport-public", path: "/transport/public/:kind", title: "公共运输资料", parent: "transport", permissions: permit("transport:read"), component: () => <TransportListPage scope="public" /> },
    { id: "transport-enterprise", path: "/transport/enterprises/:enterpriseId/:kind", title: "企业线路与运力", parent: "transport", permissions: permit("transport:read"), component: () => <TransportListPage scope="enterprise" /> },
    { id: "transport-review", path: "/transport/review/:kind", title: "公开信息审核", parent: "transport", permissions: [...permit("transport:read"), ...permit("transport-public:review")], component: () => <TransportListPage scope="review" /> },
    { id: "transport-detail", path: "/transport/records/:recordId", title: "运输资料", parent: "transport", permissions: permit("transport:read"), component: TransportDetailPage },
    { id: "transport-edit", path: "/transport/edit/:owner/:kind/:recordId", title: "编辑运输资料", parent: "transport", permissions: permit("transport:read"), component: TransportEditorPage }
  ];
}

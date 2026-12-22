/** 资源安全模块贡献只注册到公共后台，公共与企业入口仍由服务器独立复权。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Calendar, ClipboardCheck, Clock, ShieldCheck, User, Wrench } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, EnterpriseEntry, EnterprisePickerList, modeLabels } from "../transport-resources/shared";
import { Alert, CorePage, DataTableText, Form, ListSection, QueryState, Select, Table, useCoreForm, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, RecordFacts, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import type { ColumnType } from "antd/es/table";
import { SafetyGate, SafetyImpactLookup, SafetyKind, SafetyPage, SafetyReadinessQuery, type SafetyRecord } from "../../src/resource-safety/contracts";
import { TransportRecordSchema } from "../../src/transport-resources/contracts";
import { dateField } from "../transport-resources/fields";
import { SafetyReferenceSelect } from "./fields";
import { SafetyEditorPage } from "./editor";
import { SafetyDetailPage } from "./detail";
import { at, destination, options, permit, safetyKindLabels, safetyStateLabels, SafetyStatus, useSafetyNavigation } from "./shared";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardPillRow,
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

const equipmentCategoryLabels = { handling: "装卸设备", storage: "仓储设施", monitoring: "监控传感", safety: "安全防护", other: "其他设备" } as const;
const severityLabels = { low: "低", medium: "中", high: "高", critical: "严重" } as const;
const severityTone = (v: "low" | "medium" | "high" | "critical"): "error" | "warning" | "neutral" => (v === "critical" || v === "high" ? "error" : v === "medium" ? "warning" : "neutral");
const outcomeLabels = { passed: "合格", needs_review: "待复核", failed: "不合格" } as const;
const activityLabels = { driving: "驾驶", work: "作业", rest: "休息" } as const;

function safetyHomeActions() {
  return [
    { id: "public", kind: "navigate" as const, label: "公共场站安全", permissions: permit("transport-public:manage"), to: destination("resource-safety-list", { owner: "public", kind: "standard" }) }
  ];
}

function SafetyHome() {
  const { can, navigate } = useSafetyNavigation();
  return <EnterpriseEntry pageId="resource-safety-list" render={id => <SafetyList kind="plan" direct={id} />}>
    <CorePage actions={safetyHomeActions()}>
    {can("enterprise:read") ? <EnterprisePickerList
      actions={row => <RowAction onClick={() => navigate("resource-safety-list", { owner: row.id, kind: "plan" })}>进入安全维护</RowAction>}
      cardActions={(row, afterClose) => (
        <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("resource-safety-list", { owner: row.id, kind: "plan" }))}>进入安全维护</NativeButton>
      )}
    /> : <Alert type="info" title="按当前授权进入安全范围" description="企业目录须具有当前企业读取权限；公共场站资料从页头入口办理。" />}
  </CorePage>
  </EnterpriseEntry>;
}

function SafetyListPage() {
  const { params } = useSafetyNavigation(), kind = SafetyKind.safeParse(params.kind);
  if (!kind.success) return <CorePage><Alert type="error" title="安全资料类型不可用" description="请从安全维护入口选择。" /></CorePage>;
  if (params.owner === "public" && kind.data === "driver_work") return <SafetyHome />;
  return <SafetyList key={`${params.owner}:${kind.data}`} kind={kind.data} />;
}

function safetySummaryText(row: SafetyRecord): string {
  const d = row.data;
  switch (d.kind) {
    case "standard": return `${d.purpose === "cargo_quality" ? "货物质量" : "资源安全"} · ${d.criteria.length} 项标准`;
    case "equipment": return `${equipmentCategoryLabels[d.category]} · ${d.identifier}`;
    case "plan": return `下次检查 ${shortDate(d.nextDueAt)}${d.intervalDays ? ` · 每 ${d.intervalDays} 天` : ""}`;
    case "inspection": return `${d.performedBy} · ${d.evaluation ? outcomeLabels[d.evaluation.outcome] : "待判定"}`;
    case "maintenance": return `严重度 ${severityLabels[d.severity]} · ${d.defect}`;
    case "unavailability": return d.reason;
    case "driver_work": return `${d.phase === "actual" ? "实际" : "计划"}${activityLabels[d.activity]} · ${d.verified ? "已核实" : "待核实"}`;
    case "training": return `${d.course} · ${d.participants.length} 人`;
    case "driver_policy": return `24h 驾驶≤${Math.round(d.maximumDrivingMinutes24h / 60)}h · 执勤前休≥${Math.round(d.minimumRestMinutesBeforeDuty / 60)}h`;
  }
}

function buildSafetyCardView(
  kind: SafetyKind,
  navigate: ReturnType<typeof useSafetyNavigation>["navigate"],
): (ListCard<SafetyRecord> & { defaultView: "list" }) | undefined {
  if (!["standard", "equipment", "plan", "maintenance", "driver_policy"].includes(kind)) return undefined;
  return {
    defaultView: "list",
    kind: kind === "equipment" ? "asset" : "catalog",
    title: row => row.title,
    subtitle: row => row.data.kind === "equipment" ? `${equipmentCategoryLabels[row.data.category]} · ${row.data.identifier}` : `${safetyKindLabels[row.kind]} · v${row.revision}`,
    status: row => <>
      <SafetyStatus state={row.state} />
      {row.data.kind === "maintenance" && <StatusPill tone={severityTone(row.data.severity)}>{severityLabels[row.data.severity]}</StatusPill>}
      {row.data.kind === "standard" && <CardBadge>{row.data.purpose === "cargo_quality" ? "货物质检" : "资源安全"}</CardBadge>}
    </>,
    body: row => {
      const d = row.data;
      if (d.kind === "standard") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={ClipboardCheck}>检查项 {d.criteria.length} 条</CardMetaRow>
            <CardMetaRow icon={Calendar} muted>{shortDate(d.validFrom)} 至 {d.validUntil ? shortDate(d.validUntil) : "长期有效"}</CardMetaRow>
          </CardMetaList>
          {d.modes.length > 0 && <CardPillRow items={d.modes.map(m => ({ key: m, label: modeLabels[m], subtle: true }))} />}
        </CardStack>;
      }
      if (d.kind === "equipment") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={Wrench}>{d.identifier}（{d.registry}）</CardMetaRow>
            <CardMetaRow icon={User} muted>运营方：{d.operatorName}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label="来源" value={row.source.provider} />
        </CardStack>;
      }
      if (d.kind === "plan") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={Calendar}>下次检查：{shortAt(d.nextDueAt)}</CardMetaRow>
            <CardMetaRow icon={Clock} muted>{d.intervalDays ? `周期每 ${d.intervalDays} 天` : "单次计划"}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label="来源时间" value={shortAt(row.source.observedAt)} />
        </CardStack>;
      }
      if (d.kind === "maintenance") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={Wrench}>{d.defect}</CardMetaRow>
            <CardMetaRow icon={Calendar} muted>{shortDate(d.plannedFrom)} 至 {shortDate(d.plannedUntil)}</CardMetaRow>
          </CardMetaList>
        </CardStack>;
      }
      if (d.kind === "driver_policy") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={ShieldCheck}>24 小时最长驾驶 {Math.round(d.maximumDrivingMinutes24h / 60)} 小时 · 执勤 {Math.round(d.maximumDutyMinutes24h / 60)} 小时</CardMetaRow>
            <CardMetaRow icon={Clock} muted>执勤前最少连续休息 {Math.round(d.minimumRestMinutesBeforeDuty / 60)} 小时</CardMetaRow>
          </CardMetaList>
        </CardStack>;
      }
      return null;
    },
    details: row => (
      <CardSection title={safetyKindLabels[row.kind]}>
        <CardFacts items={[
          { label: "摘要", value: safetySummaryText(row) },
          { label: "状态", value: safetyStateLabels[row.state] },
          { label: "资料提供方", value: row.source.provider },
          { label: "资料时间", value: shortAt(row.source.observedAt) },
          { label: "更新时间", value: shortAt(row.updatedAt) },
          { label: "当前版本", value: `v${row.revision}` },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("resource-safety-detail", { recordId: row.id }))}>查看事实与办理</NativeButton>
    ),
  };
}

function SafetyList({ kind, direct }: { kind: SafetyKind; direct?: string }) {
  const { params, navigate } = useSafetyNavigation(), owner = direct ?? params.owner, enterpriseId = owner === "public" ? undefined : owner, { request, queryKey } = useCoreRequest();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [search, setSearch] = useState(""), [state, setState] = useState<string>();
  const key = [...queryKey, "safety-list", enterpriseId, kind, offset, limit, search, state];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    SafetyPage.parse(await request("/resource-safety-pages", { params: { enterpriseId, kind, offset, limit, search, state }, signal })) });
  const columns: ColumnType<SafetyRecord>[] = [
    { title: "资料名称", key: "title", ...columnRole.primary(210), render: (_, row) => <DataTableText primary={row.title} secondary={`版本 v${row.revision}`} /> },
    { title: "核心摘要", key: "summary", ...columnRole.text(210), render: (_, row) => safetySummaryText(row) },
    ...(kind === "maintenance" ? [{ title: "严重程度", key: "severity", ...columnRole.status(96), render: (_: unknown, row: SafetyRecord) => row.data.kind === "maintenance" ? <StatusPill tone={severityTone(row.data.severity)}>{severityLabels[row.data.severity]}</StatusPill> : "—" }] : []),
    ...(kind === "inspection" ? [{ title: "评估结论", key: "outcome", ...columnRole.status(100), render: (_: unknown, row: SafetyRecord) => row.data.kind === "inspection" && row.data.evaluation ? <StatusPill tone={row.data.evaluation.outcome === "passed" ? "success" : row.data.evaluation.outcome === "failed" ? "error" : "warning"}>{outcomeLabels[row.data.evaluation.outcome]}</StatusPill> : "待判定" }] : []),
    { title: "状态", key: "state", ...columnRole.status(112), render: (_, row) => <SafetyStatus state={row.state} /> },
    { title: "来源", key: "source", ...columnRole.compact(128), render: (_, row) => row.source.provider },
    { title: "资料时间", key: "observedAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.source.observedAt)}</TabularText> },
    { title: "操作", ...columnRole.actions(116), render: (_, row) => <RowActions><RowAction onClick={() => navigate("resource-safety-detail", { recordId: row.id })}>查看事实与办理</RowAction></RowActions> },
  ];
  return <CorePage title={safetyKindLabels[kind]}
    view={<Tabs className="uxd-section-tabs" activeKey={kind} onChange={value => navigate("resource-safety-list", { owner, kind: value })} items={options(safetyKindLabels).filter(item => enterpriseId || item.value !== "driver_work").map(item => ({ key: item.value, label: item.label }))} />}
    actions={[...(direct ? safetyHomeActions() : [{ id: "back", kind: "navigate" as const, label: "选择安全范围", slot: "navigation" as const, to: destination("resource-safety") }]),
      { id: "new", kind: "navigate", label: `新增${safetyKindLabels[kind]}`, permissions: permit("resource-safety:manage"), emphasis: "primary", to: destination("resource-safety-edit", { owner, kind, recordId: "new" }) }]}>
    <MultimodalList<SafetyRecord> query={query} queryKey={key} rowKey="id" caption={safetyKindLabels[kind]}
      cardView={buildSafetyCardView(kind, navigate)}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
      controls={<><AppliedListSearch label="搜索安全资料" placeholder="资料名称" value={search} onApply={value => { setSearch(value); setOffset(0); }} />
        <Select aria-label="安全资料状态" placeholder="全部状态" value={state} allowClear options={options(safetyStateLabels)} onChange={value => { setState(value); setOffset(0); }} /></>}
      columns={columns} />
  </CorePage>;
}

function SafetyGatePage() {
  const { params } = useSafetyNavigation(), { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Record<string, unknown>>(), [result, setResult] = useState<SafetyGate>();
  const resource = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "safety-resource", params.resourceId], queryFn: async ({ signal }) => TransportRecordSchema.parse(await request(`/transport-resources/${params.resourceId}`, { signal })) });
  const impacts = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "safety-impacts", params.resourceId], queryFn: async ({ signal }) => SafetyImpactLookup.parse(await request(`/transport-resources/${params.resourceId}/safety-impacts`, { signal })) });
  const isDriver = resource.data?.data.kind === "resource" && resource.data.data.resourceType === "road_driver";
  const editor = useCoreForm({ form, permissions: permit("resource-safety:read"), disabled: !resource.data || Boolean(resource.error), onSave: async values => {
    const data = SafetyReadinessQuery.parse({ ...values, ...(values.driverPolicy ? {} : { driverPolicy: undefined }) });
    const gate = SafetyGate.parse(await request(`/transport-resources/${params.resourceId}/safety-check`, { method: "post", data })); setResult(gate); return gate;
  } });
  return <Form form={form} layout="vertical" {...editor.formProps} onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); setResult(undefined); }}>
    <CorePage title="核对安全及运输影响" summary={resource.data?.title} actions={[{ id: "back", kind: "navigate", label: "返回运输资源", slot: "navigation", to: destination("transport-detail", { recordId: params.resourceId }) },
      { id: "check", kind: "save", presentation: { control: "button" }, pending: editor.busy, label: "核对拟用时间窗", intent: "review", form, onSave: editor.submit, permissions: permit("resource-safety:read"), disabled: !resource.data || Boolean(resource.error), emphasis: "primary" }]}>
      <QueryState loading={resource.isPending} error={resource.error} onRetry={() => resource.refetch({ throwOnError: true })}>{null}</QueryState>
      <ListSection title="拟用时间窗">{dateField(["from"], "拟用开始", editor.busy)}{dateField(["until"], "拟用结束", editor.busy)}
        {isDriver && <><Form.Item name="driverPolicy" label="适用司机工时规则"><SafetyReferenceSelect kind="driver_policy" enterpriseId={resource.data!.enterpriseId} disabled={editor.busy} /></Form.Item>
          <Form.Item name="activity" label="拟安排活动"><Select disabled={editor.busy} options={options({ driving: "驾驶", work: "其他工作" })} /></Form.Item></>}
      </ListSection>
      {Boolean(editor.error) && <Alert type="error" title="未取得安全核对结果" description="请核对时间窗、规则和当前权限后重新读取。" />}
      {result && <ListSection title="本次安全核对"><Alert type={result.state === "blocked" ? "error" : result.state === "needs_review" ? "warning" : "info"}
        title={{ blocked: "存在阻断，不能新调度", needs_review: "尚需核实，不能承诺可调度", eligible: "当前安全事实未发现阻断" }[result.state]}
        description={result.reasons.join("；") || "正式调度仍须在原事务重新核授权、资格、容量和当前安全状态。"} />
        <RecordFacts items={[{ key: "at", label: "核对时间", value: at(result.evaluatedAt) }, { key: "evidence", label: "采用原版本数", value: result.evidence.length }]} />
      </ListSection>}
      <QueryState loading={impacts.isPending} error={impacts.error} onRetry={() => impacts.refetch({ throwOnError: true })}>
        {impacts.data?.status === "not_connected" ? <Alert type="warning" title="原运输影响查询尚未接入" description="当前不能据此判断没有在途任务；原运单接口接通后读取实际受影响清单。" />
          : impacts.data?.status === "connected" ? <ListSection title="原运输任务影响"><Table rowKey="waybillId" dataSource={impacts.data.rows} pagination={false}
            columns={[{ title: "原运单", dataIndex: "reference", ...columnRole.primary(180) }, { title: "当前状态", dataIndex: "state", ...columnRole.status(104) },
              { title: "开始时间", key: "start", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.startsAt)}</TabularText> },
              { title: "结束时间", key: "end", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.endsAt)}</TabularText> }]} /></ListSection> : null}
      </QueryState>
    </CorePage>
  </Form>;
}

export function resourceSafetyPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "resource-safety", path: "/resource-safety", title: "资源安全维护", menu: { order: 3 }, permissions: permit("resource-safety:read"), component: SafetyHome },
    { id: "resource-safety-list", path: "/resource-safety/scope/:owner/:kind", title: "安全维护资料", parent: "resource-safety", permissions: permit("resource-safety:read"), component: SafetyListPage },
    { id: "resource-safety-edit", path: "/resource-safety/edit/:owner/:kind/:recordId", title: "编辑安全资料", parent: "resource-safety", permissions: permit("resource-safety:read"), component: SafetyEditorPage },
    { id: "resource-safety-detail", path: "/resource-safety/records/:recordId", title: "安全事实与办理", parent: "resource-safety", permissions: permit("resource-safety:read"), component: SafetyDetailPage },
    { id: "resource-safety-gate", path: "/resource-safety/resources/:resourceId", title: "安全限制与任务影响", parent: "resource-safety", permissions: [...permit("resource-safety:read"), ...permit("transport:read")], component: SafetyGatePage }
  ];
}

/** 官网后台贡献；由公共Shell/Router登记，页面的数据和动作都调用MM04正式接口。 */
import { EnterpriseBusinessEntry } from "../enterprise-workspace";
import type { Workplace } from "../../src/enterprise-workspace/contracts";
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { Calendar, FileText, Handshake } from "lucide-react";
import dayjs from "dayjs";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AppliedListSearch, useMultimodalListState } from "../transport-resources/shared";
import { Alert, CorePage, DataTableText, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DatePicker, Tabs, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { PortalPageQuery, PortalContent, PortalComment, PortalReport, PortalCooperation, PortalPage, type PortalRecord } from "../../src/portal/contracts";
import { audienceName, cooperationNames, destination, kinds, options, permit, recordTitle, states, usePortalNavigation } from "./shared";
import { ChannelPage } from "./channel";
import { PortalEditorPage } from "./editor";
import { PortalDetailPage, PortalCategoryPage } from "./records";
import { PortalSchedulesPage } from "./schedules";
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
  ShortCode,
  StatusPill,
  TabularText,
} from "../list-ui";

function portalStateTone(row: PortalRecord) {
  if ("state" in row) {
    if (["published", "approved", "resolved", "accepted"].includes(row.state)) return "success" as const;
    if (["pending_review", "in_review", "submitted", "draft", "scheduled"].includes(row.state)) return "warning" as const;
    if (["rejected", "hidden", "removed"].includes(row.state)) return "error" as const;
    return "neutral" as const;
  }
  if (row.kind === "category") return row.active ? ("success" as const) : ("neutral" as const);
  return "neutral" as const;
}

function portalStateText(row: PortalRecord) {
  return "state" in row ? (states[row.state] ?? row.state) : row.kind === "category" ? (row.active ? "启用" : "停用") : "已保存";
}

function PortalHome() {
  const { can } = usePortalNavigation();
  if (can("portal:manage") || !can("portal-enterprise:manage")) return <PortalList />;
  return <EnterpriseBusinessEntry pageId="portal" render={(_, workplace) => <PortalList workplace={workplace} />}>
    <PortalList />
  </EnterpriseBusinessEntry>;
}
function PortalList({ workplace }: { workplace?: Workplace }) {
  const { can, navigate } = usePortalNavigation(), { request, queryKey } = useCoreRequest();
  const [selected, setKind] = useMultimodalListState(queryKey, "portal-tab", "content");
  const tabs = [{ key: "content", label: "内容与新闻" }, { key: "category", label: "统一分类" },
    ...(can("portal-moderation:manage") ? [{ key: "comment", label: "评论审核" }, { key: "report", label: "举报处理" }] : []),
    ...(can("portal-cooperation:manage") ? [{ key: "cooperation", label: "合作申请" }] : [])];
  const kind = tabs.some(tab => tab.key === selected) ? selected : "content";
  const [filters, setFilters] = useMultimodalListState([...queryKey, kind, workplace?.enterpriseId ?? null], "portal-filters", {
    contentKind: undefined as string | undefined, state: undefined as string | undefined,
    enterpriseId: "", search: "", categoryId: "", from: "", until: "", offset: 0, limit: 20
  });
  const { contentKind, state, search, categoryId, from, until, offset, limit } = filters;
  const enterpriseId = kind === "content" ? workplace?.enterpriseId ?? filters.enterpriseId : "";
  const apply = (patch: Partial<typeof filters>) => setFilters({ ...filters, offset: 0, ...patch });
  const schema = kind === "content" ? PortalContent : kind === "comment" ? PortalComment
    : kind === "report" ? PortalReport : kind === "cooperation" ? PortalCooperation : undefined;
  const searchLabel = kind === "content" ? "标题或摘要" : kind === "category" ? "分类名称" : kind === "cooperation" ? "申请企业" : kind === "comment" ? "评论内容" : "举报原因";
  const [invalid, setInvalid] = useState("");
  const setCode = (field: "enterpriseId" | "categoryId", value: string) => {
    if (value && !PortalPageQuery.shape[field].safeParse(value).success) {
      setInvalid(field === "enterpriseId" ? "请输入完整的企业编号" : "请输入完整的分类编号");
      return;
    }
    setInvalid("");
    apply({ [field]: value });
  };
  const setDate = (field: "from" | "until", value: string) => {
    const start = field === "from" ? value : from, end = field === "until" ? value : until;
    if (start && end && dayjs(start).isAfter(dayjs(end))) {
      setInvalid("发布截止时间不能早于开始时间");
      return;
    }
    setInvalid("");
    apply({ [field]: value });
  };
  const create = kind === "category" ? can("portal:manage") : kind === "content" && (workplace ? workplace.state === "active" && ["administrator", "business"].includes(workplace.role) : can("portal:manage") || can("portal-enterprise:manage"));
  const key = [...queryKey, "portal", kind, contentKind, state, enterpriseId, search, categoryId, from, until, offset, limit];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => PortalPage.parse(await request(`/portal/records/${kind}`, { signal,
    params: { offset, limit, search, state, contentKind: kind === "content" ? contentKind : undefined, enterpriseId: kind === "content" && enterpriseId ? enterpriseId : undefined,
      categoryId: kind === "content" && categoryId ? categoryId : undefined, from: kind === "content" && from ? new Date(from).toISOString() : undefined, until: kind === "content" && until ? new Date(until).toISOString() : undefined } })) });
  const cardView: (ListCard<PortalRecord> & { defaultView: "list" }) | undefined = ["content", "category", "cooperation"].includes(kind) ? {
    defaultView: "list",
    kind: "catalog",
    title: row => recordTitle(row),
    subtitle: row => row.kind === "content" ? `${kinds[row.data.kind]} · v${row.revision}` : `v${row.revision}`,
    status: row => <>
      <StatusPill tone={portalStateTone(row)}>{portalStateText(row)}</StatusPill>
      {row.kind === "content" && <CardBadge>{kinds[row.data.kind]}</CardBadge>}
    </>,
    body: row => {
      if (row.kind === "content") {
        return <CardStack>
          <CardMetaList>
            {row.summary && <CardMetaRow icon={FileText}>{row.summary}</CardMetaRow>}
            <CardMetaRow icon={Calendar} muted>计划发布：{shortAt(row.publishAt)}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label="更新时间" value={shortAt(row.updatedAt)} />
        </CardStack>;
      }
      if (row.kind === "category") {
        return <CardStack>
          <CardPillRow label="适用内容类型" items={row.contentKinds.map(v => ({ key: v, label: kinds[v], subtle: true }))} />
          <CardDividerRow label="更新时间" value={shortAt(row.updatedAt)} />
        </CardStack>;
      }
      if (row.kind === "cooperation") {
        return <CardStack>
          <CardMetaList>
            <CardMetaRow icon={Handshake}>{row.opportunitySnapshot.title}</CardMetaRow>
            <CardMetaRow icon={Calendar} muted>提交更新：{shortAt(row.updatedAt)}</CardMetaRow>
          </CardMetaList>
        </CardStack>;
      }
      return null;
    },
    details: row => (
      <CardSection title="官网资料">
        <CardFacts items={[
          { label: "标题 / 名称", value: recordTitle(row) },
          ...(row.kind === "content" ? [{ label: "内容类型", value: kinds[row.data.kind] }, { label: "可见范围", value: audienceName(row) }, { label: "来源", value: row.sourceName }, { label: "计划发布", value: shortAt(row.publishAt) }, { label: "实际发布", value: shortAt(row.publishedAt, "—") }, { label: "到期时间", value: shortAt(row.expiresAt, "未设置") }] : []),
          ...(row.kind === "category" ? [{ label: "排序", value: String(row.order) }, { label: "适用类型", value: row.contentKinds.map(v => kinds[v]).join("、") }] : []),
          ...(row.kind === "cooperation" ? [{ label: "合作机会", value: row.opportunitySnapshot.title }, { label: "受理部门", value: row.opportunitySnapshot.department }, { label: "申请截止", value: shortAt(row.opportunitySnapshot.deadline) }] : []),
          { label: "状态", value: portalStateText(row) },
          { label: "版本", value: `v${row.revision}` },
          { label: "更新时间", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => row.kind === "category"
      ? (can("portal:manage") ? <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("portal-category", { id: row.id }))}>编辑分类</NativeButton> : null)
      : <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("portal-detail", { kind: row.kind, id: row.id }))}>查看详情</NativeButton>,
  } : undefined;
  return <CorePage title="官网内容与合作" view={<Tabs className="uxd-section-tabs" activeKey={kind} onChange={value => { setInvalid(""); setKind(value); }} items={tabs} />}
    actions={create ? [{ id: "new", kind: "navigate", label: kind === "category" ? "新增分类" : "新建内容",
      to: destination(kind === "category" ? "portal-category" : "portal-edit", { id: "new" }), emphasis: "primary" }] : []}>
    {invalid && <Alert type="warning" title={invalid} />}
    <MultimodalList<PortalRecord> key={kind} query={query} queryKey={key} rowKey="id" caption="官网内容与合作" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => apply({ offset: next, limit: size }) }} controls={<>
      {searchLabel && <AppliedListSearch key={kind} label={searchLabel} placeholder={searchLabel} value={search} onApply={search => apply({ search })} />}
      {kind === "content" && <><Select aria-label="内容类型" value={contentKind} options={options(kinds)} allowClear placeholder="全部内容类型" onChange={value => apply({ contentKind: value })} />
        {!workplace && <AppliedListSearch label="企业编号" value={enterpriseId} placeholder="企业编号" onEdit={() => setInvalid("")} onApply={value => setCode("enterpriseId", value)} />}
        <AppliedListSearch label="分类编号" value={categoryId} placeholder="分类编号" onEdit={() => setInvalid("")} onApply={value => setCode("categoryId", value)} />
        <DatePicker aria-label="发布开始时间" placeholder="发布开始时间" showTime value={from ? dayjs(from) : null} onChange={value => setDate("from", value?.toISOString() ?? "")} /><DatePicker aria-label="发布截止时间" placeholder="发布截止时间" showTime value={until ? dayjs(until) : null} onChange={value => setDate("until", value?.toISOString() ?? "")} /></>}
      {schema && <Select aria-label="办理状态" value={state} options={schema.shape.state.options.map(value => ({ value, label: states[value] }))} allowClear placeholder="全部状态" onChange={value => apply({ state: value })} />}
    </>} columns={[
      { key: "name", ...columnRole.primary(220), title: ({ content: "标题", category: "分类名称", cooperation: "申请企业", comment: "评论内容", report: "举报原因" } as Record<string, string>)[kind], render: (_, row) => <DataTableText primary={recordTitle(row)} secondary={row.kind === "content" ? (row.summary || `版本 v${row.revision}`) : `版本 v${row.revision}`} /> },
      ...(kind === "content" ? [
        { key: "contentKind", title: "内容类型", ...columnRole.compact(104), render: (_: unknown, row: PortalRecord) => row.kind === "content" && <DataTableText primary={kinds[row.data.kind]} secondary={row.enterpriseId ? "物流企业" : "平台"} /> },
        { key: "scope", title: "可见范围", ...columnRole.text(128), render: (_: unknown, row: PortalRecord) => row.kind === "content" && audienceName(row) },
        { key: "source", title: "来源", ...columnRole.text(150), render: (_: unknown, row: PortalRecord) => row.kind === "content" && row.sourceName },
        { key: "publish", title: "计划发布 / 到期", ...columnRole.dateTime(160), render: (_: unknown, row: PortalRecord) => row.kind === "content" && <DataTableText primary={shortAt(row.publishAt)} secondary={shortAt(row.expiresAt, "未设到期时间")} /> },
        { key: "published", title: "实际发布", ...columnRole.dateTime(156), render: (_: unknown, row: PortalRecord) => row.kind === "content" && <DataTableText primary={shortAt(row.publishedAt, "—")} secondary={row.publishedRevision ? "版本 v" + row.publishedRevision : undefined} /> },
        { key: "priority", title: "优先级", ...columnRole.compact(84), render: (_: unknown, row: PortalRecord) => row.kind === "content" && row.priority },
      ] : kind === "category" ? [
        { key: "scope", title: "适用类型", ...columnRole.text(210), render: (_: unknown, row: PortalRecord) => row.kind === "category" && row.contentKinds.map(value => kinds[value]).join("、") },
        { key: "order", title: "排序", ...columnRole.compact(88), render: (_: unknown, row: PortalRecord) => row.kind === "category" && row.order },
      ] : kind === "cooperation" ? [
        { key: "scope", title: "合作机会", ...columnRole.text(188), render: (_: unknown, row: PortalRecord) => row.kind === "cooperation" && <DataTableText primary={row.opportunitySnapshot.title} secondary={cooperationNames[row.opportunitySnapshot.cooperationType] ?? row.opportunitySnapshot.cooperationType} /> },
        { key: "department", title: "受理部门", ...columnRole.text(138), render: (_: unknown, row: PortalRecord) => row.kind === "cooperation" && row.opportunitySnapshot.department },
        { key: "deadline", title: "申请截止", ...columnRole.dateTime(156), render: (_: unknown, row: PortalRecord) => row.kind === "cooperation" && shortAt(row.opportunitySnapshot.deadline) },
        { key: "materials", title: "申请材料", ...columnRole.text(130), render: (_: unknown, row: PortalRecord) => row.kind === "cooperation" && <DataTableText primary={row.materials.length + " 项"} secondary={row.state === "needs_materials" ? "要求补件 " + row.requestedMaterials.length + " 项" : undefined} /> },
        { key: "progress", title: "实施事项", ...columnRole.compact(120), render: (_: unknown, row: PortalRecord) => row.kind === "cooperation" && (row.tasks.length ? "已完成 " + row.tasks.filter(t => t.state === "completed").length + "/" + row.tasks.length : "—") },
      ] : [
        { key: "scope", title: "文章编号", ...columnRole.code(148), render: (_: unknown, row: PortalRecord) => "contentId" in row && <ShortCode value={row.contentId} /> },
        { key: "target", title: kind === "comment" ? "评论位置" : "被举报评论", ...columnRole.text(152), render: (_: unknown, row: PortalRecord) => row.kind === "comment" ? <DataTableText primary={row.parentId ? "回复" : "文章评论"} secondary={"文章 v" + row.contentRevision} /> : row.kind === "report" && <ShortCode value={row.commentId} /> },
        { key: "decision", title: kind === "comment" ? "审核意见" : "处理结果", ...columnRole.text(168), render: (_: unknown, row: PortalRecord) => (row.kind === "comment" ? row.moderationNote : row.kind === "report" ? row.resolution : null) || "—" },
      ]),
      ...(kind !== "content" ? [{ key: "created", title: kind === "category" ? "创建时间" : "提交时间", ...columnRole.dateTime(156), render: (_: unknown, row: PortalRecord) => <TabularText>{shortAt(row.createdAt)}</TabularText> }] : []),
      { key: "state", title: "状态", ...columnRole.status(108), render: (_, row) => <StatusPill tone={portalStateTone(row)}>{portalStateText(row)}</StatusPill> },
      { key: "updatedAt", ...columnRole.dateTime(148), title: "更新时间", render: (_, row) => <TabularText>{shortAt(row.updatedAt)}</TabularText> },
      { ...columnRole.actions(96), title: "操作", render: (_, row) => <RowActions>{row.kind === "category"
        ? (can("portal:manage") ? <RowAction onClick={() => navigate("portal-category", { id: row.id })}>编辑分类</RowAction> : null)
        : <RowAction onClick={() => navigate("portal-detail", { kind: row.kind, id: row.id })}>查看详情</RowAction>}</RowActions> },
    ]} />
  </CorePage>;
}
export function portalPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "client-channels", path: "/client-channels", title: "客户端渠道管理", menu: { order: 1 },
    permissions: [...permit("platform-operations:read"), ...permit("portal:read")], component: ChannelPage },
    { id: "portal", path: "/portal", title: "官网内容与合作", menu: { order: 4 }, permissions: permit("portal:read"), component: PortalHome },
    { id: "portal-edit", path: "/portal/edit/:id", title: "编辑官网内容", parent: "portal", permissions: permit("portal:read"), component: PortalEditorPage },
    { id: "portal-detail", path: "/portal/records/:kind/:id", title: "官网资料与办理", parent: "portal", permissions: permit("portal:read"), component: PortalDetailPage },
    { id: "portal-schedules", path: "/portal/content/:id/schedules", title: "定时发布", parent: "portal", permissions: permit("portal:read"), component: PortalSchedulesPage },
    { id: "portal-category", path: "/portal/categories/:id", title: "内容分类", parent: "portal", permissions: permit("portal:manage"), component: PortalCategoryPage }];
}

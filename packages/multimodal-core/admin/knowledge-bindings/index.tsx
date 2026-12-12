/** 普通知识来源管理贡献，中心合入原Shell/Router；不另建认证、缓存或主题。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, FileText } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, DataTableText, Input, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, ListFilterItem, type DataTableStatusTone, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { BindingPage, type KnowledgeBinding } from "../../src/knowledge-bindings/contracts";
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
import { destination, permit, projections, states, useBindingNavigation } from "./shared";
import { KnowledgeBindingEditorPage } from "./editor";
import { KnowledgeBindingDetailPage } from "./detail";

const bindingTone = (state: string): DataTableStatusTone => {
  if (state === "active") return "success";
  if (state === "draft" || state === "pending") return "warning";
  if (state === "retired" || state === "disabled") return "error";
  return "neutral";
};

function KnowledgeBindingsPage() {
  const { request, queryKey } = useCoreRequest(), { navigate } = useBindingNavigation();
  const [categoryId, setCategoryId] = useState(""), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const [projection, setProjection] = useState<string>(), [state, setState] = useState<string>();
  const key = [...queryKey, "knowledge-bindings", categoryId, projection, state, offset, limit];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => BindingPage.parse(await request("/knowledge-bindings", {
    signal, params: { offset, limit, categoryId: categoryId || undefined, projection, state } })) });
  const cardView: ListCard<KnowledgeBinding> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.document.documentId,
    subtitle: row => `文档 v${row.document.documentVersion} · 来源 v${row.source.contentRevision}`,
    status: row => <>
      <StatusPill tone={bindingTone(row.state)}>{states[row.state]}</StatusPill>
      <CardBadge>{projections[row.projection]}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={BookOpen}>知识文档：<ShortCode value={row.document.documentId} /> · v{row.document.documentVersion}</CardMetaRow>
          <CardMetaRow icon={FileText} muted>发布来源：<ShortCode value={row.source.contentId} /> · v{row.source.contentRevision}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="更新时间" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="知识来源绑定">
        <CardFacts items={[
          { label: "知识文档", value: row.document.documentId },
          { label: "文档版本", value: `v${row.document.documentVersion}` },
          { label: "来源内容", value: row.source.contentId },
          { label: "来源版本", value: `v${row.source.contentRevision}` },
          { label: "知识用途", value: projections[row.projection] },
          { label: "绑定状态", value: states[row.state] },
          { label: "更新时间", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("knowledge-binding-detail", { id: row.id }))}>查看与办理</NativeButton>
    ),
  };
  return <CorePage title="知识来源" summary="登记已发布内容与知识文档的对应版本。" actions={[
    { id: "new", kind: "navigate", label: "登记来源", emphasis: "primary", to: destination("knowledge-binding-edit", { id: "new" }), permissions: permit("portal:manage") }
  ]}><MultimodalList<KnowledgeBinding> query={query} queryKey={key} rowKey="id" caption="知识来源" cardView={cardView}
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} controls={<>
      <ListFilterItem label="分类编号" active={Boolean(categoryId)}><Input aria-label="分类编号" placeholder="分类编号" value={categoryId} allowClear onChange={event => { setCategoryId(event.target.value); setOffset(0); }} /></ListFilterItem>
      <ListFilterItem label="知识用途" active={Boolean(projection)}><Select aria-label="知识用途" placeholder="全部用途" allowClear value={projection} options={Object.entries(projections).map(([value, label]) => ({ value, label }))} onChange={value => { setProjection(value); setOffset(0); }} /></ListFilterItem>
      <ListFilterItem label="状态" active={Boolean(state)}><Select aria-label="绑定状态" placeholder="全部状态" allowClear value={state} options={Object.entries(states).map(([value, label]) => ({ value, label }))} onChange={value => { setState(value); setOffset(0); }} /></ListFilterItem>
    </>} columns={[
      { title: "知识文档", key: "document", ...columnRole.primary(210), render: (_, row) => <DataTableText primary={<ShortCode value={row.document.documentId} />} secondary={`v${row.document.documentVersion}`} /> },
      { title: "来源", key: "source", ...columnRole.text(196), render: (_, row) => <DataTableText primary={<ShortCode value={row.source.contentId} />} secondary={`发布 v${row.source.contentRevision}`} /> },
      { title: "用途", key: "projection", ...columnRole.compact(108), render: (_, row) => projections[row.projection] },
      { title: "状态", key: "state", ...columnRole.status(100), render: (_, row) => <StatusPill tone={bindingTone(row.state)}>{states[row.state]}</StatusPill> },
      { title: "更新时间", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
      { title: "操作", ...columnRole.actions(104), render: (_, row) => <RowActions><RowAction onClick={() => navigate("knowledge-binding-detail", { id: row.id })}>查看与办理</RowAction></RowActions> }
    ]} /></CorePage>;
}
export function knowledgeBindingPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "knowledge-bindings", path: "/knowledge-bindings", title: "知识来源", menu: { order: 5 }, permissions: permit("portal:manage"), component: KnowledgeBindingsPage },
    { id: "knowledge-binding-edit", path: "/knowledge-bindings/edit/:id", title: "登记知识来源", parent: "knowledge-bindings", permissions: permit("portal:manage"), component: KnowledgeBindingEditorPage },
    { id: "knowledge-binding-detail", path: "/knowledge-bindings/:id", title: "知识来源绑定", parent: "knowledge-bindings", permissions: permit("portal:manage"), component: KnowledgeBindingDetailPage }
  ];
}

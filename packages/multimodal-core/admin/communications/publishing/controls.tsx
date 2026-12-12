/** 原发布者状态入口复用同一通知及详情路由；只显示原版本引用，不读取受限正文或另建撤回操作。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell, Clock, Layers } from "lucide-react";
import { CorePage, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DataTableText, ListFilterItem, RecordFacts, type DataTableStatusTone, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { parseNotificationControlPage, type NotificationControl } from "../../../src/communications/publishing/contracts";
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
} from "../../list-ui";
import { at, destination, options, publishingStates, usePublishingNavigation } from "./shared";

const controlTone: Record<NotificationControl["state"], DataTableStatusTone> = {
  draft: "neutral",
  pending_review: "warning",
  returned: "error",
  reviewed: "warning",
  published: "success",
  withdrawn: "error",
  deleted: "neutral",
};

export function NotificationControlsPage() {
  const { request, queryKey } = useCoreRequest(), { navigate } = usePublishingNavigation();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [state, setState] = useState<NotificationControl["state"]>();
  const key = [...queryKey, "notification-controls", offset, limit, state];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => parseNotificationControlPage(await request("/notification-controls", { params: { offset, limit, state }, signal })) });
  const data = !query.error && !query.isFetching ? query.data : undefined;
  const cardView: ListCard<NotificationControl> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.id,
    subtitle: row => `当前版本 v${row.revision} · ${row.enterpriseId ? "企业发布" : "公共运营"}`,
    status: row => <>
      <StatusPill tone={controlTone[row.state]}>{publishingStates[row.state]}</StatusPill>
      <CardBadge>v{row.revision}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Bell}>{row.publication ? `原发布版本 v${row.publication.revision}` : "尚未发布"}</CardMetaRow>
          <CardMetaRow icon={Layers} muted>{row.enterpriseId ? <>发布主体：<ShortCode value={row.enterpriseId} /></> : "发布主体：公共运营"}</CardMetaRow>
          {row.publication?.withdrawnAt && <CardMetaRow icon={Clock} muted>原撤回：{shortAt(row.publication.withdrawnAt)}</CardMetaRow>}
        </CardMetaList>
        <CardDividerRow label="最近更新" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="原发布状态">
        <CardFacts items={[
          { label: "原通知引用", value: row.id },
          { label: "发布主体", value: row.enterpriseId ?? "公共运营" },
          { label: "当前版本", value: `v${row.revision}` },
          { label: "原状态", value: publishingStates[row.state] },
          { label: "原发布版本", value: row.publication ? `v${row.publication.revision}` : "尚未发布" },
          { label: "原投递操作", value: row.publication?.operationId ?? "尚无原投递操作" },
          { label: "原撤回时间", value: shortAt(row.publication?.withdrawnAt) },
          { label: "最近更新", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" disabled={query.isFetching} onClick={() => afterClose(() => navigate("notification-detail", { recordId: row.id }))}>查看状态</NativeButton>
    ),
  };
  return <CorePage actions={[{ id: "back", label: "通知发布", kind: "navigate", slot: "navigation", to: destination("notification-publishing") }]}>
    <MultimodalList<NotificationControl> query={{ ...query, data }} queryKey={key} rowKey="id" caption="通知发布状态" cardView={cardView}
      pagination={{ offset, limit, onChange: (nextOffset, nextLimit) => { setOffset(nextOffset); setLimit(nextLimit); } }}
      controls={<ListFilterItem label="原状态" active={Boolean(state)}><Select placeholder="全部原状态" value={state} options={options(publishingStates)} allowClear onChange={value => { setState(value); setOffset(0); }} /></ListFilterItem>}
      columns={[
        { title: "通知引用", key: "notification", ...columnRole.primary(220), render: (_, row) => <DataTableText primary={<ShortCode value={row.id} />} secondary={`当前版本 v${row.revision} · ${row.enterpriseId ? "企业发布" : "公共运营"}`} /> },
        { title: "原状态", dataIndex: "state", ...columnRole.status(108), render: value => <StatusPill tone={controlTone[value as NotificationControl["state"]]}>{publishingStates[value as NotificationControl["state"]]}</StatusPill> },
        { title: "原发布版本", key: "publication", ...columnRole.compact(108), render: (_, row) => <TabularText>{row.publication ? `v${row.publication.revision}` : "尚未发布"}</TabularText> },
        { title: "最近更新", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction disabled={query.isFetching} onClick={() => navigate("notification-detail", { recordId: row.id })}>查看状态</RowAction></RowActions> }
      ]} />
  </CorePage>;
}

export function NotificationControlFacts({ control }: { control: NotificationControl }) {
  return <RecordFacts items={[
    { key: "notification", label: "原通知", value: control.id }, { key: "enterprise", label: "发布主体", value: control.enterpriseId ?? "公共运营" },
    { key: "revision", label: "当前版本", value: `v${control.revision}` }, { key: "state", label: "原状态", value: <StatusPill tone={controlTone[control.state]}>{publishingStates[control.state]}</StatusPill> },
    { key: "updated", label: "最近更新", value: shortAt(control.updatedAt) },
    { key: "publication", label: "原发布版本", value: control.publication?.revision ?? "尚未发布" },
    { key: "operation", label: "原投递操作", value: control.publication?.operationId ?? "尚无原投递操作" },
    { key: "withdrawn", label: "原撤回时间", value: at(control.publication?.withdrawnAt ?? null) }
  ]} />;
}

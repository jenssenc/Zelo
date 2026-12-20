/** 发布者回查原版本表与原投递收据；历史仅供核对，不恢复通知、不重发业务动作。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CoreList, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, Button, DataTableStatus, DataTableText, ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { NotificationVersionQuery, parseNotificationVersionPage, type NotificationDraft } from "../../../src/communications/publishing/contracts";
import { at, publishingStates } from "./shared";
import { NotificationPublicationOriginalReceipt } from "./receipt";
const title = (value: NotificationDraft) => value.review?.preview.title ?? value.prepared?.preview.title ?? value.selection.content?.title ?? value.selection.intent;

export function NotificationVersionHistory({ notification, disabled = false, onBusyChange }: {
  notification: NotificationDraft; disabled?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  const { request, queryKey } = useCoreRequest();
  const [opened, setOpened] = useState(false), [offset, setOffset] = useState(0), [limit, setLimit] = useState(10);
  const [selectedRevision, setSelectedRevision] = useState<number>(), [checkingOriginal, setCheckingOriginal] = useState(false);
  const key = [...queryKey, "notification-versions", notification.id, notification.revision, offset, limit];
  const query = useQuery({ queryKey: key, enabled: opened && !disabled, refetchOnWindowFocus: false, queryFn: async ({ signal }) => {
    const params = NotificationVersionQuery.parse({ currentRevision: notification.revision, offset, limit });
    return parseNotificationVersionPage(notification, await request(`/notifications/${notification.id}/versions`, { params, signal }));
  } });
  useEffect(() => { onBusyChange?.(query.isFetching || checkingOriginal); }, [onBusyChange, query.isFetching, checkingOriginal]);
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);
  const reload = async () => {
    if (disabled || checkingOriginal) throw new Error("通知或原收据正在办理，请稍后回查版本");
    setOpened(true);
    const result = await query.refetch({ throwOnError: true });
    if (!result.data) throw new Error("尚未取得原通知版本");
    return result.data;
  };
  const page = !disabled && !query.error && !query.isFetching ? query.data : undefined;
  const selected = page?.rows.find(value => value.revision === selectedRevision);
  const preview = selected?.review?.preview ?? selected?.prepared?.preview;
  return <ListSection title="历史办理版本" extra={<ActionButton key={JSON.stringify(key)} label={opened ? "重新读取版本" : "查看历史版本"}
    successLabel="已读取原版本" variant="secondary" intent="refresh" disabled={disabled || checkingOriginal} pending={query.isFetching} onAction={reload} />}>
    {opened && !disabled && <CoreList<NotificationDraft> query={{ ...query, data: page, isPending: query.isPending || query.isFetching && !page }} queryKey={key} rowKey="revision"
      pagination={{ offset, limit, onChange: (nextOffset, nextLimit) => { setOffset(nextOffset); setLimit(nextLimit); setSelectedRevision(undefined); } }}
      columns={[
        { title: "记录版本", dataIndex: "revision" },
        { title: "通知材料", key: "title", render: (_, value) => <DataTableText primary={title(value)} secondary={value.correction ?? undefined} /> },
        { title: "当时状态", dataIndex: "state", render: value => <DataTableStatus variant="soft" tone="neutral">{publishingStates[value as NotificationDraft["state"]]}</DataTableStatus> },
        { title: "记录时间", dataIndex: "updatedAt", render: value => at(value) },
        { title: "操作", key: "view", render: (_, value) => <Button disabled={query.isFetching || checkingOriginal} onClick={() => setSelectedRevision(value.revision)}>查看记录</Button> }
      ]} />}
    {selected && <ListSection title={`版本 ${selected.revision} 的原记录`}>
      <RecordFacts items={[
        { key: "state", label: "当时状态", value: publishingStates[selected.state] },
        { key: "actor", label: "记录人", value: selected.updatedBy }, { key: "time", label: "记录时间", value: at(selected.updatedAt) },
        { key: "title", label: "标题", value: title(selected) }, { key: "text", label: "本版材料", value: preview?.text ?? selected.selection.content?.text ?? "尚无原审核正文" },
        { key: "correction", label: "更正说明", value: selected.correction ?? "无" },
        { key: "reviewer", label: "原审核人", value: selected.review?.reviewedBy ?? "尚未审核" },
        { key: "review-request", label: "原审核申请", value: selected.reviewRequest ? `${selected.reviewRequest.operationId} · 版本 ${selected.reviewRequest.revision}` : "尚无独立申请" },
        { key: "review-return", label: "退回人及意见", value: selected.reviewReturn ? `${selected.reviewReturn.returnedBy} · ${selected.reviewReturn.reason}` : "无" },
        { key: "withdrawal", label: "撤回依据", value: selected.publication?.reason ?? "无" }
      ]} />
      {selected.publication && <NotificationPublicationOriginalReceipt key={`${selected.id}:${selected.revision}`} notification={selected}
        disabled={disabled || query.isFetching} onBusyChange={setCheckingOriginal} />}
    </ListSection>}
  </ListSection>;
}

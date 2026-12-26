/** 普通页面按已读通知/订阅的原操作号核唯一通讯收据；没有收据不表示未执行，不触发重试写入。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, QueryState, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, ListSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { parseNotificationPublicationControlReceipt, parseNotificationPublicationReceipt, parseReportSubscriptionOriginalReceipt, parseReportSubscriptionPauseReceipt,
  type NotificationControl, type NotificationDraft, type ReportSubscription, type ReportSubscriptionControl, type PublishingReceiptLookup } from "../../../src/communications/publishing/contracts";

export function NotificationPublicationOriginalReceipt({ notification, disabled = false, onBusyChange }: {
  notification: NotificationDraft | NotificationControl; disabled?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  const { request, queryKey } = useCoreRequest(), publication = notification.publication, full = "selection" in notification;
  const key = [...queryKey, "notification-publication-original", notification.tenantId, notification.enterpriseId, notification.id, notification.revision,
    publication?.revision, publication?.operationId, full ? "full" : "control"];
  const identity = JSON.stringify(key), [requested, setRequested] = useState<string>();
  const query = useQuery({ queryKey: key, enabled: false, queryFn: async ({ signal }) => {
    if (!publication) throw new Error("该通知尚无原投递记录");
    const response = await request(`/publishing-operations/${publication.operationId}`, { signal });
    return full ? parseNotificationPublicationReceipt(notification, response) : parseNotificationPublicationControlReceipt(notification, response);
  } });
  useEffect(() => { onBusyChange?.(query.isFetching); }, [onBusyChange, query.isFetching]);
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);
  const lookup = async () => {
    if (disabled) throw new Error("通知正在办理，请稍后核对原投递");
    setRequested(identity);
    const result = await query.refetch({ throwOnError: true });
    if (result.data?.status !== "recorded") throw new Error("尚未取得原投递收据，请保留原操作号继续核对");
    return result.data;
  };
  const displayed = requested === identity && !disabled && !query.error && !query.isFetching && !query.isPlaceholderData ? query.data : undefined;
  if (!publication) return null;
  return <ListSection title="原投递记录核对" extra={<ActionButton key={identity} label="核对原投递" successLabel="已核对原投递收据" variant="secondary"
    intent="refresh" disabled={disabled} pending={query.isFetching} onAction={lookup} />}>
    <RecordFacts items={[{ key: "operation", label: "原投递操作", value: publication.operationId },
      { key: "publication-version", label: "原发布版本", value: publication.revision }]} />
    {requested === identity && <QueryState loading={query.isFetching} error={query.error} onRetry={lookup} transitionKey={identity}>
      {displayed?.status === "unavailable" && <Alert type="warning" title="原投递结果待核对" description="尚未取得原收据，不表示未执行；请保留该原操作号继续核对。" />}
      {displayed?.status === "recorded" && <RecordFacts items={[
        { key: "version", label: "收据版本", value: displayed.receipt.communications.revision },
        { key: "state", label: "原投递实际状态", value: "站内接收记录已写入" },
        ...(full ? [{ key: "recipients", label: "原站内接收人数", value: displayed.receipt.communications.recipients }] : [])
      ]} />}
    </QueryState>}
  </ListSection>;
}

type ReportReceiptIdentity = ReportSubscription | ReportSubscriptionControl;
/** 同一原号查询供详情、编辑及原收据组件共用；查询结果只用于准备围栏，不新增操作恢复或授权。 */
function useReportOriginalReceipt(subscription: ReportReceiptIdentity | undefined,
  validate: (input: unknown) => ReturnType<typeof PublishingReceiptLookup.parse>, enabled = false) {
  const { request, queryKey } = useCoreRequest();
  const enterpriseId = subscription && ("criteria" in subscription ? subscription.criteria.enterpriseId : subscription.enterpriseId);
  const key = [...queryKey, "report-subscription-original", subscription?.tenantId, subscription?.userId, subscription?.audience, enterpriseId,
    subscription?.id, subscription?.revision, subscription?.operationId, subscription?.state];
  const identity = JSON.stringify(key);
  const query = useQuery({ queryKey: key, enabled: enabled && Boolean(subscription), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    if (!subscription) throw new Error("尚未读取原订阅，不能核对原操作");
    return validate(await request(`/publishing-operations/${subscription.operationId}`, { signal }));
  } });
  return { identity, query };
}
export function useReportSubscriptionOriginalReceipt(subscription: ReportSubscription | undefined, enabled = true) {
  const original = useReportOriginalReceipt(subscription, input => {
    if (!subscription) throw new Error("尚未读取原订阅，不能核对原操作");
    return parseReportSubscriptionOriginalReceipt(subscription, input);
  }, enabled);
  return { ...original, ready: Boolean(subscription && enabled && !original.query.error && !original.query.isFetching
    && !original.query.isPlaceholderData && original.query.data?.status === "recorded") };
}
function ReportOriginalReceipt({ subscription, disabled = false, lookupDisabled = false, autoCheck = false, validate, onBusyChange }: {
  subscription: ReportReceiptIdentity; disabled?: boolean; lookupDisabled?: boolean; autoCheck?: boolean;
  validate(input: unknown): ReturnType<typeof PublishingReceiptLookup.parse>; onBusyChange?: (busy: boolean) => void;
}) {
  const { identity, query } = useReportOriginalReceipt(subscription, validate, autoCheck && !disabled);
  const [requested, setRequested] = useState<string>();
  useEffect(() => { onBusyChange?.(query.isFetching); }, [onBusyChange, query.isFetching]);
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);
  const lookup = async () => {
    if (disabled || lookupDisabled) throw new Error("订阅正在办理，请稍后核对原操作。");
    setRequested(identity);
    const result = await query.refetch({ throwOnError: true });
    if (result.data?.status !== "recorded") throw new Error("尚未取得原收据，不能据此重复提交订阅。");
    return result.data;
  };
  const displayed = (autoCheck || requested === identity) && !disabled && !query.error && !query.isFetching && !query.isPlaceholderData ? query.data : undefined;
  return <ListSection title="原操作核对" extra={<ActionButton key={identity} label="核对原操作" successLabel="已核对原收据" variant="secondary"
    intent="refresh" disabled={disabled || lookupDisabled} pending={query.isFetching} onAction={lookup} />}>
    <RecordFacts items={[{ key: "operation", label: "原操作", value: subscription.operationId }]} />
    {(autoCheck || requested === identity) && <QueryState loading={query.isFetching || autoCheck && !disabled && query.isPending} error={query.error} onRetry={lookup} transitionKey={identity}>
      {displayed?.status === "unavailable" && <Alert type="warning" title="原结果待核对" description="尚未取得原收据，不表示未执行；请保留该原操作号继续核对。" />}
      {displayed?.status === "recorded" && <RecordFacts items={[
        { key: "version", label: "记录版本", value: displayed.receipt.communications.revision },
        { key: "state", label: "实际状态", value: subscription.state === "draft" ? "草稿已保存，尚未确认" : subscription.state === "active" ? "订阅确认已记录" : "暂停已记录" }
      ]} />}
    </QueryState>}
  </ListSection>;
}
export function ReportSubscriptionOriginalReceipt({ subscription, disabled = false, lookupDisabled, autoCheck = false, onBusyChange }: {
  subscription: ReportSubscription; disabled?: boolean; lookupDisabled?: boolean; autoCheck?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  return <ReportOriginalReceipt subscription={subscription} disabled={disabled} lookupDisabled={lookupDisabled} autoCheck={autoCheck}
    onBusyChange={onBusyChange} validate={input => parseReportSubscriptionOriginalReceipt(subscription, input)} />;
}
export function ReportSubscriptionPauseReceipt({ control, disabled = false, onBusyChange }: {
  control: ReportSubscriptionControl; disabled?: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  if (control.state !== "paused") return null;
  return <ReportOriginalReceipt subscription={control} disabled={disabled} onBusyChange={onBusyChange} validate={input => parseReportSubscriptionPauseReceipt(control, input)} />;
}

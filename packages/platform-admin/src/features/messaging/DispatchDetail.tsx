/** 邮件预览复用原UIArc抽屉与Tabs，srcDoc为服务端安全模板并禁止脚本/导航。 */
import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TenantDispatchRow, TenantDispatchStatus } from "@rental-os/platform-contracts";
import { useLocale } from "../../app/locale";
import { ActionButton, Alert, Button, DataTableStatus, Drawer, Tabs } from "../../components/ui";
import { Info, Mail, MessageSquare } from "lucide-react";
import { QueryState } from "../../components/QueryState";
import { RecordFacts } from "../../components/RecordFacts";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { useTenantMessagingApi } from "./client";
import { hasTenantMessagingPermission } from "./messagingAccess";
import styles from "./Dispatch.module.css";

export const DISPATCH_STATUS_LABELS: Record<TenantDispatchStatus, string> = {
  queued: "待发送", sent: "已受理", delivery_pending: "等待回执", delivered: "已送达", delivery_failed: "送达失败", failed: "发送失败",
  delivery_uncertain: "结果待核对", simulated: "模拟发送", simulation_failed: "模拟失败"
};
export function DispatchStatus({ value }: { value: TenantDispatchStatus }) {
  const { t } = useLocale();
  const tone = value === "delivered" ? "success" : ["failed", "delivery_failed", "simulation_failed"].includes(value) ? "error"
    : ["delivery_uncertain", "delivery_pending"].includes(value) ? "warning" : value === "sent" ? "info" : "neutral";
  return <DataTableStatus variant="soft" tone={tone}>{t(DISPATCH_STATUS_LABELS[value])}</DataTableStatus>;
}
export function DispatchDetail({ selected, onClose, businessScopeLabel = "业务范围" }: { selected?: TenantDispatchRow; onClose: () => void; businessScopeLabel?: string }) {
  const { t, locale } = useLocale();
  const { tenant, user, sessionVerified } = useAdminSession();
  const runtime = useAdminRuntime();
  const api = useTenantMessagingApi();
  const allowed = sessionVerified && !!tenant?.tenantId && hasTenantMessagingPermission(user, "system:integration:manage");
  const lastChannel = useRef(selected?.channel);
  const [tab, setTab] = useState<string>();
  useLayoutEffect(() => { setTab(undefined); }, [selected?.source, selected?.id, selected?.channel]);
  useLayoutEffect(() => { if (selected) lastChannel.current = selected.channel; }, [selected]);
  const email = (selected?.channel ?? lastChannel.current) === "email";
  const identity = [runtime.currentSessionEpoch(), tenant?.tenantId, user?.id, user?.tenantMembership, selected?.source, selected?.id, selected?.channel];
  const detail = useQuery({ queryKey: ["tenant-dispatch-detail", ...identity], gcTime: 0, retry: false, refetchOnWindowFocus: false,
    enabled: allowed && Boolean(selected), queryFn: async ({ signal }) => {
      if (!selected) throw Error("DISPATCH_UNAVAILABLE");
      const value = await api.dispatchDetail(selected.source, selected.id, selected.channel, signal);
      if (signal.aborted || value.id !== selected.id || value.channel !== selected.channel || value.source !== selected.source)
        throw Error("DISPATCH_UNAVAILABLE");
      return value;
    } });
  const data = allowed && selected && detail.isSuccess && !detail.isFetching ? detail.data : undefined;
  const uncertain = data?.status === 'delivery_uncertain' || data?.status === 'delivery_pending' || data?.status === 'queued';
  return <Drawer title={t("寄件详情")}
    headerDescription={t("寄件中心") + " / " + t(email ? "邮件" : "短信")}
    headerIcon={<span className="uxd-symbol" data-tone={email ? undefined : "violet"} aria-hidden="true">{email ? <Mail size={18} /> : <MessageSquare size={18} />}</span>}
    className={styles.drawer} open={allowed && Boolean(selected)} size={680} destroyOnHidden onClose={onClose}
    footer={<Button onClick={onClose}>{t("返回列表")}</Button>}>
    <QueryState transitionKey={JSON.stringify(identity)} hasData={!!data || detail.isFetching && !!detail.data}
      loading={detail.isPending || detail.isFetching} error={detail.error} onRetry={() => detail.refetch({ throwOnError: true })}>
      {detail.isFetching && !detail.isPending && <p role="status">{t('正在核对原投递记录')}</p>}
      {data && <div className={styles.detail}>
        <div className={styles.messageHeading}><h2>{data.subject}</h2><DispatchStatus value={data.status} /></div>
        <RecordFacts layout="inline" items={[
          { key: "recipient", label: "收件人", value: data.recipient }, { key: "sender", label: "发件人", value: data.sender ?? "—" },
          { key: "workspace", label: businessScopeLabel, value: data.workspaceName ?? t("租户通知") }, { key: "provider", label: "发送服务", value: data.provider },
          { key: "sentAt", label: "发送时间", value: data.sentAt ? new Date(data.sentAt).toLocaleString(locale) : t("暂未确认") },
          { key: "attempts", label: "发送次数", value: locale === "en-US" ? String(data.attempts) : `${data.attempts} 次` }, { key: "template", label: "模板版本", value: data.templateVersion ?? "—" },
          { key: "business", label: "关联对象", value: data.businessId ?? "—" }
        ]} />
        {data.errorMessage && <Alert type="error" showIcon
          title={t(email ? "邮箱服务未接受这次请求" : "短信服务未接受这次请求")}
          description={data.errorMessage} />}
        {uncertain && <div className={styles.pending} role="status">
          <span>{t('尚未确认送达。核对原记录不会重新发送。')}</span>
          <ActionButton variant="secondary" label={t('核对原投递')} onAction={() => detail.refetch({ throwOnError: true })} />
        </div>}
        {data.status === "sent" && <p className={styles.note}><Info size={15} aria-hidden="true"/>{t("已受理表示邮箱或短信服务器接受请求，不代表收件人已收到或阅读。")}</p>}
        {data.channel === "email" && !data.renderedHtml && <p className={styles.note}>{t("此历史邮件仅保留正文，未保存邮件样式。")}</p>}
        <Tabs className="uxd-section-tabs" activeKey={tab === "delivery" || tab === "text" ? tab
          : tab === "preview" && data.channel === "email" && data.renderedHtml ? tab
          : data.status === "delivery_uncertain" ? "delivery" : data.channel === "email" && data.renderedHtml ? "preview" : "text"}
          onChange={setTab} items={[
          ...(data.channel === "email" && data.renderedHtml ? [{ key: "preview", label: t("邮件预览"), children:
            <iframe className={styles.email} title={t("邮件内容预览")} sandbox="" referrerPolicy="no-referrer" srcDoc={data.renderedHtml} /> }] : []),
          { key: "text", label: t("正文"), children: <div className={styles.text}>{data.renderedText}</div> },
          { key: "delivery", label: t("投递信息"), children: <RecordFacts layout="rows" items={[
            { key: "id", label: "寄件编号", value: data.id }, { key: "providerMessageId", label: "服务商消息号", value: data.providerMessageId ?? "—" },
            { key: "createdAt", label: "创建时间", value: new Date(data.createdAt).toLocaleString(locale) }
          ]} /> }
        ]} />
      </div>}
    </QueryState>
  </Drawer>;
}

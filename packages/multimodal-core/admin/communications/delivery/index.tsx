/** 普通短信办理薄贡献；只有原事件入口，不采集号码、不管理供应商，状态来自公共投递原记录。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, CorePage, UnsavedChangesGuard, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableText, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { SmsPage, SmsReceipt, SmsReceiptLookup, type SmsView } from "../../../src/communications/delivery/contracts";
import { columnRole, MultimodalList, RowAction, RowActions, shortAt, StatusPill, TabularText } from "../../list-ui";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../../transport-resources/operation";
import { destination, permit, useCommunicationNavigation } from "../shared";
const states = { queued: "待发送", not_configured: "未配置", not_connected: "能力未接入", blocked: "未获发送许可", delivery_uncertain: "原结果待核",
  accepted: "渠道已受理", pending: "送达回执待核", delivered: "已确认送达", failed: "已确认失败" };
const smsTone: Record<keyof typeof states, DataTableStatusTone> = {
  queued: "neutral", not_configured: "neutral", not_connected: "neutral", blocked: "error",
  delivery_uncertain: "warning", accepted: "info", pending: "warning", delivered: "success", failed: "error",
};
const reasons = { configuration_missing: "尚未配置主体短信渠道", template_unavailable: "原模板或审核依据不可用", consent_missing: "未获当前短信许可",
  recipient_unavailable: "原手机号权威不可用", dispatch_fence_missing: "固定配置发送接点未接入", public_runtime_missing: "公共短信运行未装配",
  source_changed: "原业务或授权已变化", provider_result_unknown: "原渠道结果待核", original_provider_id_missing: "尚无原服务商回执号",
  provider_rejected: "服务商确认失败", receipt_conflict: "原回执出现矛盾，需核对" };
function SmsDeliveryContent({ eventId }: { eventId: string }) {
  const { request, queryKey } = useCoreRequest();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const [selected, setSelected] = useState<string>();
  const operation = useMultimodalOriginalOperation<SmsReceipt>({ module: "sms-delivery", receipt: value => SmsReceipt.parse(value),
    lookup: value => SmsReceiptLookup.parse(value), identity: value => ({ id: value.communications.eventId, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, eventId);
  const key = [...queryKey, "sms-deliveries", eventId];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => SmsPage.parse(await request(`/sms-deliveries/events/${encodeURIComponent(eventId)}`, { signal })) });
  const ready = operation.ready && !operation.busy && !operation.unknown && !operation.receipt && !query.isFetching && !query.error;
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", label: "返回消息", kind: "navigate", slot: "navigation", to: destination("messages") },
    { id: "refresh", label: "刷新状态", kind: "command", intent: "refresh", disabled: operation.busy,
      execute: async () => { const result = await query.refetch({ throwOnError: true }); if (!operation.unknown && operation.ready) operation.prepareNext(); return result; } }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原操作", kind: "command", execute: operation.reconcile });
  if (query.data?.canPrepare) actions.push({ id: "prepare", label: "核对并准备短信", kind: "command", disabled: !ready, permissions: permit("messages:manage"),
    confirmation: "按当前业务受众、短信许可及模板准备原短信？此步骤不发送短信，已派发项只保留原结果。",
    execute: () => operation.execute("/sms-deliveries/prepare", { eventId }) });
  return <CorePage actions={actions}><UnsavedChangesGuard dirty={operation.unknown} busy={operation.busy} />
    {operation.unknown && <Alert type="warning" title="原操作结果待核" description={`保留原操作 ${operation.operationId} 继续核对，不重新发送。`} />}
    {Boolean(operation.failure) && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure)} />}
    {operation.receipt && <Alert type="info" title="原短信操作已记录" description="刷新读取当前投递状态；渠道已受理与实际送达分别显示。" />}
    <MultimodalList<SmsView> query={{ ...query, data: query.data ? { ...query.data, rows: query.data.rows.slice(offset, offset + limit) } : undefined }} queryKey={key} rowKey="id" caption="业务短信投递"
      pagination={{ offset, limit, onChange: (page, size) => { setOffset(page); setLimit(size); } }} columns={[
        { title: "接收人", key: "recipient", ...columnRole.primary(180), render: (_, row) => <DataTableText primary={row.targetMasked ?? "原手机号未就绪"} secondary={row.recipient.audience === "client" ? "当前获权客户" : "当前获权后台成员"} /> },
        { title: "模板与渠道", key: "template", ...columnRole.text(176), render: (_, row) => <DataTableText primary={row.templateCode ?? "模板待配置"} secondary={row.provider ?? "渠道未配置"} /> },
        { title: "当前状态", key: "state", ...columnRole.text(200), render: (_, row) => <DataTableText primary={<StatusPill tone={smsTone[row.status]}>{states[row.status]}</StatusPill>} secondary={row.reason ? reasons[row.reason] : undefined} /> },
        { title: "最近查询", key: "query", ...columnRole.dateTime(156), render: (_, row) => <TabularText>{row.lastQueryStatus === "unknown" ? `查询待核 · ${shortAt(row.lastQueryAt)}` : shortAt(row.lastQueryAt)}</TabularText> },
        { title: "操作", ...columnRole.actions(148), render: (_, row) => <RowActions>
          {row.canDispatch && <RowAction disabled={!ready} onClick={() => setSelected(row.id)}>确认发送</RowAction>}
          {row.canQuery && <RowAction disabled={!ready} onClick={() => { void operation.execute("/sms-deliveries/query", { deliveryId: row.id, expectedRevision: row.revision }).catch(() => undefined); }}>查询原回执</RowAction>}
        </RowActions> }
      ]} />
    <SendConfirmation value={query.error ? undefined : query.data?.rows.find(row => row.id === selected && row.canDispatch)} ready={ready} onClose={() => setSelected(undefined)}
      onSend={async row => { await operation.execute("/sms-deliveries/dispatch", { deliveryId: row.id, expectedRevision: row.revision }); setSelected(undefined); }} />
  </CorePage>;
}
export function SmsDeliveriesPage() {
  const { params } = useCommunicationNavigation(), { queryKey } = useCoreRequest();
  return <SmsDeliveryContent key={JSON.stringify([...queryKey, params.eventId])} eventId={params.eventId} />;
}
function SendConfirmation({ value, ready, onClose, onSend }: { value?: SmsView; ready: boolean; onClose(): void; onSend(value: SmsView): Promise<void> }) {
  if (!value) return null;
  return <CorePage actions={[{ id: "send", label: "确认发送所选短信", kind: "command", emphasis: "primary", disabled: !ready, permissions: permit("messages:manage"),
    confirmation: `确认使用原模板向 ${value.targetMasked ?? "原获权接收人"} 发送一次业务短信？结果未知后只能查原记录。`, execute: () => onSend(value) },
    { id: "cancel", label: "取消选择", kind: "command", execute: async () => onClose() }]}><Alert type="info" title={`待确认：${value.templateCode ?? "业务短信"}`} /></CorePage>;
}
export function smsDeliveryPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "sms-deliveries", path: "/sms-deliveries/events/:eventId", title: "业务短信投递", parent: "messages", permissions: permit("messages:read"), component: SmsDeliveriesPage }];
}
export function smsDeliveryAction(eventId: string): CoreAdminPageAction<unknown> {
  return { id: "sms-deliveries", kind: "navigate", label: "短信投递状态", permissions: permit("messages:read"), to: destination("sms-deliveries", { eventId }) };
}

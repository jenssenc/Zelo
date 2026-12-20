/** 选定记录交接与客户读取贡献。会话、路由、表格、动作和呈现均消费底座正式适配。 */
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { type CoreAdminContribution } from "@rental-os/core-contracts";
import { CorePage, useCorePageHost, useCoreRequest, useLocale } from "@rental-os/platform-admin/core";
import { ActionButton, Alert, Button, DataTableText, FormSection, Input, ListSection, QueryState, Select, Table, Tabs } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CrmAttachmentContentSchema, CrmLeadRecordCandidatePageSchema, CrmLeadRecordHistoryPageSchema,
  type CrmLeadRecordCandidate, type CrmLeadRecordSelection, type CrmLeadRecordTransfer } from "@rental-os/crm-core/contracts";

function useText() { const { locale } = useLocale(); return (zh: string, en: string) => locale === "en-US" ? en : zh; }
const selectedCount = (value: CrmLeadRecordSelection) => value.activities.length + value.attachments.length;

export function LeadConversionRecordChoices({ leadId, capabilities, value, onChange, onUnavailable, disabled }: {
  leadId: string; capabilities: { activities: boolean; attachments: boolean; handoff: boolean };
  value: CrmLeadRecordSelection; onChange(value: CrmLeadRecordSelection): void; onUnavailable(value: boolean): void; disabled: boolean;
}) {
  const { request, queryKey } = useCoreRequest(), text = useText();
  const [kind, setKind] = useState<"activity" | "attachment">(capabilities.activities ? "activity" : "attachment");
  const [after, setAfter] = useState<string>();
  const query = useQuery({ queryKey: [...queryKey, "lead-conversion-records", leadId, kind, after],
    enabled: !disabled && (kind === "activity" ? capabilities.activities : capabilities.attachments),
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const result = CrmLeadRecordCandidatePageSchema.parse(await request(`/leads/${encodeURIComponent(leadId)}/conversion/records/query`,
        { method: "post", data: { kind, after, limit: 30 }, signal, retryAuthentication: false }));
      if (result.rows.some(row => row.kind !== kind || row.kind === "activity" && row.activity.scope.objectId !== leadId
        || row.kind === "attachment" && row.source.objectType === "lead" && row.source.objectId !== leadId)) throw Error("CRM record candidate mismatch");
      return result;
    } });
  const waiting = query.isPending || query.isFetching || Boolean(query.error);
  useEffect(() => { onUnavailable(selectedCount(value) > 0 && waiting); }, [value, waiting, onUnavailable]);
  useEffect(() => () => onUnavailable(false), [onUnavailable]);
  const choose = (row: CrmLeadRecordCandidate, action: "retain" | "customer", reason?: string) => {
    if (disabled || waiting || action === "customer" && !capabilities.handoff) throw Error("CRM record selection unavailable");
    if (row.kind === "activity") {
      const previous = value.activities.find(entry => entry.activityId === row.recordId);
      onChange({ ...value, activities: [...value.activities.filter(entry => entry.activityId !== row.recordId),
        ...(action === "customer" ? [{ activityId: row.recordId, expectedRevision: row.sourceRevision, action,
          reason: reason ?? (previous?.action === "customer" ? previous.reason : "") }] : [])] });
    } else {
      const previous = value.attachments.find(entry => entry.fileAssetId === row.recordId);
      onChange({ ...value, attachments: [...value.attachments.filter(entry => entry.fileAssetId !== row.recordId),
        ...(action === "customer" ? [{ fileAssetId: row.recordId, expectedHash: row.contentHash, action,
          reason: reason ?? (previous?.action === "customer" ? previous.reason : "") }] : [])] });
    }
  };
  const selection = (row: CrmLeadRecordCandidate) => row.kind === "activity"
    ? value.activities.find(entry => entry.activityId === row.recordId) : value.attachments.find(entry => entry.fileAssetId === row.recordId);
  const count = kind === "activity" ? value.activities.length : value.attachments.length;
  return <FormSection title={text("活动与附件逐条交接", "Activity and attachment handoff")}>
    <Alert type="info" title={text("未选记录留在原线索。选中活动只交接当前版本；其附件须另选。每类最多50条。", "Unselected records stay on the lead. Activity handoff covers the selected revision; select attachments separately. Up to 50 of each.")} />
    <Tabs className="uxd-section-tabs" activeKey={kind} onChange={next => { setKind(next as typeof kind); setAfter(undefined); }} items={[
      ...(capabilities.activities ? [{ key: "activity", label: text("活动", "Activities") }] : []),
      ...(capabilities.attachments ? [{ key: "attachment", label: text("附件", "Attachments") }] : [])
    ]} />
    <ActionButton label={text("重新读取", "Reload")} disabled={disabled || query.isFetching} onAction={async () => {
      const result = await query.refetch(); if (result.error) throw result.error;
    }} />
    {selectedCount(value) > 0 && <Button disabled={disabled} onClick={() => onChange({ activities: [], attachments: [] })}>
      {text(`保留全部原记录（已选${selectedCount(value)}条）`, `Keep all on lead (${selectedCount(value)} selected)`)}</Button>}
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={async () => {
      const result = await query.refetch(); if (result.error) throw result.error;
    }}>
      {query.data && !query.error && !query.isFetching && <Table<CrmLeadRecordCandidate> rowKey="recordId" pagination={false} dataSource={query.data.rows} columns={[
        { title: text("原记录", "Original record"), render: (_, row) => <DataTableText
          primary={row.kind === "activity" ? row.activity.summary : row.attachment.fileName}
          secondary={row.kind === "activity" ? `${row.activity.occurredAt} · ${text("修订", "Revision")} ${row.sourceRevision}`
            : text(row.source.objectType === "activity" ? "原活动附件" : "原线索附件", row.source.objectType === "activity" ? "Original activity attachment" : "Original lead attachment")} /> },
        { title: text("去向", "Destination"), render: (_, row) => <Select<"retain" | "customer"> value={selection(row)?.action ?? "retain"}
          disabled={disabled || waiting || !capabilities.handoff || count >= 50 && !selection(row)}
          onChange={action => choose(row, action)} options={[{ value: "retain", label: text("保留在原线索", "Keep on lead") },
            { value: "customer", label: text("明确交接给目标客户", "Hand off to target customer") }]} /> },
        { title: text("交接依据", "Handoff reason"), render: (_, row) => {
          const current = selection(row); return current?.action === "customer" ? <Input aria-label={text("交接依据", "Handoff reason")}
            value={current.reason} maxLength={240} disabled={disabled || waiting} onChange={event => choose(row, "customer", event.target.value)} /> : null;
        } }
      ]} />}
    </QueryState>
    {after && <Button disabled={disabled || waiting} onClick={() => setAfter(undefined)}>{text("第一页", "First page")}</Button>}
    {query.data?.next && !query.error && <Button disabled={disabled || waiting} onClick={() => setAfter(query.data!.next)}>{text("下一页", "Next page")}</Button>}
  </FormSection>;
}

function History() {
  const host = useCorePageHost(), { request, queryKey } = useCoreRequest(), text = useText(), { locale } = useLocale();
  const customerId = host.params!.customerId;
  const can = (resource: string, action: string) => host.canAccess(CRM_CORE_ID, [{ resource, action }]);
  const [kind, setKind] = useState<"activity" | "attachment">(can("activity", "read") ? "activity" : "attachment");
  const [after, setAfter] = useState<string>();
  const available = kind === "activity" ? can("activity", "read") : can("attachment", "read");
  const base = `/customers/${encodeURIComponent(customerId)}/lead-records`;
  const query = useQuery({ queryKey: [...queryKey, "customer-lead-records", customerId, kind, after], enabled: available,
    retry: false, refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const result = CrmLeadRecordHistoryPageSchema.parse(await request(`${base}/${kind === "activity" ? "activities" : "attachments"}/query`,
        { method: "post", data: { kind, after, limit: 30 }, signal, retryAuthentication: false }));
      // 原交接保持转化时的客户ID；当前查询和文件释放已由服务端核最终客户及合并来源。
      if (result.rows.some(row => row.record.kind !== kind)) throw Error("CRM transferred record mismatch");
      return result;
    } });
  const alive = useRef(false), downloadRequest = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; downloadRequest.current?.abort(); }; }, [host.lifetimeKey]);
  const download = async (row: CrmLeadRecordTransfer) => {
    if (row.record.kind !== "attachment" || !can("attachment", "download") || downloadRequest.current || !alive.current)
      throw Error("CRM transferred attachment unavailable");
    const controller = new AbortController(); downloadRequest.current = controller;
    try {
      const file = CrmAttachmentContentSchema.parse(await request(`${base}/attachments/${encodeURIComponent(row.record.recordId)}/content`,
        { method: "post", signal: controller.signal, timeout: 60_000, retryAuthentication: false }));
      const bytes = Uint8Array.from(atob(file.base64), char => char.charCodeAt(0));
      if (!alive.current || controller.signal.aborted || file.fileAssetId !== row.record.recordId || bytes.length !== file.sizeBytes)
        throw Error("CRM transferred attachment content mismatch");
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" })), link = document.createElement("a");
      link.href = url; link.download = file.fileName;
      try { document.body.append(link); link.click(); }
      finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
    } finally { downloadRequest.current = undefined; }
  };
  const time = (value: string) => new Date(value).toLocaleString(locale === "en-US" ? "en-US" : "zh-CN", { hour12: false });
  return <CorePage summary={text("仅显示在原转化中明确交接的记录；其他历史继续留在原线索", "Only records explicitly handed off in conversion are visible here")} actions={[
    { id: "back", kind: "navigate", label: text("客户详情", "Customer"), to: { coreId: CRM_CORE_ID, pageId: "customer-detail", params: { customerId } } },
    { id: "refresh", kind: "command", intent: "review", label: text("重新读取", "Reload"), disabled: query.isFetching || !available,
      execute: async () => { const result = await query.refetch(); if (result.error) throw result.error; } }
  ]}>
    <Tabs className="uxd-section-tabs" activeKey={kind} onChange={next => { setKind(next as typeof kind); setAfter(undefined); }} items={[
      ...(can("activity", "read") ? [{ key: "activity", label: text("活动", "Activities") }] : []),
      ...(can("attachment", "read") ? [{ key: "attachment", label: text("附件", "Attachments") }] : [])
    ]} />
    {!available ? <Alert type="info" title={text("当前缺少活动或附件读取权限", "Activity or attachment access is required")} /> :
      <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={async () => {
        const result = await query.refetch(); if (result.error) throw result.error;
      }}>
        {query.data && !query.error && !query.isFetching && <ListSection title={text("已交接记录", "Handed-off records")}>
          <Table<CrmLeadRecordTransfer> rowKey={row => `${row.conversionId}:${row.record.kind}:${row.record.recordId}`} dataSource={query.data.rows} pagination={false} columns={[
            { title: text("记录", "Record"), render: (_, row) => <DataTableText
              primary={row.record.kind === "activity" ? row.record.activity.summary : row.record.attachment.fileName}
              secondary={row.record.kind === "activity" ? `${time(row.record.activity.occurredAt)} · ${text("录入", "Recorded")} ${time(row.record.activity.recordedAt)} · ${text("修订", "Revision")} ${row.record.sourceRevision}`
                : `${row.record.attachment.mimeType} · ${row.record.attachment.sizeBytes} bytes`} /> },
            { title: text("交接", "Handoff"), render: (_, row) => <DataTableText primary={time(row.transferredAt)} secondary={row.reason} /> },
            { title: text("参与人", "Participants"), render: (_, row) => row.record.kind === "activity" ? row.record.activity.participants.join("、") : null },
            { title: text("操作", "Actions"), render: (_, row) => row.record.kind === "attachment" && can("attachment", "download")
              ? <ActionButton label={text("下载", "Download")} onAction={() => download(row)} /> : null }
          ]} />
        </ListSection>}
      </QueryState>}
    {after && <Button disabled={query.isFetching} onClick={() => setAfter(undefined)}>{text("第一页", "First page")}</Button>}
    {query.data?.next && !query.error && <Button disabled={query.isFetching} onClick={() => setAfter(query.data!.next)}>{text("下一页", "Next page")}</Button>}
  </CorePage>;
}
export function CrmLeadRecordHistoryPage() {
  const host = useCorePageHost(); return <History key={JSON.stringify([host.lifetimeKey, host.params?.customerId])} />;
}
export function crmLeadRecordHistoryPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "customer-lead-records", path: "/customers/:customerId/lead-records", title: { default: "线索交接记录", translations: { "en-US": "Lead handoff records" } },
    permissions: [{ resource: "customer", action: "read" }], component: CrmLeadRecordHistoryPage }];
}

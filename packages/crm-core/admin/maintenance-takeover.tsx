/** 人工接管的业务表单与原控制历史；会话、布局、确认和异步保存沿底座正式适配。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CoreList, UnsavedChangesGuard, useCoreForm, useLocale } from "@rental-os/platform-admin/core";
import { ConfirmAction, Form, FormSection, Input, SaveButton } from "@rental-os/platform-admin/ui";
import { TakeoverCrmMaintenanceSchema, CrmMaintenanceTakeoverHistorySchema, type CrmMaintenanceRecipe,
  type CrmMaintenanceReceipt, type CrmMaintenanceTakeover } from "@rental-os/crm-core/contracts";
import type { useMaintenanceOperation } from "./maintenance-operation";
type Operation = ReturnType<typeof useMaintenanceOperation<CrmMaintenanceReceipt>>;
export function MaintenanceTakeoverEditor({ recipe, operation, close }: { recipe: CrmMaintenanceRecipe; operation: Operation; close(): void }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [form] = Form.useForm<{ until: string; reason: string }>();
  const editor = useCoreForm({ form, permissions: [{ resource: "maintenance", action: "read" }, { resource: "automation", action: "read" }, { resource: "automation", action: "takeover" }],
    disabled: operation.blocked || !operation.can("takeover"), onSave: values => operation.dispatch("takeover", `/maintenance/${encodeURIComponent(recipe.id)}/takeover`, () =>
      TakeoverCrmMaintenanceSchema.parse({ operationId: crypto.randomUUID(), expectedRevision: recipe.revision, until: new Date(values.until).toISOString(), reason: values.reason })) });
  const disabled = editor.busy || operation.blocked || !operation.can("takeover");
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(operation.journal.pending)} busy={editor.busy || operation.busy} />
    <FormSection title={text("由本人接管原维护范围", "Take over the original maintenance scope")} description={text(
      `暂停本配方第${recipe.publication?.version ?? "—"}版的后续触发及其触达。已发送或待核结果保留原记录，期限到达后仍须明确恢复。`,
      `Pause subsequent triggers and outreach from version ${recipe.publication?.version ?? "—"}. Sent or unresolved results retain their records. Expiry still requires explicit resumption.`)}>
      <Form.Item name="until" label={text("计划接管至（本机时区）", "Planned takeover end in device time zone")} rules={[{ required: true }]}>
        <Input type="datetime-local" disabled={disabled} /></Form.Item>
      <Form.Item name="reason" label={text("接管原因", "Reason for takeover")} rules={[{ required: true }]}><Input.TextArea maxLength={240} disabled={disabled} /></Form.Item>
      <SaveButton form={form} onSave={editor.submit} disabled={disabled} label={text("接管并暂停", "Take over and pause")} />
      <ConfirmAction label={text("取消填写", "Cancel editing")} prompt={text("放弃当前未保存的接管内容？", "Discard the unsaved takeover?")}
        disabled={editor.busy || operation.busy} onConfirm={async () => close()} />
    </FormSection>
  </Form>;
}
export function MaintenanceTakeoverHistory({ id, revision, operation }: { id: string; revision: number; operation: Operation }) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), queryKey = [...operation.queryKey, "maintenance-takeovers", id, revision, offset, limit];
  const query = useQuery({ queryKey, enabled: operation.can("control-read"), retry: false, gcTime: 0, refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => CrmMaintenanceTakeoverHistorySchema.parse(await operation.request(`/maintenance/${encodeURIComponent(id)}/takeovers/query`, { method: "post", data: { offset, limit }, signal })) });
  if (!operation.can("control-read")) return null;
  return <CoreList query={query} queryKey={queryKey} rowKey={row => `${row.id}:${row.revision}`}
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: text("控制动作", "Control action"), render: (_, row: CrmMaintenanceTakeover) => row.state === "held" ? text("本人接管", "Owner takeover") : text("明确恢复", "Explicit resumption") },
      { title: text("记录时间", "Recorded at"), render: (_, row: CrmMaintenanceTakeover) => row.resumedAt ?? row.takenAt },
      { title: text("原维护版本", "Original maintenance version"), render: (_, row: CrmMaintenanceTakeover) => row.scope.version },
      { title: text("计划接管至", "Planned takeover end"), dataIndex: "until" },
      { title: text("恢复版本", "Resumed version"), render: (_, row: CrmMaintenanceTakeover) => row.resumedVersion ?? "—" },
      { title: text("原因", "Reason"), render: (_, row: CrmMaintenanceTakeover) => row.resumeReason ?? row.reason }
    ]} />;
}

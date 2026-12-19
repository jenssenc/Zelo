/** 原内容预约、取消与结果恢复页面；使用公共会话/Form/UI，结果未知时只核原操作。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { PortalContent } from "../../src/portal/contracts";
import { SchedulePortalPublication, CancelPortalPublication } from "../../src/portal/scheduled-publishing/contracts";
import { PortalScheduleList } from "../../src/portal-scheduling-http";
import { destination, permit, PortalOperationState, states, usePortalNavigation, usePortalOperation } from "./shared";

const labels = { scheduled: "待发布", published: "已发布", unknown: "原结果待核对", cancelled: "已取消", changed: "内容或计划已变更" };
type Values = { note: string };
export function PortalSchedulesPage() {
  const { params } = usePortalNavigation(), { queryKey } = useCoreRequest();
  return <Schedules key={JSON.stringify([queryKey, params.id])} id={params.id} />;
}
function Schedules({ id }: { id: string }) {
  const { request, queryKey } = useCoreRequest(), { can } = usePortalNavigation(), [form] = Form.useForm<Values>();
  const [cancelId, setCancelId] = useState<string | null>(null), operation = usePortalOperation(id);
  const content = useQuery({ queryKey: [...queryKey, "portal-schedule-content", id], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => PortalContent.parse(await request(`/portal/records/content/${id}`, { signal })) });
  const schedules = useQuery({ queryKey: [...queryKey, "portal-schedules", id], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => PortalScheduleList.parse(await request(`/portal/content/${id}/schedules`, { signal })) });
  const record = content.error ? undefined : content.data, rows = schedules.error ? undefined : schedules.data?.rows;
  const selected = rows?.find(row => row.confirmation.scheduleOperationId === cancelId);
  const permission = cancelId ? "portal:read" : "portal:publish";
  const future = record && Date.parse(record.publishAt) > Date.now() && Date.parse(record.publishAt) % 60_000 === 0;
  const pending = rows?.some(row => row.confirmation.revision === record?.revision && ["scheduled", "unknown"].includes(row.state));
  const blocked = !record || !rows || content.isFetching || schedules.isFetching || Boolean(content.error || schedules.error)
    || operation.busy || !operation.ready || operation.unknown || Boolean(operation.receipt);
  const disabled = blocked || !can(permission) || (cancelId ? !selected || !["scheduled", "changed", "unknown"].includes(selected.state)
    : record?.state !== "approved" || !future || Boolean(pending));
  const editor = useCoreForm({ form, disabled, permissions: permit(permission), onSave: async (values: Values) => {
    if (!record || !rows) throw new Error("请先读取当前内容和预约");
    if (cancelId) {
      if (!selected) throw new Error("原预约已变化，请重新读取");
      return operation.execute("/portal/schedules/cancel", CancelPortalPublication.parse({ operationId: crypto.randomUUID(), scheduleOperationId: cancelId, note: values.note }));
    }
    return operation.execute(`/portal/content/${id}/schedules`, SchedulePortalPublication.parse({ operationId: crypto.randomUUID(),
      publishOperationId: crypto.randomUUID(), expectedRevision: record.revision, note: values.note }));
  } });
  const refresh = async () => {
    await Promise.all([content.refetch({ throwOnError: true }), schedules.refetch({ throwOnError: true })]);
  };
  const reload = async () => {
    await refresh();
    operation.prepareNext(); setCancelId(null); form.resetFields(); editor.markClean();
  };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回内容", slot: "navigation",
    to: destination("portal-detail", { kind: "content", id }) }];
  if (!operation.unknown && !operation.receipt) actions.push({ id: "refresh", kind: "command", label: "刷新预约结果",
    disabled: operation.busy || editor.dirty || content.isFetching || schedules.isFetching, execute: refresh });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原操作", execute: () => operation.reconcile() });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前结果", execute: reload });
  else actions.push({ id: "confirm", kind: "command", label: cancelId ? "确认取消预约" : "确认定时发布", emphasis: "primary", disabled,
    confirmation: cancelId ? "确认停用这次预约？已派发的原结果仍需核对，已发布内容需单独撤回。" : `确认按审核版本在${record ? new Date(record.publishAt).toLocaleString() : "原时间"}发布？`,
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} name="portal-publication-schedule" layout="vertical" disabled={blocked} {...editor.formProps} initialValues={{ note: "" }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="定时发布" summary={record?.title} actions={actions}>
      <PortalOperationState operation={operation} error={editor.error} />
      <QueryState loading={content.isPending || schedules.isPending} error={content.error || schedules.error} onRetry={refresh}>
        {record && rows && <RecordDetailStack>
          <RecordFacts items={[{ key: "version", label: "当前内容", value: `版本 ${record.revision} · ${states[record.state]}` },
            { key: "publishAt", label: "审核发布时间", value: new Date(record.publishAt).toLocaleString() }]} />
          {!cancelId && record.state === "approved" && !future && <Alert type="info" title="需使用未来整分钟时间" description="请先修订并审核发布时间；当前时间已到时可从内容页即时发布。" />}
          {!operation.receipt && <FormSection title={cancelId ? "取消原预约" : "预约审核版本"}>
            {cancelId && <Alert type="info" title={selected ? `原预约：版本 ${selected.confirmation.revision} · ${new Date(selected.confirmation.publishAt).toLocaleString()}` : "原预约待重新读取"}
              description="取消阻止后续派发；已派发且结果未知时仍保留原发布号核对。" />}
            <Form.Item name="note" label="办理依据" rules={[{ required: true, whitespace: true, message: "请填写办理依据" }, { max: 2000 }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
            {cancelId && <Button disabled={blocked} onClick={() => setCancelId(null)}>返回预约办理</Button>}
          </FormSection>}
          <FormSection title="本人原预约"><Table dataSource={rows} rowKey={row => row.confirmation.scheduleOperationId} pagination={false}
            loading={schedules.isFetching} columns={[{ key: "version", title: "审核版本", render: (_, row) => row.confirmation.revision },
              { key: "at", title: "预约时间", render: (_, row) => new Date(row.confirmation.publishAt).toLocaleString() },
              { key: "state", title: "原预约结果", render: (_, row) => labels[row.state] },
              { key: "current", title: "当前内容", render: (_, row) => states[row.current.state] },
              { key: "actions", title: "操作", render: (_, row) => <Button disabled={blocked || !can("portal:read") || !["scheduled", "changed", "unknown"].includes(row.state)}
                onClick={() => setCancelId(row.confirmation.scheduleOperationId)}>取消预约</Button> }]} /></FormSection>
        </RecordDetailStack>}
      </QueryState>
    </CorePage>
  </Form>;
}

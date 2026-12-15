import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { NewsSubscriptionView } from "../../../src/communications/publishing/contracts";
import { destination, permit, PublishingFeedback, usePublishingOperation } from "./shared";
export function NewsCategorySubscriptionsPage() {
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<{ enabled: boolean; categoryIds: string[] }>(), operation = usePublishingOperation("news");
  const openedRevision = useRef(0);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "news-subscription"], queryFn: async ({ signal }) => NewsSubscriptionView.parse(await request("/news-subscription", { signal })) });
  useEffect(() => { if (query.data && !editor.dirty && !operation.busy && !operation.unknown) { openedRevision.current = query.data.subscription?.revision ?? 0; form.setFieldsValue({ enabled: query.data.subscription?.enabled ?? false, categoryIds: query.data.subscription?.categoryIds ?? [] }); } }, [query.data, form]);
  const disabled = !query.data || query.isFetching || Boolean(query.error) || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("messages:manage"), disabled, onSave: values => operation.execute("/news-subscription", {
    expectedRevision: openedRevision.current, enabled: values.enabled, categoryIds: values.categoryIds.length ? values.categoryIds : null
  }) });
  const refresh = async () => { await query.refetch({ throwOnError: true }); if (!operation.unknown) operation.prepareNext(); editor.markClean(); };
  const actions: CoreAdminPageAction<{ enabled: boolean; categoryIds: string[] }>[] = [
    { id: "back", label: "返回消息", kind: "navigate", slot: "navigation", to: destination("messages") },
    { id: "refresh", label: "重新读取", kind: "command", execute: refresh, disabled: editor.dirty || operation.busy },
    ...(operation.unknown ? [{ id: "reconcile", label: "核对原提交", kind: "command" as const, execute: operation.reconcile }]
      : [{ id: "save", label: "保存订阅", kind: "save" as const, emphasis: "primary" as const, form, onSave: editor.submit, disabled }])
  ];
  return <Form form={form} layout="vertical" {...editor.formProps}><CorePage actions={actions}>
    <PublishingFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty} busy={editor.busy || operation.busy} />
    <QueryState loading={query.isPending} error={query.error} onRetry={refresh}><FormSection title="本人新闻分类订阅">
      <Form.Item name="enabled" label="订阅状态" rules={[{ required: true }]}><Select options={[{ value: true, label: "订阅" }, { value: false, label: "停用" }]} /></Form.Item>
      <Form.Item name="categoryIds" label="新闻分类（留空接收全部分类）"><Select mode="multiple" options={(query.data?.categories ?? []).map(value => ({ value: value.id, label: value.label }))} /></Form.Item>
    </FormSection></QueryState>
  </CorePage></Form>;
}

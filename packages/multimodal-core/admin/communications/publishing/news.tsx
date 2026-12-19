/** 本人分类偏好沿原news行；目录失效只办理保留原范围的停用，未知结果仍留同一操作分区。 */
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { NewsSubscriptionControl, NewsSubscriptionView, SaveNewsSubscription, type NewsSubscription } from "../../../src/communications/publishing/contracts";
import { destination, permit, PublishingFeedback, usePublishingOperation } from "./shared";
type Values = { enabled: boolean; categoryScope?: "all" | "selected"; categoryIds?: string[] };
const fields = (value: NewsSubscription | null): Values => ({ enabled: value?.enabled ?? false,
  categoryScope: value ? value.categoryIds === null ? "all" : "selected" : undefined, categoryIds: value?.categoryIds ?? [] });
export function NewsCategorySubscriptionsPage() {
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = usePublishingOperation("news");
  const opened = useRef<{ scopeKey: string; subscription: NewsSubscription | null } | undefined>(undefined), scopeKey = JSON.stringify(queryKey);
  const submitted = useRef<{ operationId: typeof operation.operationId; expectedRevision: number; enabled: boolean; snapshot: string; matchesValidated: boolean; scopeKey: string; awaitingOriginal: boolean } | undefined>(undefined);
  const enabled = Form.useWatch("enabled", form), categoryScope = Form.useWatch("categoryScope", form);
  const query = useQuery({ queryKey: [...queryKey, "news-subscription"], queryFn: async ({ signal }) => NewsSubscriptionView.parse(await request("/news-subscription", { signal })) });
  const control = useQuery({ queryKey: [...queryKey, "news-subscription-control", query.errorUpdatedAt], enabled: Boolean(query.error),
    queryFn: async ({ signal }) => NewsSubscriptionControl.parse(await request("/news-subscription-control", { signal })) });
  const disabled = !query.data || query.isFetching || query.isPlaceholderData || Boolean(query.error) || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("messages:manage"), disabled, onSave: async values => {
    const original = opened.current;
    // null是已读到尚无订阅；未回填或已变化的原设置不能作为修订0提交，也不能覆盖未保存的分类选择。
    if (!original || original.scopeKey !== scopeKey || !query.data || query.error || query.isFetching || query.isPlaceholderData
      || JSON.stringify(original.subscription) !== JSON.stringify(query.data.subscription)) throw new Error("原新闻订阅的编辑依据已变化，请保留或放弃未保存调整后重新读取");
    if (values.enabled && !values.categoryScope) throw new Error("请明确选择全部分类或指定分类");
    const command = SaveNewsSubscription.omit({ operationId: true }).parse({ expectedRevision: original.subscription?.revision ?? 0, enabled: values.enabled,
      categoryIds: !values.enabled ? original.subscription?.categoryIds ?? null : values.categoryScope === "all" ? null : values.categoryIds ?? [] });
    const sent = { operationId: undefined, expectedRevision: command.expectedRevision, enabled: command.enabled,
      snapshot: JSON.stringify(form.getFieldsValue(true)), matchesValidated: JSON.stringify(form.getFieldsValue()) === JSON.stringify(values), scopeKey, awaitingOriginal: false };
    submitted.current = sent;
    try { return await operation.execute("/news-subscription", command); }
    catch (error) { sent.awaitingOriginal = true; throw error; }
  } });
  useEffect(() => {
    if (query.data && !query.error && !query.isFetching && !query.isPlaceholderData && !editor.dirty && !editor.busy && !operation.busy && !operation.unknown && !operation.receipt) {
      opened.current = { scopeKey, subscription: query.data.subscription }; form.setFieldsValue(fields(query.data.subscription));
    }
  }, [query.data, query.error, query.isFetching, query.isPlaceholderData, scopeKey, form]);
  useEffect(() => {
    const sent = submitted.current, receipt = operation.receipt;
    // 原操作Hook在execute内分配唯一号；只从它的未知状态读取该号，不预建另一操作。
    if (sent?.awaitingOriginal && sent.scopeKey === scopeKey && operation.unknown && !sent.operationId) sent.operationId = operation.operationId;
    // 失应答仅在此页原提交收据和未变化表单都匹配时清稿；只读刷新或另一动作成功不清除未保存输入。
    if (sent?.awaitingOriginal && sent.matchesValidated && receipt && !operation.busy && !operation.unknown && sent.scopeKey === scopeKey
      && receipt.operationId === sent.operationId && receipt.communications.action === "news.saved" && receipt.communications.revision === sent.expectedRevision + 1
      && receipt.communications.state === (sent.enabled ? "active" : "paused") && sent.snapshot === JSON.stringify(form.getFieldsValue(true))) {
      editor.markClean(); sent.awaitingOriginal = false;
    }
  }, [operation.receipt, operation.operationId, operation.busy, operation.unknown, scopeKey, form]);
  const refreshDisabled = editor.dirty || editor.busy || operation.busy || query.isFetching || control.isFetching;
  const requireRefreshable = () => {
    if (refreshDisabled) throw new Error("请先保留或明确放弃未保存调整，再读取原设置");
  };
  const refresh = async () => {
    requireRefreshable();
    const result = await query.refetch({ throwOnError: true }); if (!result.data) throw new Error("尚未取得原新闻订阅");
    if (!operation.unknown) { opened.current = { scopeKey, subscription: result.data.subscription }; form.setFieldsValue(fields(result.data.subscription)); }
    if (operation.ready && !operation.unknown && !operation.busy) operation.prepareNext();
  };
  const readControl = async () => {
    requireRefreshable(); await control.refetch({ throwOnError: true });
    if (operation.ready && !operation.unknown && !operation.busy) operation.prepareNext();
  };
  const current = query.error && !query.isFetching && !control.error && !control.isFetching ? control.data?.subscription : undefined;
  const actions: CoreAdminPageAction<Values>[] = [
    { id: "back", label: "返回消息", kind: "navigate", slot: "navigation", to: destination("messages") },
    { id: "refresh", label: query.error ? "重新读取分类" : "重新读取", kind: "command", execute: refresh, disabled: refreshDisabled },
    ...(query.error ? [{ id: "control-refresh", label: "读取原设置", kind: "command" as const, execute: readControl, disabled: refreshDisabled }] : []),
    ...(operation.unknown ? [{ id: "reconcile", label: "核对原提交", kind: "command" as const, execute: operation.reconcile }]
      : !query.error ? [{ id: "save", label: "保存订阅", kind: "save" as const, emphasis: "primary" as const, form, onSave: editor.submit, disabled }] : [])
  ];
  if (query.error && editor.dirty && !operation.unknown) actions.push({ id: "discard", label: "放弃未保存调整", kind: "command", disabled: editor.busy || operation.busy,
    confirmation: "放弃本页未保存的分类调整？原订阅设置和原操作记录不会因此改变。", execute: async () => {
      form.resetFields(); editor.formProps.onValuesChange?.(form.getFieldsValue(), form.getFieldsValue(true)); submitted.current = undefined;
    } });
  if (current?.enabled) actions.push({ id: "stop", label: "停用原新闻订阅", kind: "command", permissions: permit("messages:manage"),
    disabled: editor.dirty || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt),
    confirmation: "停用后停止后续新闻通知，原分类选择和历史消息仍保留。确认停用？",
    execute: () => {
      if (editor.dirty || operation.busy || operation.unknown || !operation.ready || operation.receipt) throw new Error("请先核清原操作或未保存调整");
      submitted.current = undefined;
      return operation.execute("/news-subscription", { expectedRevision: current.revision, enabled: false, categoryIds: current.categoryIds });
    } });
  return <Form form={form} layout="vertical" initialValues={{ enabled: false, categoryIds: [] }} {...editor.formProps}><CorePage actions={actions}>
    <PublishingFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty} busy={editor.busy || operation.busy} />
    <QueryState loading={query.isPending} error={query.error} onRetry={refresh}><FormSection title="本人新闻分类订阅">
      <Form.Item name="enabled" label="订阅状态" rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: true, label: "订阅" }, { value: false, label: "停用" }]} /></Form.Item>
      <Form.Item name="categoryScope" label="订阅范围" rules={[{ required: Boolean(enabled) }]} extra={enabled ? "全部分类须明确选择；指定分类至少选择一项。" : "停用保留原分类选择。"}>
        <Select disabled={disabled || !enabled} options={[{ value: "all", label: "全部分类" }, { value: "selected", label: "指定分类" }]} /></Form.Item>
      {categoryScope === "selected" && <Form.Item name="categoryIds" label="新闻分类" rules={[{ required: Boolean(enabled), type: "array", min: enabled ? 1 : 0, max: 30 }]}>
        <Select mode="multiple" disabled={disabled || !enabled} options={(query.data?.categories ?? []).map(value => ({ value: value.id, label: value.label }))} /></Form.Item>}
    </FormSection></QueryState>
    {query.error && <QueryState loading={control.isPending || control.isFetching} error={control.error} onRetry={readControl}>
      {control.data && !control.error && !control.isFetching && !query.isFetching && <><Alert type="warning" title="当前分类目录不可读" description="这里只核对原设置并停用，重新订阅仍需读取当前分类。" />
        <RecordFacts items={[{ key: "state", label: "原新闻订阅", value: current?.enabled ? "已启用" : "未启用" },
          { key: "scope", label: "原分类选择", value: current?.categoryIds ? `保留原 ${current.categoryIds.length} 项选择` : current ? "全部分类" : "尚无原设置" },
          { key: "revision", label: "原修订", value: current?.revision ?? "尚无原设置" }]} /></>}
    </QueryState>}
  </CorePage></Form>;
}

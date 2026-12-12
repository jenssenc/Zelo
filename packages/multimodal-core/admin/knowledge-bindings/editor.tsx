/** 人工登记原内容与知识文档引用，保存只生成草稿；确认启用另走原预览页面。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { KnowledgeBinding, SaveKnowledgeBinding } from "../../src/knowledge-bindings/contracts";
import { KNOWLEDGE_BINDING_HTTP } from "../../src/knowledge-bindings/http";
import { BindingOperationState, destination, permit, projections, useBindingNavigation, useBindingOperation } from "./shared";
type Values = { contentId: string; projection: keyof typeof projections; documentId: string; documentVersion: string; aclRevision: number | string; note: string };
export function KnowledgeBindingEditorPage() {
  const { params } = useBindingNavigation(), { queryKey } = useCoreRequest();
  return <Editor key={JSON.stringify([queryKey, params.id])} id={params.id} />;
}
function Editor({ id }: { id: string }) {
  const { request, queryKey } = useCoreRequest(), { can } = useBindingNavigation(), [form] = Form.useForm<Values>();
  const existing = id !== "new", operation = useBindingOperation(existing ? id : undefined), initialized = useRef(false);
  const [sourceId, setSourceId] = useState<string>();
  const record = useQuery({ queryKey: [...queryKey, "knowledge-binding", id], enabled: existing, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => KnowledgeBinding.parse(await request(`/knowledge-bindings/${id}`, { signal })) });
  const source = useQuery({ queryKey: [...queryKey, "knowledge-binding-source", sourceId], enabled: Boolean(sourceId), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => KNOWLEDGE_BINDING_HTTP.knowledgeBindingSource.response.parse(await request(`/knowledge-bindings/sources/${sourceId}`, { signal })) });
  const blocked = !can("portal:manage") || existing && (!record.data || record.isFetching || Boolean(record.error))
    || operation.busy || !operation.ready || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, disabled: blocked, permissions: permit("portal:manage"), onSave: async values => {
    if (!source.data || source.error || source.isFetching || sourceId !== values.contentId || source.data.source.contentId !== values.contentId) throw new Error("请先读取当前发布来源");
    return operation.execute("/knowledge-bindings", SaveKnowledgeBinding.parse({ operationId: crypto.randomUUID(), ...(existing ? { id } : {}),
      expectedRevision: record.data?.revision ?? 0, contentId: values.contentId, expectedContentRevision: source.data.source.contentRevision,
      expectedCategoryRevision: source.data.source.categoryRevision, projection: values.projection,
      document: { documentId: values.documentId, documentVersion: values.documentVersion, aclRevision: Number(values.aclRevision) }, note: values.note }));
  } });
  useEffect(() => {
    if (initialized.current || existing && !record.data) return;
    const value = record.data;
    if (value) { form.setFieldsValue({ contentId: value.source.contentId, projection: value.projection, ...value.document, note: value.note }); setSourceId(value.source.contentId); }
    else form.setFieldsValue({ projection: "public", note: "" });
    initialized.current = true; editor.markClean();
  }, [record.data]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: "返回列表", to: destination("knowledge-bindings") }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原操作", execute: () => operation.reconcile(), disabled: operation.busy });
  else if (operation.receipt) actions.push({ id: "detail", kind: "navigate", label: "查看绑定", to: destination("knowledge-binding-detail", { id: operation.receipt.id }) });
  else actions.push({ id: "save", kind: "save", label: "保存草稿", emphasis: "primary", form, onSave: editor.submit, disabled: blocked || !source.data || Boolean(source.error) || source.isFetching });
  return <Form form={form} layout="vertical" disabled={blocked} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={existing ? "修订知识来源" : "登记知识来源"} actions={actions}>
      <BindingOperationState operation={operation} error={editor.error} />
      <QueryState loading={existing && record.isPending} error={record.error} onRetry={() => record.refetch({ throwOnError: true })}>{null}</QueryState>
      <FormSection title="发布来源">
        <Form.Item name="contentId" label="内容编号" rules={[{ required: true }]}><Input disabled={existing || blocked} /></Form.Item>
        <Button disabled={blocked} onClick={() => { const value = form.getFieldValue("contentId"); if (value === sourceId) void source.refetch(); else setSourceId(value); }}>读取发布版本</Button>
        {sourceId && <QueryState loading={source.isFetching} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>
          {source.data && !source.error && <Alert type="info" title={source.data.title} description={`${source.data.categoryName} · 发布版本 ${source.data.source.contentRevision} · 分类版本 ${source.data.source.categoryRevision}`} />}
        </QueryState>}
        <Form.Item name="projection" label="知识用途" rules={[{ required: true }]}><Select options={Object.entries(projections).map(([value, label]) => ({ value, label }))} /></Form.Item>
      </FormSection>
      <FormSection title="已发布知识文档">
        <Form.Item name="documentId" label="文档编号" rules={[{ required: true }]}><Input maxLength={191} /></Form.Item>
        <Form.Item name="documentVersion" label="文档版本" rules={[{ required: true }]}><Input maxLength={191} /></Form.Item>
        <Form.Item name="aclRevision" label="访问权限版本" rules={[{ required: true }]}><Input type="number" min={1} max={4294967294} step={1} /></Form.Item>
        <Form.Item name="note" label="登记依据" rules={[{ required: true }]}><Input.TextArea maxLength={2000} rows={3} /></Form.Item>
        <Alert type="info" title="保存后须确认启用" description="只有来源版本、文档版本、访问权限和导入证据核对通过，才能用于知识检索。修订会停止原绑定的新检索。" />
      </FormSection>
    </CorePage>
  </Form>;
}

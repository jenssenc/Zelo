/** 预览、确认启用、撤回和原版本同页办理；未知响应只核原操作，不重发。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CoreList, CorePage, Form, Input, ListSection, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordDetailStack, RecordFacts, Tabs } from "@rental-os/platform-admin/ui";
import { BindingDecision, BindingPage, BindingPreview, KnowledgeBinding } from "../../src/knowledge-bindings/contracts";
import { BindingOperationState, destination, permit, projections, reasons, states, useBindingNavigation, useBindingOperation } from "./shared";
type Values = { note: string; action?: "activate" | "withdraw" };
export function KnowledgeBindingDetailPage() {
  const { params } = useBindingNavigation(), { queryKey } = useCoreRequest();
  return <Detail key={JSON.stringify([queryKey, params.id])} id={params.id} />;
}
function Detail({ id }: { id: string }) {
  const { request, queryKey } = useCoreRequest(), { can, navigate } = useBindingNavigation(), [form] = Form.useForm<Values>();
  const [tab, setTab] = useState("current"), [offset, setOffset] = useState(0), operation = useBindingOperation(id);
  const query = useQuery({ queryKey: [...queryKey, "knowledge-binding-preview", id], meta: { liveRefresh: false },
    queryFn: async ({ signal }) => BindingPreview.parse(await request(`/knowledge-bindings/records/${id}/preview`, { signal })) });
  const historyKey = [...queryKey, "knowledge-binding-history", id, offset];
  const history = useQuery({ queryKey: historyKey, enabled: tab === "history", queryFn: async ({ signal }) => BindingPage.parse(await request(`/knowledge-bindings/records/${id}/history`, { signal, params: { offset, limit: 20 } })) });
  const preview = query.error ? undefined : query.data, value = preview?.binding;
  const blocked = !value || query.isFetching || Boolean(query.error) || !can("portal:publish") || tab !== "current"
    || operation.busy || !operation.ready || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, disabled: blocked, permissions: permit("portal:publish"), onSave: async (fields: Values) => {
    if (!preview || !value || !fields.action) throw new Error("请先读取绑定预览");
    return operation.execute(`/knowledge-bindings/${id}/decisions`, BindingDecision.parse({ operationId: crypto.randomUUID(),
      expectedRevision: value.revision, previewHash: preview.previewHash, action: fields.action, note: fields.note }));
  } });
  const decide = async (action: "activate" | "withdraw") => { const fields = await form.validateFields(); const result = await editor.submit({ ...fields, action }); editor.markClean(); return result; };
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: "返回列表", to: destination("knowledge-bindings") }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原操作", execute: () => operation.reconcile(), disabled: operation.busy });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本", execute: async () => { await query.refetch({ throwOnError: true }); await history.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); editor.markClean(); } });
  else {
    actions.push({ id: "edit", kind: "navigate", label: "修订绑定", permissions: permit("portal:manage"), to: destination("knowledge-binding-edit", { id }), disabled: operation.busy });
    if (value?.state !== "active") actions.push({ id: "activate", kind: "command", label: "启用绑定", emphasis: "primary", permissions: permit("portal:publish"),
      disabled: blocked || preview?.status !== "ready", confirmation: "确认按当前预览启用这份知识来源？", execute: () => decide("activate") });
    if (value?.state !== "withdrawn") actions.push({ id: "withdraw", kind: "command", label: "撤回绑定", danger: true, permissions: permit("portal:publish"),
      disabled: blocked, confirmation: "撤回后停止新检索，原版本和操作记录保留。确认撤回？", execute: () => decide("withdraw") });
  }
  return <Form form={form} layout="vertical" disabled={blocked} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="知识来源绑定" status={value ? states[value.state] : undefined} onBack={() => navigate("knowledge-bindings")}
      header={<CorePage<Values> title="知识来源绑定" actions={actions} view={<Tabs className="uxd-section-tabs" activeKey={tab} onChange={setTab} items={[{ key: "current", label: "资料与办理" }, { key: "history", label: "原版本" }]} />}>{null}</CorePage>}>
      <BindingOperationState operation={operation} error={editor.error} />
      {tab === "current" ? <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {preview && value && <RecordDetailStack><Alert type={preview.status === "ready" ? "info" : "warning"} title={reasons[preview.reason]} />
          <RecordFacts items={Object.entries({ "来源编号": value.source.contentId, "发布版本": value.source.contentRevision, "分类编号": value.source.categoryId,
            "分类版本": value.source.categoryRevision, "知识用途": projections[value.projection], "文档编号": value.document.documentId,
            "文档版本": value.document.documentVersion, "访问权限版本": value.document.aclRevision, "登记依据": value.note }).map(([label, fact]) => ({ key: label, label, value: fact }))} />
          {preview.evidence && <RecordFacts items={[{ key: "validFrom", label: "生效时间", value: preview.evidence.validFrom }, { key: "validUntil", label: "失效时间", value: preview.evidence.validUntil ?? "未设置" }]} />}
          {!operation.receipt && can("portal:publish") && <ListSection title="本次办理"><Form.Item name="note" label="办理依据" rules={[{ required: true }]}><Input.TextArea maxLength={2000} rows={3} /></Form.Item></ListSection>}
        </RecordDetailStack>}
      </QueryState> : <CoreList<KnowledgeBinding> query={history} queryKey={historyKey} rowKey="revision" pagination={{ offset, limit: 20, onChange: setOffset }} columns={[
        { title: "版本", dataIndex: "revision" }, { title: "状态", render: (_, row) => states[row.state] },
        { title: "来源版本", render: (_, row) => row.source.contentRevision }, { title: "文档版本", render: (_, row) => row.document.documentVersion },
        { title: "权限版本", render: (_, row) => row.document.aclRevision }, { title: "办理依据", dataIndex: "note" }, { title: "更新时间", dataIndex: "updatedAt" }
      ]} />}
    </RecordDetailLayout>
  </Form>;
}

/** 原页面嵌入字段及可选独立表单。父表单负责合并未保存状态，避免嵌套Form/多个离页拦截。 */
import { useState } from "react";
import type { ClientLifetime } from "@rental-os/platform-client-contracts";
import { Alert, CorePage, Form, UnsavedChangesGuard, useCoreForm } from "@rental-os/platform-admin/core";
import { RecordDetailLayout } from "@rental-os/platform-admin/ui";
import type { AttachmentLocator, AttachmentProof } from "../../src/attachments/client";
import { AttachmentPanel, type AttachmentActivity, type AttachmentPanelProps } from "./panel";
import { useAdminAttachmentBrowser, type AdminAttachmentConnection } from "./runtime";

export interface AdminAttachmentFieldProps extends Omit<AttachmentPanelProps, "browser"> {
  locator: AttachmentLocator;
  connection: AdminAttachmentConnection;
}
export function AdminAttachmentField({ locator, connection, ...props }: AdminAttachmentFieldProps) {
  const browser = useAdminAttachmentBrowser(locator, connection);
  return <AttachmentPanel {...props} browser={browser} />;
}
/** 可选专用页：onSave必须调用原对象保存服务。嵌入既有页面时用上面的Field，并沿父useCoreForm。 */
export function AdminAttachmentForm(props: {
  locator: AttachmentLocator; connection: AdminAttachmentConnection; title: string;
  onSave: (proof: AttachmentProof, life: ClientLifetime) => Promise<unknown>; onBack: () => void;
}) {
  const browser = useAdminAttachmentBrowser(props.locator, props.connection);
  return <SelectionForm key={browser.key} {...props} browser={browser} />;
}
function ProofValue(_props: { value?: AttachmentProof }) { return null; }
function SelectionForm({ browser, title, onSave, onBack }: Parameters<typeof AdminAttachmentForm>[0] & { browser: AttachmentPanelProps["browser"] }) {
  const [form] = Form.useForm<{ proof?: AttachmentProof }>();
  const [activity, setActivity] = useState<AttachmentActivity>({ dirty: false, busy: false }), [selected, setSelected] = useState(false);
  const editor = useCoreForm({ form, disabled: activity.busy || !selected, onSave: async value => {
    if (!value.proof) throw new Error("请先选择并核对原文件");
    return browser.select(value.proof, onSave);
  } });
  return <Form form={form} layout="vertical" onValuesChange={editor.formProps.onValuesChange}>
    <UnsavedChangesGuard dirty={editor.dirty || activity.dirty} busy={editor.busy || activity.busy} />
    <RecordDetailLayout title={title} onBack={onBack} header={<CorePage title={title} actions={[
      { id: "back", kind: "command", label: "返回原对象", slot: "navigation", execute: async () => onBack() },
      { id: "save", kind: "command", label: "保存原对象附件引用", emphasis: "primary", disabled: !selected || activity.busy, pending: editor.busy,
        confirmation: "确认将所选原文件保存到当前业务对象？", execute: async () => editor.submit(await form.validateFields()) }
    ]}>{null}</CorePage>}>
      {Boolean(editor.error) && <Alert type="error" title="原对象附件引用未保存" description="已保留所选文件，请核对原办理结果后继续。" />}
      <Form.Item name="proof" hidden><ProofValue /></Form.Item>
      <AttachmentPanel browser={browser} disabled={editor.busy} onActivityChange={setActivity} onSelect={async proof => {
        form.setFieldValue("proof", proof); setSelected(true); editor.formProps.onValuesChange?.({ proof }, { proof });
      }} />
    </RecordDetailLayout>
  </Form>;
}

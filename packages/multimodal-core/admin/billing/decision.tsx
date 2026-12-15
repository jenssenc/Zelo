/** 发布与停用使用公共确认浮层、原修订及操作号；提交后只认原服务收据。 */
import { Alert, Form, Input, Select, UnsavedChangesGuard, useCoreForm } from "@rental-os/platform-admin/core";
import { ActionButton, App, Button, Modal, SaveButton, useModalDismissal } from "@rental-os/platform-admin/ui";
import { ChangeBillingVersionState, ChangeChargeState } from "../../src/billing/contracts";
import { useEnterpriseOperation, enterpriseOperationFailure } from "../operations";
import { billingPath, options, permit, type BillingKind } from "./shared";
type Values = { decision: "publish" | "retire" | "delete"; state: "active" | "inactive" | "deleted"; evidence: string };
export function BillingDecision({ enterpriseId, kind, value, operation, disabled, onClosed }: {
  enterpriseId: string; kind: BillingKind; value: { id: string; name: string; revision: number; state: string };
  operation: ReturnType<typeof useEnterpriseOperation>; disabled: boolean; onClosed: () => void;
}) {
  const [form] = Form.useForm<Values>(), { modal } = App.useApp(), dismissal = useModalDismissal(true, onClosed);
  const permission = kind === "charges" ? "billing:manage" : "billing:publish";
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: disabled || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt),
    onSave: async values => {
      const parsed = kind === "charges" ? ChangeChargeState.parse({ state: values.state, evidence: values.evidence, expectedRevision: value.revision, operationId: crypto.randomUUID() })
        : ChangeBillingVersionState.parse({ decision: values.decision, evidence: values.evidence, expectedRevision: value.revision, operationId: crypto.randomUUID() });
      const { operationId: _operationId, ...body } = parsed;
      return operation.execute(`${billingPath(enterpriseId, kind, value.id)}/state`, body);
    } });
  const busy = editor.busy || operation.busy, locked = disabled || busy || operation.unknown || Boolean(operation.receipt);
  const close = () => {
    if (busy || operation.unknown) return;
    if (!editor.dirty || operation.receipt) dismissal.dismiss();
    else modal.confirm({ title: "放弃未保存的处理意见？", content: "关闭后将丢失尚未提交的输入。", okText: "放弃", cancelText: "继续填写", onOk: dismissal.dismiss });
  };
  return <><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={busy} />
    <Modal presentation="dialog" title={`处理：${value.name}`} open={dismissal.visible} afterClose={dismissal.afterClose} onCancel={close}
      closable={!busy && !operation.unknown} keyboard={!busy && !operation.unknown} maskClosable={!busy && !operation.unknown}
      footer={<><Button disabled={busy || operation.unknown} onClick={close}>{operation.receipt ? "完成" : "取消"}</Button>
        {operation.unknown ? <ActionButton label="核对原提交" pending={operation.busy} onAction={async () => { const result = await operation.reconcile(); editor.markClean(); return result; }} />
          : !operation.receipt && <SaveButton label="确认办理" form={form} pending={busy} disabled={locked} onSave={editor.submit} />}</>}>
      <Form form={form} layout="vertical" {...editor.formProps} initialValues={{ decision: value.state === "draft" ? "publish" : "retire", state: value.state === "active" ? "inactive" : "active", evidence: "" }}>
        <Alert type="info" title="发布版本用于后续新报价" description="发布后原内容不能覆盖修改；停用保留原报价、费用和版本依据。" />
        {operation.receipt && <Alert type="success" title="已保存本次处理结果" />}
        {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`原操作号 ${operation.operationId}`} />}
        {!operation.receipt && Boolean(operation.failure || editor.error) && <Alert type="error" title={operation.unknown ? "尚未取得原结果" : "未保存本次处理"} description={enterpriseOperationFailure(operation.failure || editor.error)} />}
        <Form.Item name={kind === "charges" ? "state" : "decision"} label="处理方式" rules={[{ required: true }]}><Select disabled={locked}
          options={options(kind === "charges" ? value.state === "draft" ? { active: "启用收费项", deleted: "删除未使用草稿" } : value.state === "active" ? { inactive: "停用收费项" } : { active: "恢复收费项" }
            : value.state === "draft" ? { publish: "发布当前版本", delete: "删除未使用草稿" } : { retire: "停止新使用" })} /></Form.Item>
        <Form.Item name="evidence" label="确认依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
      </Form>
    </Modal></>;
}

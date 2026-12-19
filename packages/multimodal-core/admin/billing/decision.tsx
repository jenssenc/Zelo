/** 发布与停用使用公共确认浮层、原修订及操作号；提交后只认原服务收据。 */
import { useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import { Alert, Form, Input, Select, UnsavedChangesGuard, useCoreForm } from "@rental-os/platform-admin/core";
import { ActionButton, App, Button, DatePicker, Modal, SaveButton, useModalDismissal } from "@rental-os/platform-admin/ui";
import { ChangeBillingVersionState, ChangePricingRuleVersionState, ChangeChargeState } from "../../src/billing/contracts";
import { useEnterpriseOperation, enterpriseOperationFailure } from "../operations";
import { at, billingPath, options, permit, type BillingKind } from "./shared";
type Values = { decision: "publish" | "retire" | "delete"; state: "active" | "inactive" | "deleted"; evidence: string;
  retirementMode: "now" | "scheduled" | "cancel"; retireTime?: Dayjs | null };
export function BillingDecision({ enterpriseId, kind, value, operation, disabled, onClosed }: {
  enterpriseId: string; kind: BillingKind; value: { id: string; name: string; revision: number; state: string; retireAt?: string | null };
  operation: ReturnType<typeof useEnterpriseOperation>; disabled: boolean; onClosed: () => void;
}) {
  const [form] = Form.useForm<Values>(), { modal } = App.useApp(), dismissal = useModalDismissal(true, onClosed);
  const [opening] = useState(() => ({ ...value, enterpriseId, kind }));
  const retirementMode = Form.useWatch("retirementMode", form) as Values["retirementMode"] | undefined;
  const changed = opening.id !== value.id || opening.revision !== value.revision || opening.enterpriseId !== enterpriseId || opening.kind !== kind;
  const permission = kind === "charges" ? "billing:manage" : "billing:publish";
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: disabled || changed || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt),
    onSave: async values => {
      if (changed) throw new Error("原资料已有新修订，请关闭后重新核对");
      let retirement: { retireAt?: string | null } = {};
      if (kind === "rules" && values.decision === "retire") {
        if (values.retirementMode === "scheduled") {
          if (!values.retireTime || !dayjs.isDayjs(values.retireTime) || !values.retireTime.isValid()) throw new Error("请选择明确的排定停止时间");
          retirement = { retireAt: values.retireTime.toISOString() };
        } else if (values.retirementMode === "cancel") retirement = { retireAt: null };
        else if (values.retirementMode !== "now") throw new Error("请选择立即停用、排定停用或撤销计划");
      }
      const parsed = kind === "charges" ? ChangeChargeState.parse({ state: values.state, evidence: values.evidence, expectedRevision: opening.revision, operationId: crypto.randomUUID() })
        : (kind === "rules" ? ChangePricingRuleVersionState : ChangeBillingVersionState).parse({ decision: values.decision,
          evidence: values.evidence, expectedRevision: opening.revision, operationId: crypto.randomUUID(), ...retirement });
      const { operationId: _operationId, ...body } = parsed;
      return operation.execute(`${billingPath(enterpriseId, kind, opening.id)}/state`, body);
    } });
  const busy = editor.busy || operation.busy, locked = disabled || changed || busy || operation.unknown || Boolean(operation.receipt);
  const close = () => {
    if (busy || operation.unknown) return;
    if (!editor.dirty || operation.receipt) dismissal.dismiss();
    else modal.confirm({ title: "放弃未保存的处理意见？", content: "关闭后将丢失尚未提交的输入。", okText: "放弃", cancelText: "继续填写", onOk: dismissal.dismiss });
  };
  return <><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={busy} />
    <Modal presentation="dialog" title={`处理：${opening.name}`} open={dismissal.visible} afterClose={dismissal.afterClose} onCancel={close}
      closable={!busy && !operation.unknown} keyboard={!busy && !operation.unknown} maskClosable={!busy && !operation.unknown}
      footer={<><Button disabled={busy || operation.unknown} onClick={close}>{operation.receipt ? "完成" : "取消"}</Button>
        {operation.unknown ? <ActionButton label="核对原提交" pending={operation.busy} onAction={async () => { const result = await operation.reconcile(); editor.markClean(); return result; }} />
          : !operation.receipt && <SaveButton label="确认办理" form={form} pending={busy} disabled={locked} onSave={editor.submit} />}</>}>
      <Form form={form} layout="vertical" {...editor.formProps} initialValues={{ decision: opening.state === "draft" ? "publish" : "retire", state: opening.state === "active" ? "inactive" : "active", evidence: "",
        retirementMode: "now", retireTime: opening.retireAt ? dayjs(opening.retireAt) : null }}>
        <Alert type="info" title="发布版本用于后续新报价" description="发布后原内容不能覆盖修改；停用保留原报价、费用和版本依据。" />
        {changed && !operation.receipt && <Alert type="warning" title="原资料已有新修订" description="本次确认仍绑定打开时的修订，请关闭后重新查看并办理。" />}
        {operation.receipt && <Alert type="success" title="已保存本次处理结果" />}
        {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`原操作号 ${operation.operationId}`} />}
        {!operation.receipt && Boolean(operation.failure || editor.error) && <Alert type="error" title={operation.unknown ? "尚未取得原结果" : "未保存本次处理"} description={enterpriseOperationFailure(operation.failure || editor.error)} />}
        <Form.Item name={kind === "charges" ? "state" : "decision"} label="处理方式" rules={[{ required: true }]}><Select disabled={locked}
          options={options(kind === "charges" ? opening.state === "draft" ? { active: "启用收费项", deleted: "删除未使用草稿" } : opening.state === "active" ? { inactive: "停用收费项" } : { active: "恢复收费项" }
            : opening.state === "draft" ? { publish: "发布当前版本", delete: "删除未使用草稿" } : { retire: "停止新使用" })} /></Form.Item>
        {kind === "rules" && opening.state === "published" && <>
          {opening.retireAt && <Alert type="info" title="原排定停止新使用时间" description={at(opening.retireAt)} />}
          <Form.Item name="retirementMode" label="停止新使用的时点" rules={[{ required: true }]}><Select disabled={locked}
            options={options({ now: "立即停止新使用", scheduled: "排定停止时间", ...(opening.retireAt ? { cancel: "撤销未生效停用计划" } : {}) })} /></Form.Item>
          {retirementMode === "scheduled" && <Form.Item name="retireTime" label="排定停止时间" rules={[{ required: true }]} extra="该时点起停止新计费，原报价、费用与发布依据保留。"><DatePicker showTime disabled={locked} /></Form.Item>}
        </>}
        <Form.Item name="evidence" label="确认依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
      </Form>
    </Modal></>;
}

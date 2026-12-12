/** 短权益动作复用公共确认和原操作恢复；建议来源、预算、撤回余额均由Core复核。 */
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Alert, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, App, Button, Modal, SaveButton, useModalDismissal } from "@rental-os/platform-admin/ui";
import { CustomerMemberSchema } from "@rental-os/multimodal-core/contracts";
import { AwardSuggestion, ChangeBenefitRule, ExpireBenefits, IssueCoupon, RevokeCoupon, RevokeSuggestionReward, type BenefitRule, type CouponIssue, type SuggestionReward } from "../../src/benefits/contracts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { benefitKinds, benefitPath, BenefitsReferenceSelect, options, permit, useBenefitsNavigation } from "./shared";
export type BenefitsAction = { kind: "issue" } | { kind: "award" } | { kind: "expire" } | { kind: "rule"; value: BenefitRule } | { kind: "coupon"; value: CouponIssue } | { kind: "reward"; value: SuggestionReward };
const titles = { issue: "发放企业券", award: "发放建议奖励", expire: "登记已到期权益", rule: "处理权益规则", coupon: "撤回未用券", reward: "撤回建议奖励" };
export const actionPermission = (kind: BenefitsAction["kind"]) => kind === "rule" ? "benefits:publish" : kind === "expire" ? "benefits:manage" : kind === "award" || kind === "reward" ? "benefits:reward" : "benefits:issue";
function BeneficiarySelect({ enterpriseId, customerId, value, onChange, disabled }: { enterpriseId: string; customerId?: string; value?: string | null; onChange?: (value: string | null) => void; disabled: boolean }) {
  const { request, queryKey } = useCoreRequest(), { can } = useBenefitsNavigation(), allowed = can("customer-members:read");
  const query = useQuery({ queryKey: [...queryKey, "benefits-customer-member", enterpriseId, customerId], enabled: Boolean(customerId) && allowed,
    queryFn: async ({ signal }) => {
      const members = z.array(CustomerMemberSchema).parse(await request(`/enterprises/${enterpriseId}/parties/${customerId}/members`, { signal }));
      if (members.some(member => member.enterpriseId !== enterpriseId || member.partyId !== customerId))
        throw new Error("成员资料与当前企业客户不一致，请重新读取");
      return members;
    } });
  const ready = Boolean(customerId) && allowed && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
  const choices = (ready ? query.data!.filter(member => member.active) : []).map(member => ({ value: member.userId, label: member.userId, disabled: false }));
  if (value && !choices.some(option => option.value === value)) choices.push({ value, label: `已保存成员 · ${value}`, disabled: true });
  return <><Select value={value ?? undefined} allowClear disabled={disabled || !ready} options={choices}
    onChange={next => { if (!disabled && ready && (next == null || choices.some(option => option.value === next && !option.disabled))) onChange?.(next ?? null); }} />
    {customerId && allowed && <QueryState loading={query.fetchStatus !== "paused" && (query.isPending || query.isFetching || query.isPlaceholderData)} error={query.error}
      transitionKey={JSON.stringify([queryKey, enterpriseId, customerId, query.fetchStatus, query.isPlaceholderData])} onRetry={() => query.refetch({ throwOnError: true })}>
      {query.fetchStatus === "paused" ? <Alert type="warning" title="客户成员查询已暂停" description="连接恢复后重新读取，再指定当前客户成员。" /> : null}
    </QueryState>}</>;
}
type Values = { ruleId: string; customerId: string; recipientId: string | null; suggestionId: string; rewardKind: "coupon" | "points"; decision: "publish" | "retire" | "delete"; evidence: string };
export function BenefitsActionDialog({ enterpriseId, action, operation, onClosed }: { enterpriseId: string; action: BenefitsAction; operation: ReturnType<typeof useEnterpriseOperation>; onClosed: () => void }) {
  const [form] = Form.useForm<Values>(), { modal } = App.useApp(), dismissal = useModalDismissal(true, onClosed), { can } = useBenefitsNavigation();
  const permission = actionPermission(action.kind), customerId = Form.useWatch("customerId", form), rewardKind = Form.useWatch("rewardKind", form);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt),
    onSave: async values => {
      const operationId = crypto.randomUUID(), evidence = values.evidence;
      const parsed = action.kind === "issue" ? IssueCoupon.parse({ operationId, ruleId: values.ruleId, customerId: values.customerId, recipientId: values.recipientId ?? null, evidence })
        : action.kind === "award" ? AwardSuggestion.parse({ operationId, suggestionId: values.suggestionId, ruleId: values.ruleId, evidence })
        : action.kind === "expire" ? ExpireBenefits.parse({ operationId, limit: 100 })
        : action.kind === "rule" ? ChangeBenefitRule.parse({ operationId, expectedRevision: action.value.revision, decision: values.decision, evidence })
        : (action.kind === "coupon" ? RevokeCoupon : RevokeSuggestionReward).parse({ operationId, expectedRevision: action.value.revision, evidence });
      const suffix = action.kind === "issue" ? "coupons" : action.kind === "award" ? "rewards" : action.kind === "expire" ? "expire"
        : action.kind === "rule" ? `rules/${action.value.id}/state` : `${action.kind === "coupon" ? "coupons" : "rewards"}/${action.value.id}/revoke`;
      const { operationId: _operationId, ...body } = parsed; return operation.execute(benefitPath(enterpriseId, suffix), body);
    } });
  const busy = editor.busy || operation.busy, locked = busy || operation.unknown || Boolean(operation.receipt) || !can(permission);
  const close = () => {
    if (busy || operation.unknown) return;
    if (!editor.dirty || operation.receipt) dismissal.dismiss();
    else modal.confirm({ title: "放弃尚未提交的权益办理内容？", content: "原规则与已保存权益不受影响。", okText: "放弃", cancelText: "继续填写", onOk: dismissal.dismiss });
  };
  return <><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={busy} />
    <Modal presentation="dialog" title={titles[action.kind]} open={dismissal.visible} afterClose={dismissal.afterClose} onCancel={close}
      closable={!busy && !operation.unknown} keyboard={!busy && !operation.unknown} maskClosable={!busy && !operation.unknown}
      footer={<><Button disabled={busy || operation.unknown} onClick={close}>{operation.receipt ? "完成" : "取消"}</Button>
        {operation.unknown ? <ActionButton label="核对原提交" pending={operation.busy} onAction={async () => { const value = await operation.reconcile(); editor.markClean(); return value; }} />
          : !operation.receipt && <SaveButton label="确认办理" form={form} pending={busy} disabled={locked || !operation.ready} onSave={editor.submit} />}</>}>
      <Form form={form} layout="vertical" {...editor.formProps} initialValues={{ recipientId: null, decision: action.kind === "rule" && action.value.state === "published" ? "retire" : "publish" }}>
        {operation.receipt && <Alert type="success" title="本次权益动作已保存" />}
        {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`保留原操作号 ${operation.operationId}，核对后再办理。`} />}
        {Boolean(operation.failure || editor.error) && <Alert type="error" title="尚未确认办理成功" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
        {action.kind === "issue" && <>
          <Form.Item name="ruleId" label="发行券规则" rules={[{ required: true }]}><BenefitsReferenceSelect enterpriseId={enterpriseId} kind="coupon" disabled={locked} /></Form.Item>
          <Form.Item name="customerId" label="获券客户" rules={[{ required: true }]}><BenefitsReferenceSelect enterpriseId={enterpriseId} kind="customer" disabled={locked} onChange={() => form.setFieldValue("recipientId", null)} /></Form.Item>
          <Form.Item name="recipientId" label="指定客户成员" extra="留空为该客户共用券；指定成员仍须有当前客户授权。"><BeneficiarySelect enterpriseId={enterpriseId} customerId={customerId} disabled={locked} /></Form.Item>
        </>}
        {action.kind === "award" && <>
          <Form.Item name="suggestionId" label="已审核建议编号" rules={[{ required: true }]} extra="获奖客户与成员从原建议审核记录读取。"><Input disabled={locked} /></Form.Item>
          <Form.Item name="rewardKind" label="奖励形式" rules={[{ required: true }]}><Select disabled={locked} options={options(benefitKinds)} onChange={() => form.setFieldValue("ruleId", undefined)} /></Form.Item>
          {rewardKind && <Form.Item name="ruleId" label="企业承担的奖励规则" rules={[{ required: true }]}><BenefitsReferenceSelect enterpriseId={enterpriseId} kind={rewardKind} disabled={locked} /></Form.Item>}
        </>}
        {action.kind === "rule" && <Form.Item name="decision" label="处理方式" rules={[{ required: true }]}><Select disabled={locked} options={options(action.value.state === "draft"
          ? { publish: "发布当前规则", delete: "删除未发布草稿" } : { retire: "停止新发行，保留已发权益及原规则" })} /></Form.Item>}
        {action.kind === "reward" && <Alert type="warning" title="已消费奖励登记待追回" description="当前可用积分不减为负数；已消费奖励不会直接变成客户运费债务。" />}
        {action.kind === "expire" ? <Alert type="info" title="按原报价占用整组处理到期权益" description="占用到期可释放尚未到期的券，超出本批容量的留待下一批。结果不明时只核对原操作，不重复发起。" />
          : <Form.Item name="evidence" label="办理依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>}
      </Form>
    </Modal></>;
}

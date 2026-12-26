/** 短权益动作复用公共确认和原操作恢复；建议来源、预算、撤回余额均由Core复核。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Alert, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ActionButton, App, Button, Modal, RecordFacts, SaveButton, useModalDismissal } from "@rental-os/platform-admin/ui";
import { CustomerMemberSchema, type Receipt } from "@rental-os/multimodal-core/contracts";
import { AwardSuggestion, ChangeBenefitRule, ExpireBenefits, IssueCoupon, RevokeCoupon, RevokeSuggestionReward, RewardCandidatePage,
  type BenefitRule, type CouponIssue, type RewardCandidate, type SuggestionReward } from "../../src/benefits/contracts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { at, benefitKinds, benefitPath, BenefitsReferenceSelect, benefitStates, options, permit, useBenefitsNavigation } from "./shared";
export type BenefitsAction = { kind: "issue" } | { kind: "award" } | { kind: "expire" } | { kind: "rule"; value: BenefitRule } | { kind: "coupon"; value: CouponIssue } | { kind: "reward"; value: SuggestionReward };
const titles = { issue: "发放企业券", award: "发放建议奖励", expire: "登记已到期权益", rule: "处理权益规则", coupon: "撤回未用券", reward: "撤回建议奖励" };
export const actionPermission = (kind: BenefitsAction["kind"]) => kind === "rule" ? "benefits:publish" : kind === "expire" ? "benefits:manage" : kind === "award" || kind === "reward" ? "benefits:reward" : "benefits:issue";
function BeneficiarySelect({ enterpriseId, customerId, value, onChange, disabled }: { enterpriseId: string; customerId?: string; value?: string | null; onChange?: (value: string | null) => void; disabled: boolean }) {
  const { request, queryKey } = useCoreRequest(), { can } = useBenefitsNavigation(), allowed = can("customer-members:read");
  const query = useQuery({ queryKey: [...queryKey, "benefits-customer-member", enterpriseId, customerId], enabled: Boolean(customerId) && allowed,
    meta: { liveRefresh: false }, staleTime: 0,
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
type Values = { ruleId: string; customerId: string; recipientId: string | null; suggestion: RewardCandidate; rewardKind: "coupon" | "points"; decision: "publish" | "retire" | "delete"; evidence: string };

function RewardSuggestionField({ enterpriseId, kind, disabled }: { enterpriseId: string; kind: Values["rewardKind"]; disabled: boolean }) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useBenefitsNavigation();
  const form = Form.useFormInstance<Values>(), selected = Form.useWatch("suggestion", form);
  const [search, setSearch] = useState(""), [offset, setOffset] = useState(0), limit = 20;
  const allowed = can("benefits:read") && can("benefits:reward");
  const query = useQuery({ queryKey: [...queryKey, "reward-candidates", enterpriseId, kind, search, offset], enabled: allowed,
    // 定时刷新会在选择中途禁用并关闭下拉框。重开、切换类别或搜索时重新查，提交仍核原修订。
    meta: { liveRefresh: false }, staleTime: 0,
    queryFn: async ({ signal }) => {
      const page = RewardCandidatePage.parse(await request(benefitPath(enterpriseId, "reward-candidates"), {
        signal, params: { kind, search, offset, limit }
      }));
      if (!session.isCurrent("multimodal") || page.tenantId !== session.data?.tenantId || page.enterpriseId !== enterpriseId || page.kind !== kind)
        throw new Error("建议与当前企业或奖励形式不一致，请重新读取");
      return page;
    } });
  const page = allowed && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined;
  const current = (value?: RewardCandidate) => page?.rows.find(row => row.suggestionId === value?.suggestionId
    && row.revision === value.revision && row.customerId === value.customerId);
  const move = (next: number) => { form.setFieldValue("suggestion", undefined); setOffset(next); };
  return <>
    <Input aria-label="搜索已采纳建议" placeholder="按工单号或客户编号搜索" value={search} maxLength={160} allowClear
      disabled={disabled || !allowed} onChange={event => { setSearch(event.target.value); move(0); }} />
    <QueryState loading={query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {query.fetchStatus === "paused" && <Alert type="warning" title="建议查询已暂停，恢复连接后请重新核对" />}
    </QueryState>
    <Form.Item name="suggestion" label="已采纳建议" rules={[{ required: true, message: "请选择客户建议" },
      { validator: async (_, value?: RewardCandidate) => { if (value && !current(value)) throw new Error("请重新选择当前可办理的建议"); } }]}
      getValueFromEvent={(id?: string) => page?.rows.find(row => row.suggestionId === id)}
      getValueProps={(value?: RewardCandidate) => ({ value: current(value)?.suggestionId })}
      extra={selected && current(selected) ? `工单 ${selected.suggestionId} · 第 ${selected.revision} 版 · 客户 ${selected.customerId}` : "只列出本企业尚未办理同类奖励的客户建议。"}>
      <Select aria-label="已采纳建议" allowClear disabled={disabled || !page || !page.rows.length}
        placeholder={page && !page.rows.length ? "当前没有匹配的待奖励建议" : "选择原工单"}
        options={page?.rows.map(row => ({ value: row.suggestionId,
          label: `${at(row.createdAt)} · 工单 ${row.suggestionId.slice(0, 8)} · 客户 ${row.customerId.slice(0, 8)}` }))} />
    </Form.Item>
    {Boolean(offset || page && page.total > limit) && <>
      <Button disabled={disabled || offset === 0} onClick={() => move(offset - limit)}>上一页建议</Button>
      <Button disabled={disabled || !page || offset + limit >= page.total} onClick={() => move(offset + limit)}>下一页建议</Button>
    </>}
  </>;
}
function RewardFacts({ reward }: { reward: SuggestionReward }) {
  const points = reward.kind === "points";
  return <RecordFacts layout="rows" items={[
    { key: "suggestion", label: "原工单", value: reward.suggestionId },
    { key: "customer", label: "获奖客户", value: reward.customerId },
    { key: "asset", label: points ? "积分批次" : "优惠券号", value: reward.assetId },
    ...(reward.state === "revoked" ? [{ key: "recovery", label: "待追回", value: points ? reward.recoverablePoints + " 积分" : reward.recoverableAmount + " 元" }] : []),
    { key: "evidence", label: reward.state === "awarded" ? "发放依据" : "撤回依据", value: reward.evidence }
  ]} />;
}

/** 发放后候选会消失。成功和原号恢复都只展示当时保存的结果。 */
export function BenefitsActionReceipt({ receipt }: { receipt: Receipt }) {
  const { benefits, enterprise, operationId } = receipt;
  if (!benefits || "value" in benefits && (benefits.value.tenantId !== enterprise.tenantId || benefits.value.enterpriseId !== enterprise.id))
    return <Alert type="warning" title="原权益收据与当前企业不一致，请核对原操作" description={operationId} />;
  let title: string;
  if (benefits.kind === "expiry") {
    title = `已处理 ${benefits.couponIds.length} 张券、${benefits.grantIds.length} 批积分、${benefits.reservationIds.length} 笔占用`;
  } else if (benefits.kind === "reward") {
    title = benefitKinds[benefits.value.kind] + (benefits.action === "award" ? "已发放" : "已撤回");
  } else {
    const rule = benefits.kind === "coupon" ? benefits.value.rule : benefits.value;
    title = `${rule.name} · v${rule.version} · ${benefitStates[benefits.value.state]}`;
  }
  return <>
    <Alert type="success" title={title} description={`操作号 ${operationId}`} />
    {benefits.kind === "reward" && <RewardFacts reward={benefits.value} />}
    {benefits.kind === "coupon" && <RecordFacts layout="rows" items={[
      { key: "coupon", label: "优惠券号", value: benefits.value.id },
      { key: "customer", label: "获券客户", value: benefits.value.customerId }
    ]} />}
  </>;
}

export function BenefitsActionDialog({ enterpriseId, action, operation, onClosed }: { enterpriseId: string; action: BenefitsAction; operation: ReturnType<typeof useEnterpriseOperation>; onClosed: () => void }) {
  const [form] = Form.useForm<Values>(), { modal } = App.useApp(), dismissal = useModalDismissal(true, onClosed), { can } = useBenefitsNavigation();
  const permission = actionPermission(action.kind), customerId = Form.useWatch("customerId", form), rewardKind = Form.useWatch("rewardKind", form);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt),
    onSave: async values => {
      const operationId = crypto.randomUUID(), evidence = values.evidence;
      const parsed = action.kind === "issue" ? IssueCoupon.parse({ operationId, ruleId: values.ruleId, customerId: values.customerId, recipientId: values.recipientId ?? null, evidence })
        : action.kind === "award" ? AwardSuggestion.parse({ operationId, suggestionId: values.suggestion.suggestionId,
          expectedSuggestionRevision: values.suggestion.revision, ruleId: values.ruleId, evidence })
        : action.kind === "expire" ? ExpireBenefits.parse({ operationId, limit: 100 })
        : action.kind === "rule" ? ChangeBenefitRule.parse({ operationId, expectedRevision: action.value.revision, decision: values.decision, evidence })
        : (action.kind === "coupon" ? RevokeCoupon : RevokeSuggestionReward).parse({ operationId, expectedRevision: action.value.revision, evidence });
      const suffix = action.kind === "issue" ? "coupons" : action.kind === "award" ? "rewards" : action.kind === "expire" ? "expire"
        : action.kind === "rule" ? `rules/${action.value.id}/state` : `${action.kind === "coupon" ? "coupons" : "rewards"}/${action.value.id}/revoke`;
      const { operationId: prepared, ...body } = parsed; return operation.execute(benefitPath(enterpriseId, suffix), body, prepared);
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
      {operation.receipt ? <BenefitsActionReceipt receipt={operation.receipt} /> :
      <Form form={form} layout="vertical" {...editor.formProps} initialValues={{ recipientId: null, decision: action.kind === "rule" && action.value.state === "published" ? "retire" : "publish" }}>
        {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`保留原操作号 ${operation.operationId}，核对后再办理。`} />}
        {Boolean(operation.failure || editor.error) && <Alert type="error" title="尚未确认办理成功" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
        {action.kind === "issue" && <>
          <Form.Item name="ruleId" label="发行券规则" rules={[{ required: true }]}><BenefitsReferenceSelect enterpriseId={enterpriseId} kind="coupon" disabled={locked} /></Form.Item>
          <Form.Item name="customerId" label="获券客户" rules={[{ required: true }]}><BenefitsReferenceSelect enterpriseId={enterpriseId} kind="customer" disabled={locked} onChange={() => form.setFieldValue("recipientId", null)} /></Form.Item>
          <Form.Item name="recipientId" label="指定客户成员" extra="留空为该客户共用券；指定成员仍须有当前客户授权。"><BeneficiarySelect enterpriseId={enterpriseId} customerId={customerId} disabled={locked} /></Form.Item>
        </>}
        {action.kind === "award" && <>
          <Form.Item name="rewardKind" label="奖励形式" rules={[{ required: true }]}><Select disabled={locked} options={options(benefitKinds)}
            onChange={() => { form.setFieldValue("suggestion", undefined); form.setFieldValue("ruleId", undefined); }} /></Form.Item>
          {rewardKind && <RewardSuggestionField key={rewardKind} enterpriseId={enterpriseId} kind={rewardKind} disabled={locked} />}
          {rewardKind && <Form.Item name="ruleId" label="企业承担的奖励规则" rules={[{ required: true }]}><BenefitsReferenceSelect enterpriseId={enterpriseId} kind={rewardKind} disabled={locked} /></Form.Item>}
        </>}
        {action.kind === "rule" && <Form.Item name="decision" label="处理方式" rules={[{ required: true }]}><Select disabled={locked} options={options(action.value.state === "draft"
          ? { publish: "发布当前规则", delete: "删除未发布草稿" } : { retire: "停止新发行，保留已发权益及原规则" })} /></Form.Item>}
        {action.kind === "reward" && <>
          <RewardFacts reward={action.value} />
          <Alert type="warning" title="已消费奖励登记待追回" description="当前可用积分不减为负数，已消费奖励不会直接变成客户运费债务。" />
        </>}
        {action.kind === "expire" ? <Alert type="info" title="按原报价占用整组处理到期权益" description="占用到期可释放尚未到期的券，超出本批容量的留待下一批。结果不明时只核对原操作，不重复发起。" />
          : <Form.Item name="evidence" label="办理依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>}
      </Form>}
    </Modal></>;
}

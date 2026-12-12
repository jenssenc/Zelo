/** 嵌入原公共连接编辑页的人工确认槽；身份/企业选项、稳定原号及unknown围栏由原页面持有。 */
import { useEffect, useRef } from "react";
import { Form, FormSection, Select, Input, SaveButton, ActionButton, ConfirmAction, Alert, RecordFacts } from "@rental-os/platform-admin/ui";
import { ConfirmCarrierConnectionScope, RevokeCarrierConnectionScope, type CarrierConnectionScopeSelection,
  type CarrierConnectionScopePreparation, type CarrierConnectionScopeState } from "./contracts";

export interface CarrierConnectionScopeConfirmationProps {
  selection: CarrierConnectionScopeSelection;
  /** 原会话/权限的生命期；普通企业选择变化不重挂表单或清掉人工依据。 */
  lifetimeKey: string;
  /** 来自当前人类/会话/权限、连接版本及企业选择的原页面键，只防串显，不授予权限。 */
  scopeKey: string;
  valueScopeKey?: string;
  /** 只供已核当前企业管理岗位的真实选择，不用全租户企业列表或owner生成。 */
  enterpriseOptions: readonly { id: string; label: string }[];
  state?: CarrierConnectionScopeState;
  preparation?: CarrierConnectionScopePreparation;
  /** 原页面为本次明确动作固定的号；发出后保留至原结果核清，不能因重读而换号。 */
  operationId?: string;
  uncertainOperationId?: string;
  busy?: boolean;
  error?: string;
  onSelectionChange(ids: string[]): void;
  onDirty?(): void;
  read?(query: { connectionId: string; targetVersion: number }): Promise<unknown>;
  prepare?(selection: CarrierConnectionScopeSelection): Promise<unknown>;
  confirm?(request: ConfirmCarrierConnectionScope): Promise<unknown>;
  revoke?(request: RevokeCarrierConnectionScope): Promise<unknown>;
  original?(operationId: string): Promise<unknown>;
}
export function CarrierConnectionScopeConfirmation(props: CarrierConnectionScopeConfirmationProps) {
  return <Confirmation key={JSON.stringify([props.lifetimeKey, props.selection.connectionId, props.selection.targetVersion])} {...props} />;
}
function Confirmation(props: CarrierConnectionScopeConfirmationProps) {
  const [form] = Form.useForm<{ evidence: string }>();
  const live = useRef({ props, mounted: false });
  live.current.props = props;
  useEffect(() => { live.current.mounted = true; return () => { live.current.mounted = false; }; }, []);
  const { selection, scopeKey, valueScopeKey, busy = false, uncertainOperationId, operationId } = props;
  const inScope = Boolean(scopeKey) && scopeKey === valueScopeKey;
  const matches = (value: { connectionId: string; targetVersion: number } | undefined) => value?.connectionId === selection.connectionId && value.targetVersion === selection.targetVersion;
  const state = inScope && matches(props.state) ? props.state : undefined;
  const preparation = inScope && matches(props.preparation)
    && JSON.stringify([...props.preparation!.enterpriseIds].sort()) === JSON.stringify([...selection.enterpriseIds].sort()) ? props.preparation : undefined;
  const locked = busy || !scopeKey || Boolean(uncertainOperationId);
  const confirmationReady = !locked && operationId && preparation?.ready && state?.ready
    && preparation.currentVersion === selection.targetVersion && JSON.stringify(preparation.current) === JSON.stringify(state.record);
  const invocation = JSON.stringify([props.lifetimeKey, scopeKey, selection, operationId]);
  const current = (allowUncertain = false) => {
    const value = live.current.props;
    if (!live.current.mounted || !value.lifetimeKey || !value.scopeKey || value.busy || (!allowUncertain && value.uncertainOperationId)
      || JSON.stringify([value.lifetimeKey, value.scopeKey, value.selection, value.operationId]) !== invocation)
      throw new Error("当前页面范围已经变化，请核对原结果");
    return value;
  };
  const confirm = (values: { evidence: string }) => {
    const latest = current();
    if (!confirmationReady || !latest.confirm || !operationId || !preparation) return Promise.reject(new Error("当前企业范围不能确认，请重读原依据"));
    return latest.confirm(ConfirmCarrierConnectionScope.parse({ ...selection, operationId, expectedRevision: state!.record?.revision ?? 0,
      authorityHash: preparation.authorityHash, evidence: values.evidence }));
  };
  const query = { connectionId: selection.connectionId, targetVersion: selection.targetVersion };
  return <FormSection title="企业读取范围">
    {props.error && <Alert type="warning" title={props.error} />}
    {uncertainOperationId && <Alert type="warning" title="原办理结果待核" description={`保留原操作号 ${uncertainOperationId}，先读取原结果。`} />}
    {!inScope && (props.state || props.preparation) && <Alert type="warning" title="当前范围已变化" description="原选择结果已隐藏，请重新核对。" />}
    {state && <>
      <RecordFacts items={[{ key: "targetVersion", label: "目标版本", value: String(state.targetVersion) }, { key: "currentVersion", label: "当前配置版本", value: String(state.currentVersion) },
        { key: "state", label: "原登记", value: state.record ? state.record.state === "confirmed" ? "已确认" : "已撤回" : state.ready ? "尚无批准" : "登记依据未接通" }]} />
      {state.record && <RecordFacts items={[{ key: "enterprises", label: "原批准企业", value: state.record.approvals.map(value => value.enterpriseId).join("、") },
        { key: "user", label: "批准人", value: state.record.approval.userId }, { key: "approval", label: "原批准号", value: state.record.approval.operationId },
        { key: "change", label: "本次原办理号", value: state.record.change.operationId }, { key: "evidence", label: "批准依据", value: state.record.approval.evidence }]} />}
      <p>登记状态保留原批准；实际读取仍按当前连接、服务授权及原合同委托复核。</p>
    </>}
    <Form name={`carrier-connection-scope-${selection.connectionId}-${selection.targetVersion}`} form={form} layout="vertical" disabled={locked}
      onValuesChange={props.onDirty}>
      <Form.Item label="明确确认的企业" required><Select<string[]> mode="multiple" showSearch={false} value={selection.enterpriseIds}
        options={props.enterpriseOptions.map(value => ({ value: value.id, label: value.label }))} onChange={ids => { props.onSelectionChange(ids); props.onDirty?.(); }} /></Form.Item>
      <Form.Item name="evidence" label="人工确认或撤销依据" rules={[{ required: true, whitespace: true, max: 2000 }]}><Input.TextArea maxLength={2000} /></Form.Item>
      {preparation && <RecordFacts items={[{ key: "contracts", label: "原选定合同", value: preparation.grant.objects.mode === "selected" ? preparation.grant.objects.ids.join("、") : "原范围待核" },
        { key: "fields", label: "原选定字段", value: preparation.grant.fields.join("、") }]} />}
      {props.read && <ActionButton label="读取原登记" intent="refresh" disabled={busy || !scopeKey} onAction={async () => current(true).read!(query)} />}
      {props.prepare && <ActionButton label="核对所选范围" intent="review" disabled={locked || !selection.enterpriseIds.length}
        onAction={async () => current().prepare!({ ...selection, enterpriseIds: [...selection.enterpriseIds] })} />}
      {props.confirm && <SaveButton form={form} label="人工确认企业范围" intent="confirm" disabled={!confirmationReady} onSave={confirm} />}
      {props.revoke && <ConfirmAction label="撤销原企业范围" tone="danger" disabled={locked || !operationId || !state?.ready || state.record?.state !== "confirmed"}
        onConfirm={async () => {
          const values = await form.validateFields();
          const latest = current();
          if (locked || !operationId || !state?.record || !latest.revoke) throw new Error("当前不能撤销原范围");
          return latest.revoke(RevokeCarrierConnectionScope.parse({ ...query, operationId, expectedRevision: state.record.revision, evidence: values.evidence }));
        }} />}
    </Form>
    {uncertainOperationId && props.original && <ActionButton label="读取原办理结果" intent="review" disabled={busy || !scopeKey}
      onAction={async () => current(true).original!(uncertainOperationId)} />}
  </FormSection>;
}

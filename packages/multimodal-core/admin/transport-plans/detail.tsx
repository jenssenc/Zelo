/** 计划确认、委托双方应答和原占用解除沿公共详情与确认；历史对象保持可读，不提供通用改状态。 */
import { receivedState, planUnit } from "./shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts, type DataTableStatusTone } from "@rental-os/platform-admin/ui";
import { CancelCommission, ConfirmTransportPlan, EndCargoReservation, IssueCommission, PlanRecordSchema, ReleaseCargoHold, RespondCommission } from "../../src/transport-plans/contracts";
import { SupplierCommission } from "../../src/transport-plans/projections";
import { ActionPanel, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { dateField, destination, noteField, options, permit, planKinds, PlanRecordFacts, PlansFeedback, planStates, textField, usePlanOperation, usePlansNavigation } from "./shared";

const detailTone = (state: string): DataTableStatusTone => {
  if (["confirmed", "accepted", "recorded", "consumed"].includes(state)) return "success";
  if (["pending", "change_requested", "cancel_pending", "reserved"].includes(state)) return "warning";
  if (["rejected", "cancelled", "frozen"].includes(state)) return "error";
  return "neutral";
};

type Values = Record<string, unknown>;
export function PlanDetailPage({ supplier = false }: { supplier?: boolean }) {
  const { params } = usePlansNavigation(); return <PlanDetail key={`${params.enterpriseId}:${params.kind}:${params.recordId}:${supplier}`} supplier={supplier} />;
}
function PlanDetail({ supplier }: { supplier: boolean }) {
  const { params, can, navigate } = usePlansNavigation(), { enterpriseId, kind, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const { allowed: canPlan, active } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const [action, setAction] = useState<string>(), operation = usePlanOperation(recordId, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "plans-detail", enterpriseId, kind, recordId, supplier], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    if (supplier) {
      const commission = SupplierCommission.parse(await request(`/enterprises/${enterpriseId}/received-commissions/${recordId}`, { signal }));
      if (commission.supplierEnterpriseId !== enterpriseId || commission.id !== recordId) throw new Error("原受托关系不符"); return { supplier: true as const, commission };
    }
    const record = PlanRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-plans/${kind}/${recordId}`, { signal }));
    if (record.kind !== kind || record.value.id !== recordId || record.value.enterpriseId !== enterpriseId) throw new Error("原运输对象不符"); return { supplier: false as const, record };
  } });
  const record = query.data?.supplier === false ? query.data.record : undefined, value = record?.value ?? (query.data?.supplier ? query.data.commission : undefined);
  const permission = supplier ? "commissions:respond" : action === "release_reservation" ? "plans:manage" : "plans:confirm";
  const unavailable = !value || Boolean(query.error) || query.isFetching || operation.unknown || !operation.ready || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: !canPlan || unavailable || !action, onSave: async values => {
    if (unavailable || !value || !action) throw new Error("原对象当前不可办理");
    const base = { operationId: crypto.randomUUID(), expectedRevision: value.revision, evidence: values.evidence }, prefix = `/enterprises/${enterpriseId}`;
    if (action === "confirm") return operation.execute(`${prefix}/transport-plans/${recordId}/confirm`, ConfirmTransportPlan.parse(base));
    if (action === "issue") return operation.execute(`${prefix}/commissions/${recordId}/issue`, IssueCommission.parse(base));
    if (action === "cancel") return operation.execute(`${prefix}/commissions/${recordId}/cancel`, CancelCommission.parse(base));
    if (action === "release_reservation") return operation.execute(`${prefix}/cargo/reservations/${recordId}/release`, EndCargoReservation.parse(base));
    if (action === "release_hold") return operation.execute(`${prefix}/cargo/holds/${recordId}/release`, ReleaseCargoHold.parse(base));
    const decision = action.replace(/^external_/, "");
    return operation.execute(supplier ? `${prefix}/received-commissions/${recordId}/respond` : `${prefix}/commissions/${recordId}/external-response`,
      RespondCommission.parse({ ...base, decision, ...(supplier ? {} : { signedBy: values.signedBy, signedAt: values.signedAt }) }));
  } });
  const available: Record<string, string> = {};
  if (canPlan && supplier && can("commissions:respond")) {
    if (value?.state === "pending") Object.assign(available, { ...(active && { accept: "接受委托" }), reject: "拒绝委托", request_change: "提出委托变更" });
    if (value?.state === "cancel_pending") Object.assign(available, { confirm_cancel: "确认取消", reject_cancel: "拒绝取消" });
  }
  if (canPlan && !supplier && can("plans:confirm")) {
    if (record?.kind === "plan" && record.value.state === "draft") available.confirm = "确认运输计划";
    if (record?.kind === "hold" && record.value.state === "frozen" && record.value.sourceId === null) available.release_hold = "复核解除人工隔离";
    if (record?.kind === "commission") {
      if (active && record.value.state === "draft") available.issue = record.value.arrangement === "self" ? "确认自营安排" : "发出委托";
      if (["draft", "pending", "accepted", "rejected", "change_requested"].includes(record.value.state)) available.cancel = "撤回或申请取消委托";
      if (record.value.arrangement === "delegated" && record.value.supplierEnterpriseId === null) {
        if (record.value.state === "pending") Object.assign(available, { ...(active && { external_accept: "登记外部接受凭证" }), external_reject: "登记外部拒绝", external_request_change: "登记外部变更意见" });
        if (record.value.state === "cancel_pending") Object.assign(available, { external_confirm_cancel: "登记外部确认取消", external_reject_cancel: "登记外部拒绝取消" });
      }
    }
  }
  if (canPlan && record?.kind === "reservation" && record.value.state === "reserved" && !record.value.waybillId && can("plans:manage")) available.release_reservation = "解除原计划预留";
  const back = supplier ? destination("transport-plans-enterprise", { enterpriseId }) : value ? destination("transport-plans-order", { enterpriseId, orderId: value.orderId }) : destination("transport-plans");
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: supplier ? "受托任务" : "运输工作台", slot: "navigation", to: back }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本继续办理", execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setAction(undefined); editor.markClean(); } });
  else {
    if (canPlan && active && record?.kind === "plan" && ["draft", "confirmed"].includes(record.value.state)) actions.push({ id: "edit", kind: "navigate", label: record.value.state === "draft" ? "编辑计划" : "准备后继计划", permissions: permit("plans:manage"),
      to: destination("transport-plans-edit", { enterpriseId, orderId: record.value.orderId, recordId, mode: record.value.state === "draft" ? "edit" : "successor" }) });
    if (canPlan && active && record?.kind === "commission" && ["draft", "rejected", "change_requested", "cancelled"].includes(record.value.state)) actions.push({ id: "edit", kind: "navigate", label: record.value.state === "draft" ? "编辑委托" : "准备后继委托", permissions: permit("plans:manage"),
      to: destination("transport-plans-commission-edit", { enterpriseId, orderId: record.value.orderId, recordId, mode: record.value.state === "draft" ? "edit" : "successor" }) });
    if (action && available[action]) actions.push({ id: "execute", kind: "command", label: available[action], disabled: unavailable, pending: editor.busy, permissions: permit(permission), emphasis: "primary",
      confirmation: `确认${available[action]}？该动作按当前原版本记录，须有真实依据。`, execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  }
  const disabled = unavailable || editor.busy;
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={supplier ? "受托任务" : record ? planKinds[record.kind] : "运输记录"} status={value ? <StatusPill tone={detailTone(value.state)}>{supplier ? receivedState(value.state) : planStates[value.state] ?? value.state}</StatusPill> : undefined}
      facts={value ? [
        { key: "kind", label: "对象类型", value: supplier ? "受托分段委托" : record ? planKinds[record.kind] : "运输对象" },
        { key: "id", label: "原对象编号", value: <ShortCode value={value.id} /> },
        { key: "revision", label: "当前修订", value: <TabularText>{`v${value.revision}`}</TabularText> },
        { key: "updated", label: "更新时间", value: <TabularText>{shortAt(value.updatedAt)}</TabularText> }
      ] : undefined}
      onBack={() => supplier ? navigate("transport-plans-enterprise", { enterpriseId }) : value && navigate("transport-plans-order", { enterpriseId, orderId: value.orderId })}
      header={<CorePage<Values> title={supplier ? "受托任务" : record ? planKinds[record.kind] : "运输记录"} actions={actions}>{null}</CorePage>}>
      <PlansFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {record && <PlanRecordFacts record={record} />}
        {query.data?.supplier && <ListSection title="双边委托事实"><RecordFacts items={[{ key: "version", label: "明确版本", value: <TabularText>{`v${query.data.commission.version}`}</TabularText> },
          { key: "segment", label: "运输段", value: query.data.commission.segment.title }, { key: "cargo", label: "本方承运量", value: query.data.commission.cargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、") },
          { key: "price", label: "双方约定含税价", value: query.data.commission.agreedPrice?.totals.gross ? `CNY ${query.data.commission.agreedPrice.totals.gross}` : "尚无核明价格" }, { key: "responsibility", label: "双方责任", value: query.data.commission.responsibility, wide: true },
          { key: "evidence", label: "交接凭证要求", value: query.data.commission.evidenceRequirements, wide: true }, { key: "response", label: "原应答依据", value: query.data.commission.responseEvidence ?? "待本方确认", wide: true }]} /></ListSection>}
      </QueryState>
      {!operation.receipt && Object.keys(available).length > 0 && <ActionPanel title="本次办理"><Form.Item label="运输办理动作"><Select aria-label="运输办理动作" placeholder="请选择本次办理动作" value={action} options={options(available)} disabled={disabled || editor.dirty}
        onChange={next => { setAction(next); form.resetFields(); editor.markClean(); }} /></Form.Item>
        {action && <>{noteField(["evidence"], "真实办理依据", disabled)}{action.startsWith("external_") && <>{textField(["signedBy"], "真实外部签署人", 160, disabled)}{dateField(["signedAt"], "真实外部签署时间", disabled)}</>}</>}
      </ActionPanel>}
    </RecordDetailLayout>
  </Form>;
}

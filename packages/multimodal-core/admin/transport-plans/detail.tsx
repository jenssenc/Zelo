/** 计划确认、委托双方应答和原占用解除沿公共详情与确认；历史对象保持可读，不提供通用改状态。 */
import { planKinds, planUnit, receivedState } from "./shared";
import { useEnterpriseWorkAccess } from "../directory-shared";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { CancelCommission, ConfirmTransportPlan, EndCargoReservation, IssueCommission, PlanRecordSchema, ReleaseCargoHold, RespondCommission } from "../../src/transport-plans/contracts";
import { SupplierCommission } from "../../src/transport-plans/projections";
import { at, dateField, destination, noteField, options, permit, PlanRecordFacts, PlansFeedback, planStates, textField, usePlanOperation, usePlansNavigation } from "./shared";
import { ReversePlanDetailPage } from "./reverse";
import { procurementReceivableActions } from "../settlements/procurement-receivables";
import { CommissionWaybills } from "./commission-waybills";
import { CommissionReceiving } from "./commission-receiving";
import { ReverseCommissionCustodyFacts, ReverseCommissionHandoverFacts } from "./reverse-commission-custody";

type Values = Record<string, unknown>;
export function PlanDetailPage({ supplier = false }: { supplier?: boolean }) {
  const { params } = usePlansNavigation();
  if (!supplier && params.kind === "reverse_plan") return <ReversePlanDetailPage />;
  return <PlanDetail key={`${params.enterpriseId}:${params.kind}:${params.recordId}:${supplier}`} supplier={supplier} />;
}
function PlanDetail({ supplier }: { supplier: boolean }) {
  const { params, can, navigate } = usePlansNavigation(), { enterpriseId, kind, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const [action, setAction] = useState<string>(), operation = usePlanOperation(recordId, enterpriseId);
  const { canPlan, allowed: dispatch, active } = useEnterpriseWorkAccess(enterpriseId, "dispatch");
  const query = useQuery({ queryKey: [...queryKey, "plans-detail", enterpriseId, kind, recordId, supplier],
    refetchOnMount: supplier || kind === "commission" ? "always" : true, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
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
  if (canPlan && record?.kind === "reservation" && record.value.state === "reserved" && !record.value.waybillId && !record.value.bookingId && can("plans:manage")) available.release_reservation = "解除原计划预留";
  const back = supplier ? destination("transport-plans-enterprise", { enterpriseId }) : value ? destination("transport-plans-order", { enterpriseId, orderId: value.orderId }) : destination("transport-plans");
  const navigationUnavailable = unavailable || !query.isSuccess || query.fetchStatus !== "idle" || query.isPlaceholderData || editor.busy || editor.dirty;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: supplier ? "受托任务" : "运输工作台", slot: "navigation", to: back }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本继续办理", execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setAction(undefined); editor.markClean(); } });
  else {
    if (dispatch && record?.kind === "commission" && record.value.reverseExecution && !record.value.reverseCustodyContinuation && !record.value.reverseCustodyHandover
      && record.value.state === "accepted" && can("handovers:manage")) actions.push({
      id: "pickup-handover", kind: "navigate", label: "准备接回节点交出", permissions: permit("handovers:manage"), disabled: unavailable,
      to: destination("handovers-prepare", { enterpriseId, kind: "pickup_handover", sourceId: record.value.id }) });
    if (dispatch && record?.kind === "commission" && record.value.projectScope && !record.value.reverseExecution && record.value.state === "accepted"
      && record.value.supplierEnterpriseId && record.value.supplierEnterpriseId !== enterpriseId && can("handovers:manage")) actions.push({
      id: "project-pickup-handover", kind: "navigate", label: "准备项目节点交出", permissions: permit("handovers:manage"), disabled: unavailable || editor.busy || editor.dirty,
      to: destination("handovers-prepare", { enterpriseId, kind: "pickup_handover", sourceId: record.value.id }) });
    if (canPlan && active && record?.kind === "plan" && ["draft", "confirmed"].includes(record.value.state)) actions.push({ id: "edit", kind: "navigate", label: record.value.state === "draft" ? "编辑计划" : "准备后继计划", permissions: permit("plans:manage"),
      to: destination("transport-plans-edit", { enterpriseId, orderId: record.value.orderId, recordId, mode: record.value.state === "draft" ? "edit" : "successor" }) });
    if (canPlan && active && record?.kind === "commission" && ["draft", "rejected", "change_requested", "cancelled"].includes(record.value.state)) actions.push({ id: "edit", kind: "navigate", label: record.value.state === "draft" ? "编辑委托" : "准备后继委托", permissions: permit("plans:manage"),
      to: destination(record.value.reverseExecution ? "transport-reverse-commission-edit" : "transport-plans-commission-edit", { enterpriseId, orderId: record.value.orderId, recordId,
        ...(record.value.reverseExecution ? { reversePlanId: record.value.reverseExecution.planId, flowId: record.value.reverseExecution.flowId } : {}), mode: record.value.state === "draft" ? "edit" : "successor" }) });
    if (canPlan && active && record?.kind === "plan" && record.value.state === "confirmed" && can("plans:manage")) actions.push(
      { id: "cargo", kind: "navigate", label: "首接与货物办理", permissions: permit("plans:manage"), disabled: unavailable || editor.busy || editor.dirty,
        to: destination("transport-plans-cargo", { enterpriseId, orderId: record.value.orderId }) },
      { id: "commission", kind: "navigate", label: "准备分段委托", permissions: permit("plans:manage"), disabled: unavailable || editor.busy || editor.dirty,
        to: destination("transport-plans-commission-edit", { enterpriseId, orderId: record.value.orderId, recordId: "new", mode: "new" }) });
    const received = query.data?.supplier ? query.data.commission : undefined;
    if (received?.state === "accepted" && received.arrangement === "delegated" && received.issuedAt && received.respondedAt
      && received.supplierEnterpriseId === enterpriseId && received.enterpriseId !== enterpriseId && can("plans:read") && can("exceptions:read")) actions.push({
      id: "supplier-exceptions", kind: "navigate", label: "签收与异常", permissions: [...permit("plans:read"), ...permit("exceptions:read")],
      disabled: navigationUnavailable, to: destination("exceptions-order", { enterpriseId, orderId: received.orderId, side: "supplier" }) });
    if (received && !unavailable && can("settlements:read")) actions.push(...procurementReceivableActions(enterpriseId, received)
      .filter(action => action.kind === "navigate"));
    const executable = received ?? (record?.kind === "commission" ? record.value : undefined);
    if (dispatch && active && executable && !executable.reverseExecution && executable.state === "accepted" && executable.respondedAt
      && (executable.supplierEnterpriseId ?? executable.enterpriseId) === enterpriseId && can("waybills:read") && can("waybills:manage")) {
      actions.push({ id: "prepare-waybill", kind: "navigate", label: "准备本段运单", permissions: permit("waybills:manage"), disabled: navigationUnavailable,
        to: destination("waybills-edit", { enterpriseId, kind: "waybill", recordId: "new", commissionId: executable.id }) });
      if (executable.issuedAt && executable.segment.mode === "rail") actions.push({
        id: "prepare-railway-request", kind: "navigate", label: "核对实货并准备请车", disabled: navigationUnavailable,
        permissions: [...permit("waybills:read"), ...permit("waybills:manage")],
        to: destination("railway-request-from-commission", { enterpriseId, commissionId: executable.id }) });
    }
    if (received?.reverseExecution && ["accepted", "cancel_pending"].includes(received.state) && can("exceptions:read")) actions.push({
      id: "reverse-custody", kind: "navigate", label: "本方保管接续", to: destination("exceptions-reverse-custody-choices", { enterpriseId, commissionId: received.id }) });
    if (received?.reverseExecution && ["accepted", "cancel_pending"].includes(received.state) && can("handovers:read")) actions.push({
      id: "custody-handover-successors", kind: "navigate", label: "本方保管货物交出",
      to: destination("handovers-pickup-successors", { enterpriseId, sourceId: received.id }) });
    if (received?.reverseExecution && received.state === "accepted" && can("handovers:read")) actions.push({
      id: "reverse-receiving", kind: "navigate", label: "原上段接收与存储",
      to: destination("exceptions-reverse-commission-receiving", { enterpriseId, planId: received.planId, flowId: received.reverseExecution.flowId, receiverCommissionId: received.id }) });
    if (dispatch && active && received?.reverseExecution && received.state === "accepted" && received.respondedAt && can("waybills:read") && can("waybills:manage")) actions.push({
      id: "reverse-waybill", kind: "navigate", label: "准备逆向受托运单", permissions: permit("waybills:manage"), disabled: navigationUnavailable,
      to: destination("waybills-reverse-commission-edit", { enterpriseId, reversePlanId: received.planId, segmentId: received.segmentId, commissionId: received.id }) });
    if (action && available[action]) actions.push({ id: "execute", kind: "command", label: available[action], disabled: unavailable, pending: editor.busy, permissions: permit(permission), emphasis: "primary",
      confirmation: `确认${available[action]}？该动作按当前原版本记录，须有真实依据。`, execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  }
  const disabled = unavailable || editor.busy;
  const commission = query.data?.supplier ? query.data.commission : record?.kind === "commission" ? record.value : undefined;
  const title = supplier ? "受托任务" : record ? planKinds[record.kind] : "运输记录";
  const status = value && (supplier ? receivedState(value.state) : planStates[value.state]);
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={title} status={status}
      onBack={() => supplier ? navigate("transport-plans-enterprise", { enterpriseId }) : value && navigate("transport-plans-order", { enterpriseId, orderId: value.orderId })}
      header={<CorePage<Values> title={title} actions={actions}>{null}</CorePage>}>
      <PlansFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {record && <PlanRecordFacts record={record} />}
        {commission && query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData &&
          <CommissionWaybills enterpriseId={enterpriseId} commission={commission}
            navigationDisabled={editor.dirty || editor.busy || operation.unknown || operation.busy} />}
        {commission && query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData &&
          <CommissionReceiving enterpriseId={enterpriseId} commission={commission} navigationDisabled={navigationUnavailable} />}
        {commission?.arrangement === "delegated" && <ListSection title="原采购双方与结算期限"><RecordFacts items={[
          { key: "buyer", label: "原采购方", value: commission.procurementParties
            ? `${commission.procurementParties.buyer.legalName} · ${commission.procurementParties.buyer.registrationCode} · 修订 ${commission.procurementParties.buyer.revision}` : "原采购方快照缺失，待核" },
          { key: "supplier", label: "原供应方", value: commission.procurementParties
            ? `${commission.procurementParties.supplier.legalName} · ${commission.procurementParties.supplier.entityKind === "organization" ? "组织" : "个人"} · ${commission.procurementParties.supplier.registrationCode ?? "登记证号未提供"} · 目录修订 ${commission.procurementParties.supplier.revision}` : "原供应方快照缺失，待核" },
          { key: "terms", label: "逐项结算期限", wide: true, value: commission.settlementTerms?.length ? commission.settlementTerms.map((term, index) => {
            const title = "agreedPrice" in commission ? commission.agreedPrice?.lines.find(line => line.lineId === term.lineId)?.title
              : commission.calculation?.lines.find(line => line.lineId === term.lineId)?.snapshot?.charge.name;
            return `${title ?? `采购费用 ${index + 1}`}：${at(term.dueAt)}；${term.evidence}`;
          }).join("\n") : "原采购结算期限缺失，待核；不得套用客户账期" }
        ]} /></ListSection>}
        <ReverseCommissionCustodyFacts value={query.data?.supplier ? query.data.commission.reverseCustodyContinuation
          : record?.kind === "commission" ? record.value.reverseCustodyContinuation : undefined} />
        <ReverseCommissionHandoverFacts value={query.data?.supplier ? query.data.commission.reverseCustodyHandover
          : record?.kind === "commission" ? record.value.reverseCustodyHandover : undefined} />
        {query.data?.supplier && <ListSection title="双边委托事实"><RecordFacts items={[{ key: "version", label: "明确版本", value: query.data.commission.version },
          { key: "direction", label: "承运范围", value: query.data.commission.reverseExecution ? "原逆向批次" : "原正向运输" },
          { key: "segment", label: "运输段", value: query.data.commission.segment.title }, { key: "cargo", label: "本方承运量", value: query.data.commission.cargo.map(line => `${line.quantity} ${planUnit(line.unit)}`).join("、") },
          { key: "price", label: "双方约定含税价", value: query.data.commission.agreedPrice?.totals.gross ?? "尚无核明价格" }, { key: "responsibility", label: "双方责任", value: query.data.commission.responsibility, wide: true },
          { key: "evidence", label: "交接凭证要求", value: query.data.commission.evidenceRequirements, wide: true }, { key: "response", label: "原应答依据", value: query.data.commission.responseEvidence ?? "待本方确认", wide: true }]} /></ListSection>}
      </QueryState>
      {!operation.receipt && Object.keys(available).length > 0 && <ListSection title="本次办理"><Select aria-label="运输办理动作" value={action} options={options(available)} disabled={disabled || editor.dirty}
        onChange={next => { setAction(next); form.resetFields(); editor.markClean(); }} />
        {action && <>{noteField(["evidence"], "真实办理依据", disabled)}{action.startsWith("external_") && <>{textField(["signedBy"], "真实外部签署人", 160, disabled)}{dateField(["signedAt"], "真实外部签署时间", disabled)}</>}</>}
      </ListSection>}
    </RecordDetailLayout>
  </Form>;
}

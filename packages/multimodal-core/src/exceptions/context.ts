/** 签收复用原身份、成员、本人合同和唯一操作号；监管不能代企业写，外部签署与平台本人动作分别留据。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { Order } from "../orders/contracts";
import type { TransportProject } from "../orders/project-contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { ExceptionsReceiptSchema, type ExceptionPermission, type ExceptionRecord, type ExceptionRecordKind, type ExceptionRecordOf, type ExceptionsReceipt } from "./contracts";
import type { ExceptionEvent, ExceptionsContext, ExceptionsDependencies, ExceptionsExecution } from "./ports";
import { assertContractAdjustmentResultIn } from "./change-contract-execution";
import { assertChangeCommissionCancellationIn } from "./change-commission-results";
import { assertReverseReturnReceiptIn } from "./reverse-return-receipts";
import { assertOriginReturnReceiptIn } from "./origin-return-receipts";
import { assertDispositionDecisionReceiptIn } from "./disposition-supersession";

import { assertReverseCustodyReceiptIn } from "./reverse-custody-facts";

export function exceptionDenied(message: string): never { throw new MultimodalError("denied", message); }
export class ExceptionsWorkflow {
  constructor(readonly execution: ExceptionsExecution, readonly dependencies: ExceptionsDependencies, readonly clock: () => Date) {}
  context(principal: CorePrincipal, context: Omit<ExceptionsContext, "principal">): ExceptionsContext {
    if (principal.tenantId !== context.access.tenantId || principal.subjectId !== context.access.userId) exceptionDenied("原身份与当前签收业务范围不符");
    return { ...context, principal };
  }
  require(context: ExceptionsContext, permission: ExceptionPermission | "orders:self") {
    this.context(context.principal, context);
    if (permission === "orders:self") {
      if (context.principal.audience !== "client" || !context.access.orderPermissions.includes(permission)) exceptionDenied("须从本人客户合同入口办理");
    } else if (context.principal.audience !== "operator" || !context.access.exceptionPermissions.includes(permission)) exceptionDenied("缺少当前签收异常权限");
  }
  async enterprise(context: ExceptionsContext, id: string, permission: ExceptionPermission, write = false) {
    this.require(context, permission);
    if (write && context.access.supervisionRead) exceptionDenied("监管身份不能代企业办理签收与异常处置");
    const value = await context.store.find(Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原企业不存在或不可见");
    if (!write && context.access.supervisionRead && context.access.dataScope === "all") return value;
    const scope = context.access.dataScope === "all" || context.access.dataScope === "own" && value.createdBy === context.access.userId
      || context.access.dataScope === "organization" && context.access.organizationId !== null && value.organizationId === context.access.organizationId;
    const member = (await context.store.members(id)).find(item => item.userId === context.access.userId && item.active);
    const roles = permission === "exceptions:confirm" ? ["administrator", "business"] : ["administrator", "business", "dispatch", "operations"];
    if (!scope || !member || write && !roles.includes(member.role)) exceptionDenied("当前企业成员岗位或数据范围不能办理该动作");
    if (write && !["active", "suspended"].includes(value.state)) planConflict("当前企业不能登记履约事实"); return value;
  }
  async order(context: ExceptionsContext, id: string): Promise<Order> {
    const value = await context.store.orders.get("order", Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId || value.kind !== "transport" || value.payload.kind !== "transport")
      throw new MultimodalError("not_found", "原运输合同不存在或范围不符");
    await this.project(context, value); return value;
  }
  async project(context: ExceptionsContext, order: Order): Promise<TransportProject | null> {
    this.context(context.principal, context);
    if (!order.projectScope) return null;
    if (!this.dependencies.orders) planConflict("原项目合同范围参加者尚未接通");
    const authority = await this.dependencies.orders!.projects.contractScopeIn(context, order);
    if (authority.source !== "customer_confirmed") planConflict("项目合同缺少原已接受范围");
    return authority.project;
  }
  async customer(context: ExceptionsContext, order: Order, write = false) {
    this.require(context, "orders:self");
    if (!this.dependencies.orders) planConflict("原合同本人权限参加者尚未接通");
    await this.dependencies.orders!.assertReadIn(context, { kind: "order", value: order }, "customer");
    await this.dependencies.orders!.workflow.customerParty(context, order.enterpriseId, order.customerId, context.access.userId, write);
  }
  async owner(context: ExceptionsContext, order: Order, enterpriseId: string, permission: ExceptionPermission, write = false) {
    await this.enterprise(context, enterpriseId, permission, write);
    if (enterpriseId !== order.enterpriseId) exceptionDenied("须由本合同责任企业办理，受托方不能代客户或整单企业处置");
  }
  async get<K extends ExceptionRecordKind>(context: ExceptionsContext, kind: K, id: string): Promise<ExceptionRecordOf<K>> {
    const value = await context.store.exceptions.get(kind, Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原签收或异常对象不存在"); return value;
  }
  async waybill(context: ExceptionsContext, id: string) {
    const waybill = await context.store.waybills.get("waybill", Id.parse(id));
    if (!waybill || waybill.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原运单不存在");
    if (!this.dependencies.waybills) planConflict("原运单执行依据只读参加者尚未接通");
    const scope = await this.dependencies.waybills!.readBasisIn(context, waybill);
    if (scope.order.kind !== "transport" || scope.order.payload.kind !== "transport"
      || scope.commission && (!scope.commission.respondedAt || !scope.commission.issuedAt)) exceptionDenied("原运单缺少真实直接合同或已接受委托依据");
    return { ...scope, waybill };
  }
  async finalWaybill(context: ExceptionsContext, id: string) {
    const scope = await this.waybill(context, id), { order, waybill, plan } = scope;
    if (scope.reverse || waybill.reverseExecution) planConflict("逆向运单须沿原退回处置核收，不能再次提出正向最终交付");
    const flow = plan.flows.find(value => value.id === waybill.flowId && value.segmentId === waybill.segmentId), segment = plan.segments.find(value => value.id === waybill.segmentId);
    if (waybill.state !== "arrived" || !waybill.arrivedAt || !flow || !segment || plan.flows.some(value => value.sources.some(source => source.flowId === flow.id))
      || !["confirmed", "superseded"].includes(plan.state) || waybill.receiver.node?.id !== segment.to.id || waybill.receiver.node?.version !== segment.to.version)
      planConflict("仅原计划最终批次的已到达运单可提出最终交付，中间段不得冒充签收");
    if (order.payload.kind !== "transport") planConflict("独立服务没有货物签收");
    const destination = scope.project ? scope.project.project.segments.at(-1)?.to : order.payload.destination.node;
    if (destination && (destination.id !== segment.to.id || destination.version !== segment.to.version)) planConflict("最终交付节点与合同约定不符，先办理原合同变更");
    return scope;
  }
  async assertReadIn(context: ExceptionsContext, record: ExceptionRecord, enterpriseId?: string) {
    const value = record.value, order = await this.order(context, value.orderId);
    if (record.kind === "incident_draft" && (value.createdBy !== context.access.userId
      || record.value.requesterEnterpriseId !== (context.principal.audience === "client" ? null : enterpriseId)))
      exceptionDenied("异常准备材料仅供原申请人在原入口读取，其他方读取已提交的正式异常");
    if (record.kind === "emergency_plan" && (context.principal.audience === "client" || enterpriseId !== record.value.operatorEnterpriseId))
      exceptionDenied("企业预案只供本企业读取，客户读取已发生措施及后补确认");
    if (record.kind === "claim" && record.value.direction === "supplier_recovery" && context.principal.audience === "client")
      exceptionDenied("客户只读本合同客户赔付，企业内部供应商追偿不对货主公开");
    if (record.kind === "change_request" && record.value.requesterEnterpriseId && record.value.requesterEnterpriseId !== record.value.enterpriseId && context.principal.audience === "client")
      exceptionDenied("受托企业向合同方提交的内部变更申请不直接开放客户，客户条款须原责任企业另行确认");
    if (record.kind === "change_request" && !record.value.submittedAt && (record.value.createdBy !== context.access.userId
      || record.value.requesterEnterpriseId !== (context.principal.audience === "client" ? null : enterpriseId))) exceptionDenied("未提交的变更申请只供原申请人在原入口读取，撤回草稿也不向对方公开");
    if (value.tenantId !== order.tenantId || value.enterpriseId !== order.enterpriseId || value.customerUserId !== order.customerUserId
      || value.projectId !== order.projectScope?.projectId) exceptionDenied("原异常对象与合同范围不符");
    if (context.principal.audience === "client") { await this.customer(context, order); return; }
    if (!enterpriseId) exceptionDenied("企业读取须具有明确受权企业范围");
    await this.enterprise(context, enterpriseId, "exceptions:read");
    if (enterpriseId === order.enterpriseId) return;
    if (record.kind === "change_request") {
      if (record.value.requesterEnterpriseId !== enterpriseId || record.value.operatorEnterpriseId !== enterpriseId || !record.value.proposal.waybillId)
        exceptionDenied("受托方只能读取本方沿真实运单提出的申请");
      const scope = await this.waybill(context, record.value.proposal.waybillId);
      if (scope.order.id !== order.id || scope.waybill.operatorEnterpriseId !== enterpriseId) exceptionDenied("变更申请的原受托范围不符");
      return;
    }
    if (!["delivery", "incident", "incident_draft", "emergency", "emergency_plan"].includes(record.kind) || value.operatorEnterpriseId !== enterpriseId
      || !("waybillId" in value) || !value.waybillId) exceptionDenied("受托企业只可读取本段签收和异常，不开放收货授权及整单处置");
    const scope = await this.waybill(context, value.waybillId);
    if (scope.order.id !== order.id || scope.waybill.operatorEnterpriseId !== enterpriseId) exceptionDenied("该异常不是本企业原受托段");
  }
  stamp(context: ExceptionsContext, order: Order, operatorEnterpriseId: string, previous?: { id: string; revision: number; createdAt: string; createdBy: string }) {
    expectPlanRevision(previous, previous?.revision ?? 0); const now = this.clock().toISOString();
    return { id: previous?.id ?? randomUUID(), revision: (previous?.revision ?? 0) + 1, tenantId: context.access.tenantId,
      enterpriseId: order.enterpriseId, operatorEnterpriseId, orderId: order.id, customerUserId: order.customerUserId,
      ...(order.projectScope ? { projectId: order.projectScope.projectId } : {}),
      createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
  }
  result(context: ExceptionsContext, order: Order, actorEnterpriseId: string | null, operationId: string, action: ExceptionsReceipt["action"], records: ExceptionRecord[]) {
    const source = records.find(record => record.kind === "claim" || record.kind === "emergency");
    return ExceptionsReceiptSchema.parse({ operationId, action, tenantId: context.access.tenantId, enterpriseId: order.enterpriseId,
      actorEnterpriseId, orderId: order.id, requesterUserId: order.customerUserId, ...(source && "incidentId" in source.value ? { incidentId: source.value.incidentId } : {}),
      records: records.map(record => ({ kind: record.kind, id: record.value.id, revision: record.value.revision, state: record.value.state })) });
  }
  async assertReceipt(context: ExceptionsContext, receipt: ExceptionsReceipt) {
    await this.assertReceiptFactsIn(context, receipt);
    if (receipt.action === "respond_reverse_custody") {
      if (!receipt.actorEnterpriseId || context.access.supervisionRead) exceptionDenied("原保管答复只供当前获权办理企业核对");
      await this.enterprise(context, receipt.actorEnterpriseId, "exceptions:read"); return;
    }
    if (receipt.action === "handover_reverse_return") {
      if (!receipt.actorEnterpriseId) exceptionDenied("原交出缺少实际保管企业");
      await this.enterprise(context, receipt.actorEnterpriseId!, "exceptions:read");
      const saved = await context.store.exceptions.version("disposition", receipt.records[0].id, receipt.records[0].revision);
      const scope = saved?.reverseWaybillId ? await this.waybill(context, saved.reverseWaybillId) : null;
      if (!scope?.reverse || scope.waybill.operatorEnterpriseId !== receipt.actorEnterpriseId) exceptionDenied("原交出不属于当前企业的准确逆向运单");
      return;
    }
    for (const reference of receipt.records) {
      const current = await this.get(context, reference.kind, reference.id);
      await this.assertReadIn(context, { kind: reference.kind, value: current } as ExceptionRecord, receipt.actorEnterpriseId ?? receipt.enterpriseId);
    }
  }
  /** 原同事务参加者核已持有收据的历史事实；不返回业务材料或授读取权，公开恢复仍逐项走assertReceipt。 */
  async assertReceiptFactsIn(context: ExceptionsContext, receipt: ExceptionsReceipt) {
    this.context(context.principal, context);
    if (receipt.tenantId !== context.access.tenantId) exceptionDenied("原操作收据不属于本租户");
    const order = await this.order(context, receipt.orderId);
    if (order.enterpriseId !== receipt.enterpriseId || order.customerUserId !== receipt.requesterUserId) exceptionDenied("原收据与合同主体不符");
    await assertDispositionDecisionReceiptIn(context, receipt);
    await assertOriginReturnReceiptIn(context, receipt);
    await assertReverseReturnReceiptIn(context, receipt);
    await assertReverseCustodyReceiptIn(context, receipt);
    if (receipt.action === "apply_change_contract") {
      const result = receipt.contractAdjustment;
      if (!result || result.orderId !== order.id || receipt.records.length !== 1 || receipt.records[0].kind !== "change_request"
        || receipt.records[0].id !== result.requestId || receipt.records[0].revision !== result.requestRevision + 1)
        exceptionDenied("原合同调整收据缺少准确申请与结果回链");
      await assertContractAdjustmentResultIn(context, result!, receipt.operationId);
    } else if (receipt.contractAdjustment) exceptionDenied("其他办理不能附带未经对应动作实施的合同调整");
    if (receipt.action === "apply_change_commissions") {
      if (!receipt.commissionCancellations?.length || receipt.actorEnterpriseId !== order.enterpriseId || receipt.records.length !== 1
        || receipt.records[0].kind !== "change_request" || receipt.commissionCancellations.some(reference => reference.requestId !== receipt.records[0].id
          || reference.requestRevision + 1 !== receipt.records[0].revision || reference.operationId === receipt.operationId)
        || new Set(receipt.commissionCancellations.map(reference => reference.commissionId)).size !== receipt.commissionCancellations.length
        || new Set(receipt.commissionCancellations.map(reference => reference.operationId)).size !== receipt.commissionCancellations.length)
        exceptionDenied("原委托取消父收据缺少准确申请与原操作结果");
    } else if (receipt.commissionCancellations) exceptionDenied("其他动作不能夹带原委托取消结果");
    for (const reference of receipt.records) {
      const saved = await context.store.exceptions.version(reference.kind, reference.id, reference.revision);
      if (!saved || saved.state !== reference.state || saved.orderId !== order.id || saved.enterpriseId !== order.enterpriseId || saved.tenantId !== order.tenantId
        || saved.projectId !== order.projectScope?.projectId)
        exceptionDenied("原操作缺少相符的历史业务版本");
      if (["claim", "emergency"].includes(reference.kind) && (!receipt.incidentId || !("incidentId" in saved) || saved.incidentId !== receipt.incidentId)) exceptionDenied("原办理收据与异常来源不符");
      if ("resultWaybillRevision" in saved && saved.resultWaybillRevision !== undefined) {
        if (reference.kind !== "delivery" || !["confirm_delivery", "verify_delivery_proxy"].includes(receipt.action)
          || saved.state !== "confirmed" || !saved.signature || saved.resultWaybillRevision <= saved.waybillRevision)
          exceptionDenied("原签收结果缺少准确确认动作与运单版本");
        const bill = await context.store.waybills.version("waybill", saved.waybillId, saved.resultWaybillRevision);
        if (!bill || bill.reverseExecution || bill.tenantId !== order.tenantId || bill.orderId !== order.id || bill.enterpriseId !== order.enterpriseId
          || bill.revision !== saved.resultWaybillRevision || bill.operatorEnterpriseId !== saved.operatorEnterpriseId || bill.planId !== saved.planId
          || JSON.stringify(bill.projectExecution) !== JSON.stringify(saved.projectExecution) || !["arrived", "completed"].includes(bill.state)
          || bill.updatedBy !== saved.updatedBy || Date.parse(bill.updatedAt) !== Date.parse(saved.updatedAt))
          exceptionDenied("原签收收据缺少同次准确运单结果历史");
      }
      if ("resultWaybill" in saved && saved.resultWaybill) {
        if (reference.kind !== "disposition" || !["execute_disposition", "confirm_reverse_return"].includes(receipt.action) || saved.kind !== "confirmed_return" || saved.state !== "executed"
          || !saved.reverseWaybillId || saved.resultWaybill.id !== saved.reverseWaybillId) exceptionDenied("原退回运单结果不属于本次实际处置");
        const bill = await context.store.waybills.version("waybill", saved.resultWaybill.id, saved.resultWaybill.revision);
        if (!bill || !bill.reverseExecution || bill.orderId !== order.id || bill.enterpriseId !== order.enterpriseId || bill.operatorEnterpriseId !== (receipt.action === "confirm_reverse_return" ? saved.reverseReturnHandover?.enterpriseId : receipt.actorEnterpriseId)
          || bill.revision !== saved.resultWaybill.revision || bill.state !== saved.resultWaybill.state || bill.updatedBy !== saved.updatedBy
          || Date.parse(bill.updatedAt) !== Date.parse(saved.updatedAt)) exceptionDenied("原退回收据缺少同次准确运单结束历史");
      }
      if (receipt.action === "withdraw_disposition") {
        if (receipt.actorEnterpriseId !== order.enterpriseId || receipt.records.length !== 1 || reference.kind !== "disposition" || reference.state !== "withdrawn"
          || !("withdrawal" in saved) || !saved.withdrawal || saved.withdrawal.by !== saved.updatedBy
          || Date.parse(saved.withdrawal.at) !== Date.parse(saved.updatedAt) || saved.customerDecision || saved.movementId || saved.occurredAt
          || saved.targetPositionIds.length || saved.executionEvidence || saved.counterpartyReceipt)
          exceptionDenied("原撤回收据缺少责任企业、未确认状态或准确撤回历史");
        const previous = await context.store.exceptions.version("disposition", reference.id, reference.revision - 1);
        if (!previous || previous.state !== "proposed" || previous.customerDecision || previous.withdrawal || previous.movementId || previous.occurredAt
          || previous.targetPositionIds.length || previous.executionEvidence || previous.counterpartyReceipt
          || previous.orderId !== saved.orderId || previous.incidentId !== saved.incidentId || previous.kind !== saved.kind
          || JSON.stringify(previous.lines) !== JSON.stringify(saved.lines) || JSON.stringify(previous.reverseArrangement) !== JSON.stringify(saved.reverseArrangement)
          || JSON.stringify(previous.supersedes) !== JSON.stringify(saved.supersedes) || previous.supersededBy || saved.supersededBy)
          exceptionDenied("撤回不能抹掉原客户决定、数量事实或更换原处置提案");
      }
      if (receipt.action === "apply_change_contract" && (reference.kind !== "change_request" || !("agreement" in saved)
        || saved.agreement?.executionStatus !== "contract_applied" || saved.agreement.contractExecution?.operationId !== receipt.operationId
        || saved.agreement.contractExecution?.adjustmentId !== receipt.contractAdjustment?.adjustmentId)) exceptionDenied("原申请历史缺少同次合同实施结果");
      if (receipt.action === "apply_change_commissions") {
        if (reference.kind !== "change_request" || !("agreement" in saved)) exceptionDenied("原委托取消缺少申请历史");
        for (const cancellation of receipt.commissionCancellations!) {
          if (!saved.agreement?.commissionExecutions?.some(value => JSON.stringify(value) === JSON.stringify(cancellation))
            || cancellation.appliedBy !== saved.updatedBy || Date.parse(cancellation.appliedAt) > Date.parse(saved.updatedAt))
            exceptionDenied("原申请历史缺少同次准确委托取消回链");
          await assertChangeCommissionCancellationIn(context, order, saved, cancellation);
        }
      }
    }
  }
  change<Input extends { operationId: string }>(principal: CorePrincipal, actorEnterpriseId: string | null, permission: ExceptionPermission | "orders:self",
    action: ExceptionsReceipt["action"], target: string | null, input: Input, work: (context: ExceptionsContext) => Promise<ExceptionsReceipt>) {
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: false }, (store, access) =>
      this.changeIn(this.context(principal, { store, access }), actorEnterpriseId, permission, action, target, input, work));
  }
  /** 原批准参加者与普通入口共用同一指纹和操作表；本方法不另开事务。 */
  async changeIn<Input extends { operationId: string }>(context: ExceptionsContext, actorEnterpriseId: string | null, permission: ExceptionPermission | "orders:self",
    action: ExceptionsReceipt["action"], target: string | null, input: Input, work: (context: ExceptionsContext) => Promise<ExceptionsReceipt>) {
    this.require(context, permission);
    if (permission !== "orders:self") await this.enterprise(context, Id.parse(actorEnterpriseId), permission, true);
    const prior = await this.originalIn(context, actorEnterpriseId, permission, action, target, input);
    if (prior.status === "recorded") return prior.receipt;
    const receipt = await work(context);
    await context.store.exceptions.saveReceipt({ ...receipt, actorId: context.access.userId,
      fingerprint: this.fingerprint(context.principal, actorEnterpriseId, permission, action, target, input) }); return receipt;
  }
  private fingerprint(principal: CorePrincipal, actorEnterpriseId: string | null, permission: ExceptionPermission | "orders:self",
    action: ExceptionsReceipt["action"], target: string | null, input: { operationId: string }) {
    return createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, actorEnterpriseId, permission, action, target, input])).digest("hex");
  }
  async observeIn(context: ExceptionsContext, actorEnterpriseId: string | null, permission: ExceptionPermission | "orders:self",
    action: ExceptionsReceipt["action"], target: string | null, input: { operationId: string }) {
    this.context(context.principal, context);
    this.require(context, actorEnterpriseId ? "exceptions:read" : "orders:self");
    return this.originalIn(context, actorEnterpriseId, permission, action, target, input);
  }
  private async originalIn(context: ExceptionsContext, actorEnterpriseId: string | null, permission: ExceptionPermission | "orders:self",
    action: ExceptionsReceipt["action"], target: string | null, input: { operationId: string }) {
    const prior = await context.store.exceptions.operation(input.operationId);
    if (prior.status === "absent") return { status: "unknown" as const };
    if (prior.status !== "recorded" || prior.receipt.actorId !== context.access.userId
      || prior.receipt.fingerprint !== this.fingerprint(context.principal, actorEnterpriseId, permission, action, target, input))
      throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
    await this.assertReceipt(context, prior.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = prior.receipt;
    return { status: "recorded" as const, receipt };
  }
  async event(context: ExceptionsContext, receipt: ExceptionsReceipt, type: ExceptionEvent["type"], evidence: string) {
    if (!this.dependencies.events) planConflict("原业务消息参加者尚未接通，本次动作未提交");
    const record = receipt.records[0], version = await context.store.exceptions.version(record.kind, record.id, record.revision);
    if (!version || version.tenantId !== receipt.tenantId || version.orderId !== receipt.orderId || version.state !== record.state) planConflict("事件须读取本次准确已存业务版本");
    await this.dependencies.events!.appendIn(context, { tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, actorEnterpriseId: receipt.actorEnterpriseId,
      ...(version.projectId ? { projectId: version.projectId } : {}),
      orderId: receipt.orderId, requesterUserId: receipt.requesterUserId, operationId: receipt.operationId, type, record, occurredAt: version.updatedAt, evidence });
  }
}

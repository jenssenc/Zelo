/** 签收复用原身份、成员、本人合同和唯一操作号；监管不能代企业写，外部签署与平台本人动作分别留据。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { Order } from "../orders/contracts";
import type { TransportProject } from "../orders/project-contracts";
import { doorDeliveryEndpointIssue, evaluateDeliveryPayment, hasDeliveryPaymentCondition } from "../orders/rules";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import type { TransportReference } from "../transport-resources/contracts";
import { arrivalRoute } from "../waybills/context";
import { ExceptionsReceiptSchema, type Delivery, type DeliverySignature, type ExceptionPermission, type ExceptionRecord, type ExceptionRecordKind, type ExceptionRecordOf, type ExceptionsReceipt } from "./contracts";
import type { ExceptionEvent, ExceptionsContext, ExceptionsDependencies, ExceptionsExecution, StoredExceptionsReceipt } from "./ports";
import { assertContractAdjustmentResultIn, assertReturnedDeliveryTerminationReceiptIn } from "./change-contract-execution";
import { assertChangeCommissionCancellationIn } from "./change-commission-results";
import { assertReverseReturnReceiptIn } from "./reverse-return-receipts";
import { assertOriginReturnReceiptIn } from "./origin-return-receipts";
import { assertDispositionDecisionReceiptIn } from "./disposition-supersession";

import { assertReverseCustodyReceiptIn } from "./reverse-custody-facts";
import { assertNonCollectionSupervisionReceiptIn } from "./non-collection-supervision";
import { uncollectedCustodian, uncollectedReportIn } from "./uncollected-reverse-source";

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
    if (write && (context.access.supervisionRead || context.access.operationsRead || context.access.globalRead))
      exceptionDenied("平台及监管身份不能代企业办理签收与异常处置");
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
    return (await this.projectAuthority(context, order))?.project ?? null;
  }
  async projectAuthority(context: ExceptionsContext, order: Order) {
    this.context(context.principal, context);
    if (!order.projectScope) return null;
    if (!this.dependencies.orders) planConflict("原项目合同范围参加者尚未接通");
    const authority = await this.dependencies.orders!.projects.contractScopeIn(context, order);
    if (authority.source !== "customer_confirmed") return planConflict("项目合同缺少原已接受范围");
    return authority;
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
  async deliveryPaymentIn(context: ExceptionsContext, order: Order) {
    this.context(context.principal, context);
    if (!hasDeliveryPaymentCondition(order)) return undefined;
    const observer = this.dependencies.orders?.workflow.dependencies.payments;
    return evaluateDeliveryPayment(order, observer ? await observer.observeIn(context, order) : null);
  }
  async requireDeliveryPaymentIn(context: ExceptionsContext, order: Order) {
    const status = await this.deliveryPaymentIn(context, order);
    if (status === "pending_payment") planConflict("本合同原已核收款未达到约定的交付前付款条件，请合同责任企业财务核对");
    if (status === "needs_reconciliation") planConflict("本合同交付前付款缺少可信原收款结果，请合同责任企业财务核对");
  }
  private async assertIssuedReleaseIn(context: ExceptionsContext, order: Order, delivery: Delivery) {
    const release = delivery.release;
    if (!release || release.deliveryRevision > delivery.revision) return planConflict("本批缺少准确的原放货指令");
    const original = await context.store.exceptions.operation(release.operationId);
    if (original.status !== "recorded") return planConflict("原放货指令缺少同号收据，须先核对原结果");
    const { receipt } = original, reference = receipt.records[0];
    if (receipt.action !== "issue_delivery_release" || receipt.operationId !== release.operationId || receipt.actorId !== release.issuedBy
      || receipt.tenantId !== order.tenantId || receipt.orderId !== order.id || receipt.requesterUserId !== order.customerUserId
      || receipt.enterpriseId !== order.enterpriseId || receipt.actorEnterpriseId !== order.enterpriseId || receipt.records.length !== 1
      || reference.kind !== "delivery" || reference.id !== delivery.id || reference.revision !== release.deliveryRevision || reference.state !== "offered")
      return planConflict("原放货指令收据与本合同、本批次或签发人不符");
    const version = await context.store.exceptions.version("delivery", delivery.id, release.deliveryRevision);
    if (!version || version.state !== "offered" || version.orderId !== order.id || version.tenantId !== order.tenantId
      || version.enterpriseId !== order.enterpriseId || version.customerUserId !== order.customerUserId || version.projectId !== delivery.projectId
      || version.operatorEnterpriseId !== delivery.operatorEnterpriseId || version.waybillId !== delivery.waybillId || version.planId !== delivery.planId
      || version.node.id !== delivery.node.id || version.node.version !== delivery.node.version || version.updatedBy !== release.issuedBy || version.updatedAt !== release.issuedAt
      || JSON.stringify(version.lines) !== JSON.stringify(delivery.lines) || JSON.stringify(version.holdIds) !== JSON.stringify(delivery.holdIds)
      || JSON.stringify(version.release) !== JSON.stringify(release))
      return planConflict("原放货指令缺少相符的不可变批次修订");
    return release;
  }
  async requireDeliveryReleaseIn(context: ExceptionsContext, order: Order, delivery: Delivery,
    signature: Pick<DeliverySignature, "authorityId" | "authorityRevision" | "signedAt">) {
    // 缺字段只用于已存历史待签；新批次显式保存 null，签发前不能形成正式签收。
    if (delivery.release === undefined) return;
    if (delivery.release === null) return planConflict("本批尚未由合同责任企业签发放货指令");
    const release = await this.assertIssuedReleaseIn(context, order, delivery);
    if (signature.authorityId !== release.authorityId || signature.authorityRevision !== release.authorityRevision
      || Date.parse(signature.signedAt) < Date.parse(release.issuedAt))
      return planConflict("签收须使用原放货指定的收货授权，实际签收时间不得早于签发");
  }
  customerPickupNode(order: Order) {
    const quote = order.acceptedQuote;
    if (quote?.terms.deliveryMethod !== "customer_pickup") return undefined;
    const node = order.projectScope?.service.to ?? (order.payload.kind === "transport" ? order.payload.destination.node : null);
    if (!node || order.kind !== "transport" || quote.state !== "accepted" || quote.id !== order.quoteId || quote.version !== order.quoteVersion
      || quote.tenantId !== order.tenantId || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId
      || quote.customerUserId !== order.customerUserId) return planConflict("自提须沿本合同原成交报价及准确交付节点");
    return node;
  }
  private async assertPickupCheckIn(context: ExceptionsContext, order: Order, delivery: Delivery) {
    const check = delivery.pickupCheck, release = delivery.release, node = this.customerPickupNode(order);
    if (!node || !delivery.customerPickup || !check || !release || check.releaseOperationId !== release.operationId
      || node.id !== delivery.node.id || node.version !== delivery.node.version || check.deliveryRevision > delivery.revision
      || check.deliveryRevision !== release.deliveryRevision + 1 || Date.parse(check.checkedAt) < Date.parse(release.issuedAt))
      return planConflict("本批缺少与原自提放货对应的现场人车核验");
    const original = await context.store.exceptions.operation(check.operationId);
    if (original.status !== "recorded") return planConflict("现场人车核验缺少同号收据，须先核对原结果");
    const { receipt } = original, ref = receipt.records[0];
    if (receipt.action !== "verify_delivery_pickup" || receipt.operationId !== check.operationId || receipt.actorId !== check.checkedBy
      || receipt.actorEnterpriseId !== delivery.operatorEnterpriseId || receipt.tenantId !== order.tenantId || receipt.orderId !== order.id
      || receipt.enterpriseId !== order.enterpriseId || receipt.requesterUserId !== order.customerUserId || receipt.records.length !== 1
      || ref.kind !== "delivery" || ref.id !== delivery.id || ref.revision !== check.deliveryRevision || ref.state !== "offered")
      return planConflict("现场人车核验与原批次、保管方或收据不符");
    const saved = await context.store.exceptions.version("delivery", delivery.id, check.deliveryRevision);
    if (!saved?.customerPickup || saved.state !== "offered" || saved.tenantId !== order.tenantId || saved.orderId !== order.id
      || saved.enterpriseId !== order.enterpriseId || saved.operatorEnterpriseId !== delivery.operatorEnterpriseId || saved.waybillId !== delivery.waybillId
      || saved.release?.operationId !== release.operationId || saved.updatedBy !== check.checkedBy || saved.updatedAt !== check.checkedAt
      || JSON.stringify(saved.pickupCheck) !== JSON.stringify(check)) return planConflict("现场人车核验缺少准确不可变批次修订");
    return check;
  }
  async requireDeliveryPickupIn(context: ExceptionsContext, order: Order, delivery: Delivery, signedAt: string) {
    if (!delivery.customerPickup && !delivery.pickupCheck && !this.customerPickupNode(order)) return;
    const check = await this.assertPickupCheckIn(context, order, delivery);
    if (Date.parse(signedAt) < Date.parse(check.checkedAt)) planConflict("实际自提签收不得早于现场人车核验");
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
  async doorDeliveryIssueIn(context: ExceptionsContext, order: Order, endpoint: TransportReference | null, projectEnd?: TransportReference) {
    if (order.acceptedQuote?.terms.deliveryMethod !== "door_delivery") return;
    if (!endpoint) return "实际到达缺少原合同送达节点";
    return doorDeliveryEndpointIssue(order, endpoint, await context.store.transportResources.version(endpoint), projectEnd);
  }
  async finalWaybill(context: ExceptionsContext, id: string) {
    const scope = await this.waybill(context, id), { order, waybill, segment } = scope;
    const route = arrivalRoute(scope, waybill);
    if (route === "reverse") planConflict("逆向运单须沿原退回处置核收，不能再次提出正向最终交付");
    if (route === "transfer") planConflict("本批仍有后续运输段，请先办理中转交接");
    if (route !== "destination") planConflict("请核对实际到达、原计划批次及合同最终交付节点");
    const issue = await this.doorDeliveryIssueIn(context, order, segment.to, scope.project?.project.segments.at(-1)?.to);
    if (issue) planConflict(issue);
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
  async assertReceipt(context: ExceptionsContext, receipt: StoredExceptionsReceipt) {
    await this.assertReceiptFactsIn(context, receipt);
    if (receipt.action === "respond_reverse_custody") {
      if (!receipt.actorEnterpriseId || context.access.supervisionRead) exceptionDenied("原保管答复只供当前获权办理企业核对");
      await this.enterprise(context, receipt.actorEnterpriseId, "exceptions:read"); return;
    }
    if (receipt.action === "execute_uncollected_unload") {
      if (!receipt.actorEnterpriseId || context.access.supervisionRead) return exceptionDenied("仅实际受托保管方可读本次卸货收据");
      await this.enterprise(context, receipt.actorEnterpriseId, "exceptions:read");
      return;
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
  async assertReceiptFactsIn(context: ExceptionsContext, receipt: StoredExceptionsReceipt) {
    this.context(context.principal, context);
    if (receipt.tenantId !== context.access.tenantId) exceptionDenied("原操作收据不属于本租户");
    const order = await this.order(context, receipt.orderId);
    if (order.enterpriseId !== receipt.enterpriseId || order.customerUserId !== receipt.requesterUserId) exceptionDenied("原收据与合同主体不符");
    await assertDispositionDecisionReceiptIn(context, receipt);
    await assertOriginReturnReceiptIn(context, receipt);
    await assertReverseReturnReceiptIn(context, receipt);
    await assertReverseCustodyReceiptIn(context, receipt);
    await assertNonCollectionSupervisionReceiptIn(context, receipt);
    if (receipt.action === "report_incident" && receipt.records.length > 1) {
      const [report, close] = receipt.records, repo = context.store.exceptions;
      if (receipt.records.length !== 2 || report.kind !== "incident" || report.revision !== 1 || close.kind !== "delivery")
        exceptionDenied("原未提货收据须同时关联首次报告与结束的待签批次");
      const incident = await repo.version("incident", report.id, report.revision), delivery = await repo.version("delivery", close.id, close.revision);
      if (!incident?.nonCollection || incident.state !== "open" || incident.deliveryId !== close.id || !delivery || delivery.state !== "cancelled"
        || delivery.nonCollectionIncidentId !== report.id || delivery.revision !== incident.nonCollection.offerRevision + 1
        || (incident.nonCollection.reportOperationId && incident.nonCollection.reportOperationId !== receipt.operationId)
        || delivery.waybillId !== incident.waybillId || delivery.operatorEnterpriseId !== incident.operatorEnterpriseId
        || ![order.enterpriseId, delivery.operatorEnterpriseId].some(id => id === receipt.actorEnterpriseId))
        exceptionDenied("原未提货报告与准确结束批次的历史不符");
    }
    if (receipt.action === "issue_delivery_release") {
      const reference = receipt.records[0];
      if (receipt.records.length !== 1 || reference.kind !== "delivery") return planConflict("原放货指令须只关联本次签发批次");
      const delivery = await context.store.exceptions.version("delivery", reference.id, reference.revision);
      if (!delivery || delivery.release?.operationId !== receipt.operationId || delivery.release.deliveryRevision !== reference.revision)
        return planConflict("原放货指令缺少同号批次修订");
      await this.assertIssuedReleaseIn(context, order, delivery);
    }
    if (receipt.action === "verify_delivery_pickup") {
      const reference = receipt.records[0];
      if (receipt.records.length !== 1 || reference.kind !== "delivery") return planConflict("现场人车收据须只关联本次原批次");
      const delivery = await context.store.exceptions.version("delivery", reference.id, reference.revision);
      if (!delivery || delivery.pickupCheck?.operationId !== receipt.operationId || delivery.pickupCheck.deliveryRevision !== reference.revision)
        return planConflict("现场人车收据缺少同号批次修订");
      await this.assertIssuedReleaseIn(context, order, delivery);
      await this.assertPickupCheckIn(context, order, delivery);
    }
    if (receipt.action === "apply_change_contract") {
      const result = receipt.contractAdjustment;
      if (!result || result.orderId !== order.id || receipt.records.length !== 1 || receipt.records[0].kind !== "change_request"
        || receipt.records[0].id !== result.requestId || receipt.records[0].revision !== result.requestRevision + 1)
        exceptionDenied("原合同调整收据缺少准确申请与结果回链");
      await assertContractAdjustmentResultIn(context, result!, receipt.operationId);
      await assertReturnedDeliveryTerminationReceiptIn(context, receipt);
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
      if (receipt.action === "execute_uncollected_unload") {
        if (receipt.records.length !== 1 || reference.kind !== "disposition" || !("reverseArrangement" in saved)
          || saved.kind !== "reverse_uncollected" || saved.state !== "executed" || !saved.movementId)
          return exceptionDenied("原受托卸货收据须关联本次已执行的唯一处置版本");
        const origin = uncollectedCustodian(saved), report = await uncollectedReportIn(context, this, order, saved.incidentId);
        if (!origin || receipt.actorEnterpriseId === order.enterpriseId || receipt.actorEnterpriseId !== origin.custodianEnterpriseId
          || report.custodianEnterpriseId !== origin.custodianEnterpriseId || report.waybill.id !== origin.waybillId)
          return exceptionDenied("原受托卸货不属于该企业实际保管范围");
      }
      if ("uncollectedForwardWaybill" in saved && saved.uncollectedForwardWaybill) {
        const ref = saved.uncollectedForwardWaybill, origin = saved.reverseArrangement?.source.lines[0]?.uncollectedOrigin;
        if (reference.kind !== "disposition" || !["execute_disposition", "execute_uncollected_unload"].includes(receipt.action)
          || receipt.actorEnterpriseId !== (origin?.custodianEnterpriseId ?? order.enterpriseId) || saved.kind !== "reverse_uncollected" || saved.state !== "executed" || !origin || ref.id !== origin.waybillId || ref.revision <= origin.waybillRevision)
          exceptionDenied("原到站卸完运单不属于本次实际退运卸货");
        const bill = await context.store.waybills.version("waybill", ref.id, ref.revision),
          before = await context.store.waybills.version("waybill", ref.id, ref.revision - 1);
        if (!bill || !before || bill.reverseExecution || before.reverseExecution || bill.state !== "completed" || before.state !== "arrived"
          || bill.orderId !== order.id || before.orderId !== order.id || bill.operatorEnterpriseId !== receipt.actorEnterpriseId
          || bill.arrivedAt !== origin!.arrivedAt || before.arrivedAt !== bill.arrivedAt || bill.updatedBy !== saved.updatedBy || bill.updatedAt !== saved.updatedAt)
          exceptionDenied("原退运卸货收据缺少同次正向运单的准确结束历史");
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
      fingerprint: this.fingerprint(context.principal, actorEnterpriseId, permission, action, target, input) });
    // 实退只终止交付义务。普通减量须在本次收据可回查后核原成交优惠，原号重放已在上方返回。
    if (receipt.action === "apply_change_contract" && !receipt.contractAdjustment?.returnedDelivery) {
      const result = receipt.contractAdjustment;
      if (!result) return planConflict("原合同调整收据缺少实施结果");
      const order = await context.store.orders.version("order", result.orderId, result.orderRevision);
      if (!order) return planConflict("无法核对减量后的原合同权益");
      if (order.benefitReservation) {
        if (!this.dependencies.reductionBenefits) return planConflict("原成交优惠返还尚未接通，无法实施合同减量");
        await this.dependencies.reductionBenefits.afterReceiptIn(context, receipt);
      }
    }
    return receipt;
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

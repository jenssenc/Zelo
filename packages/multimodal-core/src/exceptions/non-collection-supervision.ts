/** 原未提货异常的企业内部转办；只记录待办和办理人，不改保管、冻结或客户决定。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { IncidentSchema, NonCollectionSupervisionPreparation, RequestNonCollectionSupervision, TakeNonCollectionSupervision,
  type Disposition, type ExceptionPermission, type ExceptionsReceipt, type Incident } from "./contracts";
import { exceptionDenied, type ExceptionsWorkflow } from "./context";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ExceptionsContext } from "./ports";

export class NonCollectionSupervision {
  constructor(readonly workflow: ExceptionsWorkflow, readonly cargo: ExceptionCargoTransactions) {}

  private async sourceIn(context: ExceptionsContext, enterpriseId: string, id: string, permission: ExceptionPermission, write = false) {
    const incident = await this.workflow.get(context, "incident", id), order = await this.workflow.order(context, incident.orderId);
    const enterprise = await this.workflow.enterprise(context, enterpriseId, permission, write);
    if (enterprise.id !== order.enterpriseId || context.access.supervisionRead)
      return exceptionDenied("该待办仅由原合同责任企业的获权人员办理");
    const source = incident.nonCollection;
    if (!source || !incident.deliveryId || incident.state !== "open") return planConflict("须为尚未办结的原未提货异常");
    const delivery = await this.workflow.get(context, "delivery", incident.deliveryId);
    if (delivery.state !== "cancelled" || delivery.nonCollectionIncidentId !== incident.id || delivery.revision !== source.offerRevision + 1
      || delivery.orderId !== order.id || delivery.enterpriseId !== enterpriseId || delivery.operatorEnterpriseId !== incident.operatorEnterpriseId
      || delivery.waybillId !== incident.waybillId || delivery.projectId !== incident.projectId)
      return planConflict("原未提货批次与本异常的保管来源不符");
    const facts = await this.cargo.facts(context, order);
    const holds = facts.holds.filter(hold => hold.state === "frozen" && hold.sourceId === incident.id);
    for (const hold of holds) {
      const line = incident.affected.find(item => item.holdId === hold.id), position = facts.positions.find(item => item.id === hold.positionId);
      if (!line || !position || line.positionId !== position.id || line.lineId !== position.lineId || line.unit !== position.unit
        || hold.lineId !== line.lineId || hold.unit !== line.unit || compare(decimal(line.quantity), decimal(hold.quantity)) !== 0
        || !this.cargo.belongs(order, position) || position.location.kind !== "waybill" || position.location.phase !== "arrived"
        || position.location.waybillId !== delivery.waybillId || ("projectId" in position && (position.custodianEnterpriseId !== incident.operatorEnterpriseId
          || !("projectId" in hold) || hold.responsibleEnterpriseId !== position.custodianEnterpriseId)))
        return planConflict("本异常的实际保管或冻结已变化，请先核对原货物位置");
    }
    return { incident, order, enterprise, holds };
  }

  private async pendingIn(context: ExceptionsContext, incident: Incident, order: Order, holdIds: Set<string>) {
    const candidates = (await context.store.exceptions.records(order.id, "disposition")).filter(row =>
      row.tenantId === order.tenantId && row.orderId === order.id && row.enterpriseId === order.enterpriseId
      && row.incidentId === incident.id && incident.resolutionIds.includes(row.id));
    const accepted = new Set(candidates.filter(row => row.state === "accepted").flatMap(row => row.lines.map(line => line.holdId)));
    return candidates.filter(row => row.state === "proposed" && !row.customerDecision && row.lines.length > 0
      && row.lines.every(line => line.holdId && holdIds.has(line.holdId) && !accepted.has(line.holdId)));
  }

  preparation(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), { incident, order, enterprise, holds } =
        await this.sourceIn(context, enterpriseId, id, "exceptions:read");
      const member = (await store.members(enterpriseId)).find(row => row.active && row.userId === access.userId);
      const active = ["active", "suspended"].includes(enterprise.state) && holds.length > 0;
      const pending = !incident.supervision && holds.length ? await this.pendingIn(context, incident, order, new Set(holds.map(hold => hold.id))) : [];
      return NonCollectionSupervisionPreparation.parse({ incidentId: incident.id, incidentRevision: incident.revision, enterpriseId,
        canRequest: active && pending.length > 0 && !!member && ["administrator", "business", "dispatch", "operations"].includes(member.role)
          && access.exceptionPermissions.includes("exceptions:manage"),
        canTakeOver: active && !!incident.supervision && member?.role === "administrator" && access.exceptionPermissions.includes("exceptions:confirm"),
        proposals: pending.map(({ id, revision, kind, createdAt }) => ({ id, revision, kind, createdAt })) });
    });
  }

  request(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RequestNonCollectionSupervision.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:manage", "request_non_collection_supervision", id, command, async context => {
      const { incident, order, holds } = await this.sourceIn(context, enterpriseId, id, "exceptions:manage", true);
      expectPlanRevision(incident, command.expectedRevision);
      if (incident.supervision) return planConflict("本异常已有原主管待办，请由获权主管继续跟进");
      const pending = await this.pendingIn(context, incident, order, new Set(holds.map(hold => hold.id)));
      const proposal = pending.find(row => row.id === command.proposalId);
      if (!proposal || proposal.revision !== command.expectedProposalRevision)
        return planConflict("原方案已答复、范围或版本已变化，请核对原处置待办");
      const stamp = this.workflow.stamp(context, order, incident.operatorEnterpriseId, incident);
      const value = IncidentSchema.parse({ ...incident, ...stamp, supervision: { request: { operationId: command.operationId,
        proposalId: proposal.id, proposalRevision: proposal.revision, recordedAt: stamp.updatedAt, userId: context.access.userId,
        nextFollowUpAt: command.nextFollowUpAt, evidence: command.evidence }, handler: null } });
      await context.store.exceptions.save({ kind: "incident", value }, incident.revision);
      return this.workflow.result(context, order, enterpriseId, command.operationId, "request_non_collection_supervision", [{ kind: "incident", value }]);
    });
  }

  takeOver(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = TakeNonCollectionSupervision.parse(input);
    return this.workflow.change(principal, enterpriseId, "exceptions:confirm", "take_non_collection_supervision", id, command, async context => {
      const { incident, order, holds } = await this.sourceIn(context, enterpriseId, id, "exceptions:confirm", true);
      expectPlanRevision(incident, command.expectedRevision);
      if (!(await context.store.members(enterpriseId)).some(row => row.active && row.userId === context.access.userId && row.role === "administrator"))
        return exceptionDenied("仅本合同责任企业当前获权的管理员可接手主管待办");
      if (!incident.supervision || !holds.length) return planConflict("没有仍需持续处置的原主管待办与货物冻结");
      const stamp = this.workflow.stamp(context, order, incident.operatorEnterpriseId, incident);
      const value = IncidentSchema.parse({ ...incident, ...stamp, supervision: { request: incident.supervision.request,
        handler: { operationId: command.operationId, recordedAt: stamp.updatedAt, userId: context.access.userId,
          nextFollowUpAt: command.nextFollowUpAt ?? incident.supervision.handler?.nextFollowUpAt ?? incident.supervision.request.nextFollowUpAt,
          evidence: command.evidence } } });
      await context.store.exceptions.save({ kind: "incident", value }, incident.revision);
      return this.workflow.result(context, order, enterpriseId, command.operationId, "take_non_collection_supervision", [{ kind: "incident", value }]);
    });
  }
}

/** 恢复只查精确历史：后续客户答复及主管变更不能替换原收据。 */
export async function assertNonCollectionSupervisionReceiptIn(context: ExceptionsContext, receipt: ExceptionsReceipt) {
  const request = receipt.action === "request_non_collection_supervision";
  if (!request && receipt.action !== "take_non_collection_supervision") return;
  const [reference] = receipt.records;
  if (receipt.actorEnterpriseId !== receipt.enterpriseId || receipt.records.length !== 1 || reference.kind !== "incident" || reference.state !== "open")
    return exceptionDenied("原主管待办收据只对应本责任企业的一次原异常修订");
  const row = await context.store.exceptions.version("incident", reference.id, reference.revision), supervision = row?.supervision;
  const step = request ? supervision?.request : supervision?.handler;
  if (!row?.nonCollection || !supervision || !step || step.operationId !== receipt.operationId || (request && supervision.handler !== null)
    || row.state !== "open" || row.tenantId !== receipt.tenantId || row.orderId !== receipt.orderId || row.enterpriseId !== receipt.enterpriseId
    || row.updatedAt !== step.recordedAt || row.updatedBy !== step.userId || !row.resolutionIds.includes(supervision.request.proposalId))
    return exceptionDenied("原主管操作与准确历史修订不符");
  const { proposalId, proposalRevision } = supervision.request;
  const proposal: Disposition | undefined = await context.store.exceptions.version("disposition", proposalId, proposalRevision);
  if (!proposal || proposal.state !== "proposed" || proposal.customerDecision || proposal.incidentId !== row.id || proposal.orderId !== row.orderId
    || proposal.tenantId !== row.tenantId || proposal.enterpriseId !== row.enterpriseId)
    return exceptionDenied("原主管待办缺少当时待答复的原方案版本");
}

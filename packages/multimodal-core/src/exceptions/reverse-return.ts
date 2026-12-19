/** 原实际接回到最终退回的普通准备读取；不移动货物、不占批准、不创建另一张处置或操作账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal, exact } from "../billing/decimal";
import { Id } from "../enterprise-contracts";
import { planConflict, positionAvailability, quantity } from "../transport-plans/rules";
import type { ExceptionsWorkflow } from "./context";
import type { ReverseTransportArrangements } from "./reverse-arrangements";
import { isReversePickupKind } from "./contracts";
import { ReverseReturnPreparation, ReverseReturnPreparationQuery, type ReverseReturnWaybill } from "./reverse-return-contracts";

export class ReverseTransportReturns {
  constructor(readonly workflow: ExceptionsWorkflow, readonly arrangements: ReverseTransportArrangements) {}
  preparation(principal: CorePrincipal, enterpriseId: string, pickupId: string, input: unknown) {
    const query = ReverseReturnPreparationQuery.parse(input); Id.parse(pickupId);
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business", write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), pickup = await this.workflow.get(context, "disposition", pickupId),
        order = await this.workflow.order(context, pickup.orderId), incident = await this.workflow.get(context, "incident", pickup.incidentId);
      await this.workflow.owner(context, order, enterpriseId, "exceptions:read");
      await this.workflow.assertReadIn(context, { kind: "disposition", value: pickup }, enterpriseId);
      if (!isReversePickupKind(pickup.kind) || pickup.state !== "executed" || !pickup.reverseArrangement || !pickup.occurredAt
        || !pickup.movementId || incident.state !== "open" || (pickup.kind === "reverse_uncollected" ? !incident.nonCollection : incident.category !== "return")
        || !incident.resolutionIds.includes(pickup.id))
        planConflict("须选择未办结退回异常中已实际完成的原接回，申请和草稿不能准备最终退回");
      const { plan, receiver } = await this.arrangements.returnPlanFactsIn(context, pickup), finalFlows = new Set(plan.flows
        .filter(flow => !plan.flows.some(next => next.sources.some(source => source.flowId === flow.id))).map(flow => flow.id)),
        retainedTerminals = new Set(plan.continuation?.pending.filter(value => value.destination === "original_terminal").map(value => value.waybillId) ?? []),
        candidates = (await store.waybills.waybills({ orderId: order.id })).filter(bill => bill.state === "arrived"
          && bill.reverseExecution?.pickupId === pickup.id && (bill.planId === plan.id && finalFlows.has(bill.flowId) || retainedTerminals.has(bill.id))).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        rows: ReverseReturnWaybill[] = [];
      for (const bill of candidates.slice(query.offset, query.offset + query.limit)) {
        const { scope, facts, related } = await this.arrangements.returnBasisIn(context, pickup.id, bill.id);
        const positions = facts.positions.filter(value => related.has(value.id) && value.location.kind === "waybill"
          && value.location.waybillId === bill.id && value.location.phase === "arrived" && compare(decimal(value.quantity), exact(0n)) > 0);
        if (positions.some(value => !bill.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit)))
          planConflict("原逆向运单实到保管量含其他货物行，须先核完整来源");
        rows.push({ waybillId: bill.id, waybillRevision: bill.revision, number: bill.number, arrivedAt: bill.arrivedAt!,
          planId: scope.plan.id, planRevision: scope.plan.revision, planVersion: scope.plan.version, flowId: bill.flowId,
          positions: positions.map(value => ({ id: value.id, revision: value.revision, batchId: value.batchId, lineId: value.lineId,
            title: bill.cargo.find(line => line.lineId === value.lineId && line.unit === value.unit)!.title, unit: value.unit, quantity: value.quantity,
            available: quantity(positionAvailability(value, facts.reservations, facts.holds).free),
            holds: facts.holds.filter(hold => hold.positionId === value.id && hold.state === "frozen" && hold.sourceId === incident.id)
              .map(hold => ({ id: hold.id, quantity: hold.quantity })) })) });
      }
      return ReverseReturnPreparation.parse({ enterpriseId, orderId: order.id, orderNumber: order.internalNumber, pickupId: pickup.id,
        pickupRevision: pickup.revision, incidentId: incident.id, incidentRevision: incident.revision, node: receiver.node,
        receiver: { name: receiver.name, authorityEvidence: receiver.authorityEvidence },
        preparedAt: this.workflow.clock().toISOString(), rows, total: candidates.length });
    });
  }
}

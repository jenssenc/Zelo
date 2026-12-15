/** 最终退回由实际保管企业交出、原货主在线实收后结转；复用原异常、货物、运单和唯一收据同Native。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal, exact } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { WaybillSchema } from "../waybills/contracts";
import { DispositionSchema, ExceptionsReceiptLookup, type Disposition } from "./contracts";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionsContext } from "./ports";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ReverseTransportArrangements } from "./reverse-arrangements";
import { ConfirmReverseReturn, RecordReverseReturnHandover, ReverseReturnSending, ReverseReturnSendingQuery, ReverseReturnSendingRecord, ReverseReturnCustomerPreparation } from "./reverse-return-contracts";
import { assertReverseReturnDecisionIn, assertReverseReturnHandoverIn } from "./reverse-return-receipts";

export class ReverseReturnExecution {
  constructor(readonly workflow: ExceptionsWorkflow, readonly cargo: ExceptionCargoTransactions, readonly arrangements: ReverseTransportArrangements) {}
  private async acceptedIn(context: ExceptionsContext, value: Disposition) {
    const order = await this.workflow.order(context, value.orderId), incident = await this.workflow.get(context, "incident", value.incidentId);
    if (value.kind !== "confirmed_return" || value.state !== "accepted" || value.customerDecision?.decision !== "accept"
      || value.tenantId !== order.tenantId || value.enterpriseId !== order.enterpriseId || value.customerUserId !== order.customerUserId
      || value.projectId !== order.projectScope?.projectId || !value.reversePickupDispositionId || !value.reverseWaybillId
      || value.reverseReturnConfirmation || value.movementId || value.occurredAt || value.targetPositionIds.length
      || incident.orderId !== order.id || incident.state !== "open" || !incident.resolutionIds.includes(value.id))
      return planConflict("须沿未办结异常及原货主已接受、尚未实际退回的准确方案");
    await assertReverseReturnDecisionIn(context, value);
    const basis = await this.arrangements.assertReturnProposalFactsIn(context, value);
    if (basis.pickup.kind === "reverse_uncollected" ? !incident.nonCollection : incident.category !== "return")
      return planConflict("最终退回须与原未提货卸货或已交付退回异常类型一致");
    return { ...basis, incident };
  }
  private async preparationIn(context: ExceptionsContext, id: string) {
    const value = await this.workflow.get(context, "disposition", id), basis = await this.acceptedIn(context, value);
    if (value.reverseReturnHandover) await assertReverseReturnHandoverIn(context, value);
    return { basis, row: ReverseReturnSendingRecord.parse({ id: value.id, revision: value.revision, waybillId: basis.scope.waybill.id, node: basis.receiver.node,
      receiver: basis.receiver.name, authorityEvidence: basis.receiver.authorityEvidence,
      ...(value.reverseReturnHandover ? { handover: value.reverseReturnHandover } : {}), lines: value.lines.map(line => {
        const position = basis.facts.positions.find(position => position.id === line.positionId)!;
        return { positionId: line.positionId, lineId: position.lineId, title: basis.scope.waybill.cargo.find(cargo => cargo.lineId === position.lineId)!.title, unit: position.unit, quantity: line.quantity };
      }) }) };
  }
  sendingRecord(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business", startsNewBusiness: false, write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "exceptions:read");
      const value = await this.workflow.get(context, "disposition", id), scope = value.reverseWaybillId ? await this.workflow.waybill(context, value.reverseWaybillId) : null;
      if (!scope?.reverse || scope.waybill.operatorEnterpriseId !== enterpriseId) return planConflict("仅可读取本企业逆向运单的交出材料");
      return (await this.preparationIn(context, id)).row;
    });
  }
  customerPreparation(principal: CorePrincipal, id: string) {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business", startsNewBusiness: false, write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), value = await this.workflow.get(context, "disposition", id), order = await this.workflow.order(context, value.orderId);
      await this.workflow.customer(context, order);
      const { basis, row } = await this.preparationIn(context, id);
      return ReverseReturnCustomerPreparation.parse({ ...row, orderId: order.id, waybillId: basis.scope.waybill.id });
    });
  }
  async sending(principal: CorePrincipal, enterpriseId: string, waybillId: string, input: unknown) {
    const query = ReverseReturnSendingQuery.parse(input);
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business", startsNewBusiness: false, write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "exceptions:read");
      const scope = await this.workflow.waybill(context, waybillId);
      if (!scope.reverse || scope.waybill.operatorEnterpriseId !== enterpriseId) return planConflict("仅可读取本企业原逆向运单的交出材料");
      const candidates = (await store.exceptions.records(scope.order.id, "disposition")).filter(value => value.kind === "confirmed_return"
        && value.state === "accepted" && value.reverseWaybillId === waybillId).sort((a,b) => a.id.localeCompare(b.id, "en")), rows = [];
      for (const value of candidates.slice(query.offset, query.offset + query.limit)) {
        rows.push((await this.preparationIn(context, value.id)).row);
      }
      return ReverseReturnSending.parse({ enterpriseId, waybillId, number: scope.waybill.number, rows, total: candidates.length });
    });
  }
  handover(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RecordReverseReturnHandover.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, "exceptions:confirm", "handover_reverse_return", id, command, async context => {
      const observed = await workflow.get(context, "disposition", id), order = await workflow.order(context, observed.orderId);
      if (order.projectScope) await context.store.orders.lockProject(order.projectScope.projectId);
      const previous = await workflow.get(context, "disposition", id); expectPlanRevision(previous, command.expectedRevision);
      const basis = await this.acceptedIn(context, previous);
      if (basis.scope.waybill.operatorEnterpriseId !== enterpriseId || previous.reverseReturnHandover || context.access.userId === order.customerUserId
        || Date.parse(command.occurredAt) < Date.parse(basis.scope.waybill.arrivedAt!) || Date.parse(command.occurredAt) < Date.parse(previous.customerDecision!.decidedAt)
        || Date.parse(command.occurredAt) > workflow.clock().getTime()) return planConflict("须由实际保管企业独立登记本批到达和客户接受后的真实交出");
      const stamp = workflow.stamp(context, order, previous.operatorEnterpriseId, previous), value = DispositionSchema.parse({ ...previous, ...stamp,
        reverseReturnHandover: { operationId: command.operationId, enterpriseId, userId: context.access.userId, waybill: { id: basis.scope.waybill.id, revision: basis.scope.waybill.revision }, recordedAt: stamp.updatedAt, actual: command } });
      await context.store.exceptions.save({ kind: "disposition", value }, previous.revision);
      const receipt = workflow.result(context, order, enterpriseId, command.operationId, "handover_reverse_return", [{ kind: "disposition", value }]);
      await workflow.event(context, receipt, "reverse_return_handed_over", command.evidence); return receipt;
    });
  }
  observeHandover(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RecordReverseReturnHandover.parse(input);
    return this.workflow.execution.run({ principal, permission: "exceptions:read", purpose: "original_receipt", startsNewBusiness: false, write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "exceptions:read");
      const result = await this.workflow.observeIn(context, enterpriseId, "exceptions:confirm", "handover_reverse_return", id, command);
      return ExceptionsReceiptLookup.parse(result.status === "recorded" ? result : { status: "unavailable" });
    });
  }
  confirm(principal: CorePrincipal, id: string, input: unknown) {
    const command = ConfirmReverseReturn.parse(input), workflow = this.workflow;
    return workflow.change(principal, null, "orders:self", "confirm_reverse_return", id, command, async context => {
      const observed = await workflow.get(context, "disposition", id), order = await workflow.order(context, observed.orderId);
      await workflow.customer(context, order, true);
      if (order.projectScope) await context.store.orders.lockProject(order.projectScope.projectId);
      const previous = await workflow.get(context, "disposition", id); expectPlanRevision(previous, command.expectedRevision);
      const basis = await this.acceptedIn(context, previous), handover = previous.reverseReturnHandover;
      await assertReverseReturnHandoverIn(context, previous);
      if (!handover || handover.enterpriseId !== basis.scope.waybill.operatorEnterpriseId || handover.userId === context.access.userId
        || previous.createdBy === context.access.userId || previous.customerDecision!.userId !== context.access.userId
        || command.receivedBy !== basis.receiver.name || Date.parse(command.occurredAt) < Date.parse(handover.actual.occurredAt)
        || Date.parse(command.occurredAt) > workflow.clock().getTime()) return planConflict("须由原货主核对实际交出后，确认指定接收人真实收回本批货物");
      for (const enterpriseId of new Set([order.enterpriseId, handover.enterpriseId]))
        if ((await context.store.members(enterpriseId)).some(member => member.active && member.userId === context.access.userId))
          return planConflict("承运企业不得通过货主入口自行核验本次交出");
      const result = await this.cargo.confirmMeasuredReturnIn(context, order, basis.incident, previous, command), facts = await this.cargo.facts(context, order),
        remaining = facts.positions.some(position => position.location.kind === "waybill" && position.location.waybillId === basis.scope.waybill.id && compare(decimal(position.quantity), exact(0n)) > 0),
        stamp = workflow.stamp(context, order, previous.operatorEnterpriseId, previous), bill = WaybillSchema.parse({ ...basis.scope.waybill,
          revision: basis.scope.waybill.revision + 1, state: remaining ? "arrived" : "completed", updatedBy: context.access.userId, updatedAt: stamp.updatedAt });
      await context.store.waybills.save({ kind: "waybill", value: bill }, basis.scope.waybill.revision);
      const value = DispositionSchema.parse({ ...previous, ...stamp, ...result, state: "executed", occurredAt: command.occurredAt,
        executionEvidence: command.evidence, counterpartyReceipt: { signedBy: command.receivedBy, signedAt: command.occurredAt, identityEvidence: command.identityEvidence, evidence: command.evidence },
        reverseReturnConfirmation: { operationId: command.operationId, userId: context.access.userId, method: "customer_platform", confirmedAt: stamp.updatedAt, actual: command },
        resultWaybill: { id: bill.id, revision: bill.revision, state: bill.state } });
      await context.store.exceptions.save({ kind: "disposition", value }, previous.revision);
      const receipt = workflow.result(context, order, null, command.operationId, "confirm_reverse_return", [{ kind: "disposition", value }]);
      await workflow.event(context, receipt, "disposition_executed", command.evidence); return receipt;
    });
  }
}

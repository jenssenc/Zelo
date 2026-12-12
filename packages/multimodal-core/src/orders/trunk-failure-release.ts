/** 消费原成团失败条款及真实运输释放；同Native写原订单、唯一重订份额和退款待核义务，不冒充资金执行。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { BenefitReturnSchema } from "../benefits/contracts";
import { DemandSchema, DemandShareSchema, OrderSchema } from "./contracts";
import { expectedOrderRevision, orderConflict, type OrdersWorkflow } from "./context";
import { OrdersProjects } from "./projects";
import { effectiveOrderAllocations } from "./contract-obligations";
import { validateProjectShareTree } from "./project-rules";
import { TransportProjectSchema } from "./project-contracts";
import { assertTrunkFormationTermsIn } from "./trunk-formation";
import { ReleaseTrunkFailure, ReleasedTrunkConditionReference, TrunkFailureBasis, TrunkFailureChoices, TrunkFailureRelease, TrunkTransportRelease } from "./trunk-failure-contracts";

export class OrdersTrunkFailureRelease {
  constructor(readonly workflow: OrdersWorkflow) {}
  choices(principal: CorePrincipal, enterpriseId: string, id: string) {
    const workflow = this.workflow;
    return workflow.execution.run({ principal, permission: "orders:read", purpose: "business" }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, enterpriseId, "orders:read");
      const order = await workflow.get(context, "order", id), participant = workflow.dependencies.trunkFailures;
      if (order.enterpriseId !== enterpriseId) return orderConflict("只能读取本企业原合同的成团失败依据");
      if (!participant?.choicesIn) return orderConflict("原失败依据选择尚未接通，请保留原办理结果");
      const result = TrunkFailureChoices.parse(await participant.choicesIn(context, order));
      if (result.orderId !== id || result.orderRevision !== order.revision) return orderConflict("失败依据选择与原合同版本不符");
      return result;
    });
  }
  release(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ReleaseTrunkFailure.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:manage", "release_trunk_failure", `${enterpriseId}:${id}`, command, false, async context => {
      await workflow.enterprise(context, enterpriseId, "orders:manage", true);
      const observed = await workflow.get(context, "order", id), participant = workflow.dependencies.trunkFailures;
      if (!participant) return orderConflict("原成团失败及运输释放参加者尚未接入，不能解除或重开份额");
      if (observed.enterpriseId !== enterpriseId || !observed.projectScope) return orderConflict("须沿本企业原关联成团合同办理");
      await context.store.orders.lockProject(observed.projectScope.projectId); await context.store.orders.lockShare(observed.shareId);
      const order = await workflow.get(context, "order", id); expectedOrderRevision(order, command.expectedRevision);
      if (order.state !== "customer_confirmed" || order.trunkFailureRelease || order.contractAdjustments?.length || !order.acceptedQuote?.terms.trunkFormation)
        return orderConflict("须沿未被其他调整处置的原成团条件；独立合同及已解除合同不能再次办理");
      const terms = await assertTrunkFormationTermsIn(context, order.projectScope, order.acceptedQuote.terms.trunkFormation);
      if (!terms) return orderConflict("原合同缺少货主已接受的干线成团条款");
      const original = await new OrdersProjects(workflow).contractScopeIn(context, order), project = terms.project,
        parent = await workflow.get(context, "share", order.shareId), cargo = effectiveOrderAllocations(order);
      if (original.source !== "customer_confirmed" || project.requesterUserId !== order.customerUserId || parent.state !== "accepted"
        || parent.orderId !== order.id || parent.acceptedQuoteId !== order.quoteId || !parent.projectScope
        || JSON.stringify(parent.allocations) !== JSON.stringify(cargo)) return orderConflict("原成交份额、货主及完整未履行范围不符");
      const source = TrunkFailureBasis.parse(await participant.readIn(context, order, command.failure)), now = workflow.clock().toISOString();
      if (source.tenantId !== order.tenantId || source.enterpriseId !== enterpriseId || source.orderId !== id || source.orderRevision !== order.revision
        || source.projectId !== project.id || source.projectRevision !== project.revision || JSON.stringify(source.condition) !== JSON.stringify(terms.condition)
        || JSON.stringify(source.cargo) !== JSON.stringify(cargo) || JSON.stringify(source.failure) !== JSON.stringify(command.failure)
        || Date.parse(source.occurredAt) < Date.parse(order.acceptedAt!) || Date.parse(source.occurredAt) > Date.parse(now)
        || Date.parse(source.occurredAt) > Date.parse(terms.condition.deadline)) return orderConflict("原明确失败不在本合同条件、截止及准确货物范围内");
      const shares = await context.store.orders.projectShares(project.id);
      if (shares.some(value => value.parentShareId === parent.id)) return orderConflict("原成交份额已有后继，不能重复解除");
      const transport = TrunkTransportRelease.parse(await participant.releaseIn(context, order, command.operationId, command.evidence)),
        stamp = workflow.stamp(context, order), releasedShare = ReleasedTrunkConditionReference.parse({ operationId: command.operationId,
          orderId: id, orderRevision: stamp.revision, projectId: project.id, projectRevision: project.revision + 1, shareId: randomUUID(), shareRevision: 1 }),
        release = TrunkFailureRelease.parse({ operationId: command.operationId, orderId: id, previousOrderRevision: order.revision, resultOrderRevision: stamp.revision,
          source, transport, sourceShareId: parent.id, sourceShareRevision: parent.revision, releasedShare, appliedAt: stamp.updatedAt, appliedBy: context.access.userId,
          evidence: command.evidence, liability: "without_liability_under_original_condition",
          refundObligation: { status: "pending_original_payment_reconciliation", method: "original_payment", amount: null, currency: "CNY" } }),
        value = OrderSchema.parse({ ...order, ...stamp, state: "cancelled", gateProjection: null, trunkFailureRelease: release }),
        child = DemandShareSchema.parse({ ...workflow.stamp(context), id: releasedShare.shareId, createdAt: stamp.updatedAt, updatedAt: stamp.updatedAt,
          demandId: order.demandId, parentShareId: parent.id, projectScope: parent.projectScope, allocations: parent.allocations, state: "open", acceptedQuoteId: null,
          orderId: null, confirmedBy: context.access.userId, confirmationEvidence: command.evidence, releasedTrunkCondition: releasedShare }),
        nextProject = TransportProjectSchema.parse({ ...project, ...workflow.stamp(context, project), state: "partially_contracted", evidence: command.evidence });
      effectiveOrderAllocations(value);
      const orders = await context.store.orders.projectOrders(project.id);
      validateProjectShareTree(nextProject, [...shares, child], orders.map(current => current.id === id ? value : current));
      const demand = await workflow.get(context, "demand", order.demandId);
      if (demand.requesterUserId !== order.customerUserId || demand.id !== project.demandId || demand.state === "withdrawn") return orderConflict("原项目货源关系已变化");
      await context.store.orders.save({ kind: "order", value }, order.revision);
      await context.store.orders.save({ kind: "share", value: child }, 0);
      await context.store.orders.saveProject(nextProject, project.revision);
      await context.store.orders.save({ kind: "demand", value: DemandSchema.parse({ ...demand, ...workflow.stamp(context, demand), state: "partially_accepted" }) }, demand.revision);
      return workflow.result(context, command.operationId, "release_trunk_failure", enterpriseId, order.customerUserId,
        [{ kind: "order", value }, { kind: "share", value: child }], [{ id: project.id, revision: nextProject.revision }]);
    }, async (context, receipt) => {
      const reference = receipt.records.find(value => value.kind === "order"),
        order = reference ? await context.store.orders.version("order", reference.id, reference.revision) : undefined;
      if (!order?.trunkFailureRelease || receipt.operationId !== command.operationId || order.id !== id)
        return orderConflict("原解除保存后缺少准确合同结果，不能提交部分处置");
      const reservation = order.benefitReservation;
      if (!reservation) return;
      if (reservation.state !== "consumed" || reservation.orderId !== id || reservation.enterpriseId !== enterpriseId
        || reservation.tenantId !== context.access.tenantId || reservation.customerId !== order.customerId)
        return orderConflict("原合同权益不是本次准确成交核销，须先核原来源");
      if (order.trunkFailureRelease.transport.physicalDisposition !== "unstarted_no_custody")
        return orderConflict("已实收退回的权益取消来源尚未接通，不能冒用完全未履行来源解除");
      const benefits = workflow.dependencies.benefits;
      if (!benefits.returnForCancellation) return orderConflict("原成交权益返还参加者未接，不能只解除合同而遗留权益");
      const returned = BenefitReturnSchema.parse(await benefits.returnForCancellation(context.store, context.access, enterpriseId, reservation.id, command.operationId));
      if (returned.tenantId !== order.tenantId || returned.enterpriseId !== enterpriseId || returned.reservationId !== reservation.id
        || returned.orderId !== id || returned.sourceId !== command.operationId)
        return orderConflict("原权益返还结果未回链同一解除、合同和成交占用");
    });
  }
}

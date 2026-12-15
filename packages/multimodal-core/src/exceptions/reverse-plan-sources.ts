/** 逆向计划的只读原来源：客户决定、实际接回、原移动和历史位置须相互回链；不建库存、计划或操作收据。 */
import { createHash } from "node:crypto";
import { compare, decimal } from "../billing/decimal";
import { ReversePlanAvailabilitySchema, ReversePlanSourceSchema, ReverseTransportPlanSchema, type ReversePlanSource, type ReverseTransportPlan } from "../transport-plans/contracts";
import type { ApprovedReversePlanChangeSource, PlansContext, PlansDependencies } from "../transport-plans/ports";
import { planConflict, positionAvailability, quantity } from "../transport-plans/rules";
import { DeliverySchema, DispositionSchema, ExecuteDisposition, isReversePickupKind } from "./contracts";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ExceptionsContext } from "./ports";
import type { ReverseTransportArrangements } from "./reverse-arrangements";
import { reversePositionCustody } from "../transport-plans/contract-reverse-custody";
import { ReversePlanContinuation } from "../transport-plans/reverse-continuation-contracts";
import type { TransportChangeRequests } from "./changes";
import { confirmedTransportChangeBasisIn, confirmedTransportChangeIn } from "./change-confirmation";
import { TransportChangeAgreementSchema, TransportChangeRequestSchema } from "./change-contracts";
import { confirmedReversePlanIn } from "../transport-plans/reverse-plan-basis";
import { sameUncollectedReport, uncollectedCustodian, uncollectedReportIn } from "./uncollected-reverse-source";

import { reverseCustodyDecisionsIn } from "./reverse-custody-facts";
const custodyReferences = (decisions: Awaited<ReturnType<typeof reverseCustodyDecisionsIn>>) => decisions.filter(value => value.decision === "accept")
  .map(({ enterpriseId, operationId, requestRevision, preparationHash }) => ({ enterpriseId, operationId, requestRevision, preparationHash }));
const Basis = ReversePlanSourceSchema.omit({ sourceHash: true });
const sameNode = (left: { id: string; version: number }, right: { id: string; version: number }) => left.id === right.id && left.version === right.version;
export class ReverseTransportPlanSources {
  constructor(readonly workflow: ExceptionsWorkflow, readonly cargo: ExceptionCargoTransactions, readonly arrangements: ReverseTransportArrangements,
    readonly changes?: TransportChangeRequests) {}
  /** 只消费原双方已确认方案；原未释放占用与异企保管保留在来源中，草稿保存不能把它们清空。 */
  async planChangeIn(context: ExceptionsContext, requestId: string): Promise<ApprovedReversePlanChangeSource> {
    this.workflow.context(context.principal, context);
    if (!this.changes) planConflict("原逆向后继的双方变更确认参加者尚未接通");
    const value = await this.workflow.get(context, "change_request", requestId),
      confirmation = await confirmedTransportChangeIn(this.changes, context, value.enterpriseId, requestId);
    const { request, order, agreement } = confirmation, proposal = request.proposal.reversePlan, accepted = agreement.impact.reversePlan;
    if (!proposal || !accepted || !agreement.customerDecision?.operationId || !["reroute", "rebatch", "delay"].includes(request.proposal.kind))
      planConflict("逆向后继须有原企业与货主已确认的完整新路径及实际剩余量");
    const current = await confirmedTransportChangeBasisIn(this.changes, context, confirmation);
    if (!current.reversePlan || current.reversePlan.basisHash !== accepted.basisHash) planConflict("已确认逆向后继的原数量或父计划已变化");
    const source = await this.factsIn(context, proposal.sourcePlan.pickupId);
    if (source.orderId !== order.id || source.sourceHash !== proposal.sourcePlan.sourceHash) planConflict("已确认后继不是本次原实际接回来源");
    const custody = await reverseCustodyDecisionsIn(context, request), acceptedPositions = new Set(custody.filter(value => value.decision === "accept").flatMap(value => value.positionIds));
    const continuation = ReversePlanContinuation.parse({ requestId: request.id, requestRevision: request.revision,
      agreementHash: agreement.previewHash, offeredOperationId: agreement.offeredOperationId, acceptedOperationId: agreement.customerDecision.operationId,
      sourcePlan: proposal.sourcePlan, sourceBasisHash: accepted.basisHash, roots: proposal.roots, pending: proposal.pending,
      retainedWaybillIds: current.reversePlan.retainedWaybillIds, receiver: proposal.receiver,
      ...(custody.length ? { custodyDecisions: custodyReferences(custody) } : {}) }),
      availability = ReversePlanAvailabilitySchema.parse({ orderRevision: order.revision, projectRevision: current.reversePlan.projectRevision,
        positions: [...current.reversePlan.positions.map(position => ({ positionId: position.id, revision: position.revision, quantity: position.quantity, available: position.available })),
          ...current.reversePlan.pending.map(position => ({ positionId: position.id, revision: position.revision, quantity: position.quantity, available: "0" }))] });
    return { source, availability, continuation, segments: proposal.segments, flows: proposal.flows,
      requiredReleases: current.reversePlan.requiredReleases, requiredCustodyContinuations: current.reversePlan.requiredCustodyContinuations.filter(id => !acceptedPositions.has(id)) };
  }
  /** 草稿确认核当前完整来源；已确认执行只核原双方不可变决定，不把后来领用量当作原确认失效。 */
  async assertContinuationIn(context: ExceptionsContext, input: ReverseTransportPlan): Promise<void> {
    this.workflow.context(context.principal, context);
    const plan = ReverseTransportPlanSchema.parse(input), continuation = plan.continuation;
    if (!continuation || plan.tenantId !== context.access.tenantId || plan.basePlanId !== continuation.sourcePlan.planId
      || plan.source.pickupId !== continuation.sourcePlan.pickupId || plan.source.sourceHash !== continuation.sourcePlan.sourceHash)
      planConflict("原后继缺少准确父计划、接回及双方确认引用");
    const raw = await context.store.exceptions.version("change_request", continuation.requestId, continuation.requestRevision),
      request = raw ? TransportChangeRequestSchema.parse(raw) : null, agreement = request?.agreement, proposal = request?.proposal.reversePlan,
      impact = agreement?.impact.reversePlan, order = await this.workflow.order(context, plan.orderId);
    if (!request || !agreement || !proposal || !impact || request.state !== "agreement_accepted" || request.tenantId !== plan.tenantId
      || request.enterpriseId !== plan.enterpriseId || request.operatorEnterpriseId !== plan.enterpriseId || request.orderId !== plan.orderId
      || request.customerUserId !== order.customerUserId || (request.projectId ?? null) !== plan.source.projectId
      || request.requesterEnterpriseId !== null && request.requesterEnterpriseId !== plan.enterpriseId
      || !["reroute", "rebatch", "delay"].includes(request.proposal.kind) || agreement.customerDecision?.decision !== "accept"
      || agreement.customerDecision.by !== order.customerUserId || agreement.previewHash !== continuation.agreementHash
      || agreement.offeredOperationId !== continuation.offeredOperationId || agreement.customerDecision.operationId !== continuation.acceptedOperationId
      || impact.basisHash !== continuation.sourceBasisHash || JSON.stringify(proposal.sourcePlan) !== JSON.stringify(continuation.sourcePlan)
      || JSON.stringify(proposal.roots) !== JSON.stringify(continuation.roots) || JSON.stringify(proposal.pending) !== JSON.stringify(continuation.pending)
      || JSON.stringify(proposal.receiver) !== JSON.stringify(continuation.receiver) || JSON.stringify(impact.retainedWaybillIds) !== JSON.stringify(continuation.retainedWaybillIds)
      || JSON.stringify(proposal.segments) !== JSON.stringify(plan.segments) || JSON.stringify(proposal.flows) !== JSON.stringify(plan.flows))
      planConflict("后继运输缺少原货主和企业已确认的同一版本、路径及实物分配");
    const custody = await reverseCustodyDecisionsIn(context, request);
    if (JSON.stringify(continuation.custodyDecisions ?? []) !== JSON.stringify(custodyReferences(custody))
      || impact.requiredCustodyContinuations.some(id => !custody.some(value => value.decision === "accept" && value.positionIds.includes(id))))
      planConflict("后继原保管企业尚未逐项明确接受或历史答复不符");
    const acceptedRevision = agreement.sourceRevision + 2, offeredRevision = agreement.sourceRevision + 1,
      accepted = await context.store.exceptions.version("change_request", request.id, acceptedRevision),
      offered = await context.store.exceptions.version("change_request", request.id, offeredRevision),
      terms = TransportChangeAgreementSchema.omit({ customerDecision: true, executionStatus: true, contractExecution: true, commissionExecutions: true }).strip();
    if (!accepted || !offered || acceptedRevision > request.revision || accepted.state !== "agreement_accepted" || offered.state !== "agreement_offered"
      || accepted.updatedBy !== order.customerUserId || offered.updatedBy !== agreement.offeredBy
      || accepted.tenantId !== plan.tenantId || offered.tenantId !== plan.tenantId || accepted.enterpriseId !== plan.enterpriseId || offered.enterpriseId !== plan.enterpriseId
      || accepted.orderId !== plan.orderId || offered.orderId !== plan.orderId || JSON.stringify(accepted.proposal) !== JSON.stringify(request.proposal)
      || JSON.stringify(offered.proposal) !== JSON.stringify(request.proposal) || JSON.stringify(accepted.agreement?.customerDecision) !== JSON.stringify(agreement.customerDecision)
      || JSON.stringify(terms.parse(accepted.agreement)) !== JSON.stringify(terms.parse(agreement))
      || JSON.stringify(terms.parse(offered.agreement)) !== JSON.stringify(terms.parse(agreement)))
      planConflict("原后继双方决定的不可变版本或确认人不符");
    for (const [operationId, action, actorId, actorEnterpriseId, revision, state] of [
      [continuation.offeredOperationId, "offer_change_agreement", agreement.offeredBy, plan.enterpriseId, offeredRevision, "agreement_offered"],
      [continuation.acceptedOperationId, "decide_change_agreement", order.customerUserId, null, acceptedRevision, "agreement_accepted"]
    ] as const) {
      const original = await context.store.exceptions.operation(operationId);
      if (original.status !== "recorded" || original.receipt.operationId !== operationId || original.receipt.action !== action
        || original.receipt.actorId !== actorId || original.receipt.actorEnterpriseId !== actorEnterpriseId || original.receipt.tenantId !== plan.tenantId
        || original.receipt.enterpriseId !== plan.enterpriseId || original.receipt.orderId !== plan.orderId || original.receipt.requesterUserId !== order.customerUserId
        || original.receipt.records.length !== 1 || original.receipt.records[0].kind !== "change_request" || original.receipt.records[0].id !== request.id
        || original.receipt.records[0].revision !== revision || original.receipt.records[0].state !== state)
        planConflict("原后继双方确认缺少同号唯一结果，不能从文字或当前状态补造");
    }
    const availability = ReversePlanAvailabilitySchema.parse({ orderRevision: impact.orderRevision, projectRevision: impact.projectRevision,
      positions: [...impact.positions.map(position => ({ positionId: position.id, revision: position.revision, quantity: position.quantity, available: position.available })),
        ...impact.pending.map(position => ({ positionId: position.id, revision: position.revision, quantity: position.quantity, available: "0" }))] });
    if (JSON.stringify(availability) !== JSON.stringify(plan.availability) || plan.orderRevision !== availability.orderRevision)
      planConflict("原后继确认的节点、在途及合同修订与已保存计划不符");
    if (plan.state === "draft") {
      const current = await this.planChangeIn(context, request.id), parent = await confirmedReversePlanIn(context, { kind: "reverse", ...continuation.sourcePlan,
        orderId: plan.orderId, projectId: plan.source.projectId, flowId: (await context.store.transportPlans.get("reverse_plan", plan.basePlanId!))?.flows[0]?.id ?? "" }, true);
      if (current.requiredReleases.length || current.requiredCustodyContinuations.length || JSON.stringify(current.source) !== JSON.stringify(plan.source)
        || JSON.stringify(current.continuation) !== JSON.stringify(continuation) || JSON.stringify(current.availability) !== JSON.stringify(plan.availability)
        || parent.plan.version + 1 !== plan.version) planConflict("原占用、异企保管或当前后继来源尚未核定，不能确认新计划");
    }
  }
  async sourceIn(context: ExceptionsContext, pickupId: string): Promise<ReversePlanSource> {
    const pickup = await this.workflow.get(context, "disposition", pickupId), order = await this.workflow.order(context, pickup.orderId);
    if (context.principal.audience === "client") await this.workflow.customer(context, order);
    else await this.workflow.owner(context, order, pickup.enterpriseId, "exceptions:read");
    return this.factsIn(context, pickup.id);
  }
  /** 执行参加者只核已取得的原计划来源，不投影整份异常材料或替换当前调用者。 */
  async assertExecutionSourceIn(context: ExceptionsContext, input: ReversePlanSource): Promise<void> {
    this.workflow.context(context.principal, context);
    const source = ReversePlanSourceSchema.parse(input);
    if (source.tenantId !== context.access.tenantId || JSON.stringify(await this.factsIn(context, source.pickupId)) !== JSON.stringify(source))
      planConflict("原逆向执行来源与实际接回、客户决定或历史分配不符");
  }
  private async factsIn(context: ExceptionsContext, pickupId: string): Promise<ReversePlanSource> {
    const pickup = await this.workflow.get(context, "disposition", pickupId), order = await this.workflow.order(context, pickup.orderId);
    const arrangement = this.arrangements.executionArrangementIn(context, pickup), decision = pickup.customerDecision, uncollected = pickup.kind === "reverse_uncollected";
    const retainedCustodian = uncollected ? uncollectedCustodian(pickup) : null;
    if (uncollected && !retainedCustodian) return planConflict("原卸货来源缺少一致的保管企业及原运单");
    const custodian = retainedCustodian?.custodianEnterpriseId ?? order.enterpriseId, delegated = custodian !== order.enterpriseId;
    const action = delegated ? "execute_uncollected_unload" : "execute_disposition";
    if (!isReversePickupKind(pickup.kind) || pickup.state !== "executed" || !pickup.movementId || !pickup.occurredAt
      || !decision?.operationId || decision.decision !== "accept" || decision.userId !== order.customerUserId
      || !pickup.counterpartyReceipt || pickup.counterpartyReceipt.signedBy !== arrangement.pickupSignerName
      || Date.parse(pickup.counterpartyReceipt.signedAt) !== Date.parse(pickup.occurredAt)
      || Date.parse(decision.decidedAt) > Date.parse(pickup.occurredAt) || Date.parse(pickup.occurredAt) > this.workflow.clock().getTime()
      || !pickup.executionEvidence || pickup.withdrawal || pickup.supersededBy || pickup.targetPositionIds.length !== pickup.lines.length
      || new Set(pickup.targetPositionIds).size !== pickup.targetPositionIds.length)
      planConflict("逆向计划须引用客户已接受且已真实接回的原同批处置，申请不能替代实物来源");
    if (!decision?.operationId || !pickup.movementId || !pickup.occurredAt) throw new Error("原接回来源未收窄");
    const accepted = await context.store.exceptions.version("disposition", pickup.id, pickup.revision - 1), current = await context.store.exceptions.version("disposition", pickup.id, pickup.revision);
    if (!accepted || accepted.state !== "accepted" || accepted.orderId !== order.id || accepted.tenantId !== order.tenantId
      || accepted.enterpriseId !== order.enterpriseId || accepted.projectId !== pickup.projectId || accepted.incidentId !== pickup.incidentId
      || accepted.customerUserId !== order.customerUserId || accepted.movementId || accepted.occurredAt || accepted.targetPositionIds.length
      || JSON.stringify(accepted.lines) !== JSON.stringify(pickup.lines) || JSON.stringify(accepted.reverseArrangement) !== JSON.stringify(pickup.reverseArrangement)
      || JSON.stringify(accepted.customerDecision) !== JSON.stringify(decision) || !current
      || JSON.stringify(DispositionSchema.parse(current)) !== JSON.stringify(DispositionSchema.parse(pickup)))
      planConflict("实际接回缺少原接受方案及同次不可变处置历史");
    const approval = await context.store.exceptions.operation(decision.operationId);
    if (approval.status !== "recorded" || approval.receipt.action !== "decide_disposition" || approval.receipt.actorEnterpriseId !== null
      || approval.receipt.actorId !== order.customerUserId || !approval.receipt.records.some(value => value.kind === "disposition"
        && value.id === pickup.id && value.revision === accepted!.revision && value.state === "accepted"))
      planConflict("实际接回缺少原客户确认唯一收据");
    if (approval.status !== "recorded") throw new Error("原决定收据未收窄");
    await this.workflow.assertReceiptFactsIn(context, approval.receipt);
    const facts = await this.cargo.facts(context, order), movement = facts.movements.find(value => value.id === pickup.movementId);
    if (!movement || movement.tenantId !== order.tenantId || ("projectId" in movement
      ? movement.projectId !== order.projectScope?.projectId || movement.contractId !== order.id || movement.actorEnterpriseId !== custodian
      : !!order.projectScope || movement.orderId !== order.id || movement.enterpriseId !== order.enterpriseId
        || delegated && movement.reverseActorEnterpriseId !== custodian)
      || movement.movementType !== (uncollected ? "unload" : "reverse_delivery") || movement.source.kind !== "exception" || movement.source.id !== pickup.id
      || movement.source.revision !== pickup.revision || Date.parse(movement.occurredAt) !== Date.parse(pickup.occurredAt)
      || movement.from.length !== pickup.lines.length || movement.to.length !== pickup.lines.length
      || new Set(movement.from.map(line => line.positionId)).size !== movement.from.length
      || new Set(movement.to.map(line => line.positionId)).size !== movement.to.length
      || movement.to.some(line => !pickup.targetPositionIds.includes(line.positionId)))
      planConflict("逆向计划缺少同次原接回移动及完整分配");
    if (!movement) throw new Error("原接回移动未收窄");
    const original = await context.store.exceptions.operation(movement.operationId);
    if (original.status !== "recorded" || original.receipt.operationId !== movement.operationId || original.receipt.action !== action
      || original.receipt.tenantId !== pickup.tenantId || original.receipt.enterpriseId !== pickup.enterpriseId || original.receipt.orderId !== pickup.orderId
      || original.receipt.actorEnterpriseId !== custodian || original.receipt.actorId !== pickup.updatedBy || original.receipt.records.length !== 1
      || original.receipt.records[0].kind !== "disposition" || original.receipt.records[0].id !== pickup.id
      || original.receipt.records[0].revision !== pickup.revision || original.receipt.records[0].state !== "executed")
      planConflict("逆向计划缺少同次实际接回唯一收据");
    if (original.status !== "recorded") throw new Error("原接回收据未收窄");
    await this.workflow.assertReceiptFactsIn(context, original.receipt);
    const positionVersion = (id: string, revision: number) => order.projectScope
      ? context.store.transportPlans.projects.version("position", id, revision) : context.store.transportPlans.version("position", id, revision);
    const origins: ReversePlanSource["origins"] = [];
    const report = uncollected ? await uncollectedReportIn(context, this.workflow, order, pickup.incidentId) : undefined;
    if (uncollected) {
      const measures = pickup.uncollectedUnloadMeasurements;
      if (!measures || measures.length !== pickup.lines.length || new Set(measures.map(row => row.positionId)).size !== measures.length
        || pickup.lines.some(line => !measures.some(row => row.positionId === line.positionId))) return planConflict("逆向来源缺少本次卸货逐行计量");
      const command = ExecuteDisposition.parse({ operationId: movement.operationId, expectedRevision: accepted!.revision,
        occurredAt: pickup.occurredAt, evidence: pickup.executionEvidence, counterpartyReceipt: pickup.counterpartyReceipt, uncollectedUnloadMeasurements: measures });
      if (original.receipt.fingerprint !== createHash("sha256").update(JSON.stringify([order.tenantId, pickup.updatedBy, "operator", custodian,
        "exceptions:confirm", action, pickup.id, command])).digest("hex")) return planConflict("原卸货收据与实际提交的逐行计量不一致");
    }
    for (let index = 0; index < movement.from.length; index++) {
      const from = movement.from[index], to = movement.to[index], source = arrangement.source.lines.find(line => line.positionId === from.positionId);
      const before = source ? await positionVersion(source.positionId, source.positionRevision) : undefined,
        target = await positionVersion(to.positionId, 1);
      if (!source || !before || !target || !this.cargo.belongs(order, before) || !this.cargo.belongs(order, target)
        || (uncollected ? before.location.kind !== "waybill" || before.location.phase !== "arrived" || before.location.waybillId !== source.uncollectedOrigin?.waybillId
          : before.location.kind !== "delivered" || before.location.evidenceId !== source.deliveryId)
        || target.location.kind !== "node" || !sameNode(target.location.node, arrangement.source.pickupNode)
        || reversePositionCustody(target).enterpriseId !== custodian
        || source.batchId !== from.batchId || source.lineId !== from.lineId || source.unit !== from.unit
        || before.batchId !== from.batchId || before.lineId !== from.lineId || before.unit !== from.unit
        || compare(decimal(source.quantity), decimal(from.quantity)) !== 0 || target.batchId !== to.batchId || target.lineId !== to.lineId
        || target.unit !== to.unit || to.batchId !== from.batchId || to.lineId !== from.lineId || to.unit !== from.unit
        || compare(decimal(to.quantity), decimal(from.quantity)) !== 0 || compare(decimal(target.quantity), decimal(to.quantity)) !== 0
        || compare(decimal(before.quantity), decimal(from.quantity)) < 0 || target.revision !== 1 || target.createdBy !== pickup.updatedBy
        || Date.parse(target.createdAt) > Date.parse(pickup.updatedAt) || Date.parse(target.createdAt) < Date.parse(accepted!.updatedAt))
        planConflict("逆向计划的原签收分配与接回后原位置不相符");
      if (!source || !target) throw new Error("接回原位置未收窄");
      if (uncollected) {
        const origin = source.uncollectedOrigin;
        if (!origin || !report || !sameUncollectedReport(origin, report) || source.positionId !== origin.heldPositionId
          || target.uncollectedReturnId !== pickup.id || !before || before.revision !== origin.heldPositionRevision
          || ("projectId" in before || before.reverseCustody) && reversePositionCustody(before).enterpriseId !== custodian
          || Date.parse(pickup.occurredAt) < Date.parse(report.initial.occurredAt))
          return planConflict("原未交付卸货与原待签、实到保管位置不符");
        const holdHistory = (revision: number) => order.projectScope ? context.store.transportPlans.projects.version("hold", origin.holdId, revision)
          : context.store.transportPlans.version("hold", origin.holdId, revision);
        const [held, released] = await Promise.all([holdHistory(origin.holdRevision), holdHistory(origin.holdRevision + 1)]);
        if (!held || !released || !this.cargo.belongs(order, before) || held.state !== "frozen" || released.state !== "released"
          || held.sourceId !== report.initial.id || released.sourceId !== held.sourceId || held.positionId !== before.id || released.positionId !== before.id
          || held.lineId !== from.lineId || held.unit !== from.unit || compare(decimal(held.quantity), decimal(from.quantity)) !== 0
          || !released.releasedAt || Date.parse(released.releasedAt) < Date.parse(accepted!.updatedAt)
          || Date.parse(released.releasedAt) > Date.parse(pickup.updatedAt) || released.updatedBy !== pickup.updatedBy
          || released.releaseEvidence !== pickup.executionEvidence
          || !report.initial.affected.some(row => row.positionId === from.positionId && row.holdId === held.id && row.lineId === from.lineId
            && row.unit === from.unit && compare(decimal(row.quantity), decimal(from.quantity)) === 0))
          return planConflict("原未交付卸货须对应同次解开的准确冻结和原异常逐行记录");
        origins.push({ positionId: target.id, positionRevision: target.revision, batchId: target.batchId, lineId: target.lineId, unit: target.unit,
          quantity: to.quantity, uncollectedOrigin: origin });
        continue;
      }
      if (!source.deliveryId || !source.deliveryRevision || !source.deliveryOperationId || !source.deliveryMovementId || !source.deliveredAt)
        return planConflict("已交付接回缺少原签收定位");
      const delivery = await context.store.exceptions.version("delivery", source.deliveryId, source.deliveryRevision), receipt = await context.store.exceptions.operation(source.deliveryOperationId),
        delivered = facts.movements.find(value => value.id === source.deliveryMovementId);
      if (!delivery || DeliverySchema.parse(delivery).state !== "confirmed" || delivery.orderId !== order.id || !delivery.signature
        || delivery.movementId !== source.deliveryMovementId || !delivery.deliveredPositionIds.includes(source.positionId)
        || !sameNode(delivery.node, arrangement.source.pickupNode) || Date.parse(delivery.signature.signedAt) !== Date.parse(source.deliveredAt)
        || !delivered || delivered.tenantId !== order.tenantId || ("projectId" in delivered
          ? delivered.projectId !== order.projectScope?.projectId || delivered.contractId !== order.id
          : !!order.projectScope || delivered.orderId !== order.id || delivered.enterpriseId !== order.enterpriseId)
        || delivered.movementType !== "deliver" || delivered.operationId !== source.deliveryOperationId
        || delivered.source.kind !== "exception" || delivered.source.id !== delivery.id || delivered.source.revision !== delivery.revision
        || !delivered.to.some(line => line.positionId === source.positionId && line.batchId === source.batchId && line.lineId === source.lineId
          && line.unit === source.unit && compare(decimal(line.quantity), decimal(source.quantity)) >= 0)
        || receipt.status !== "recorded" || !["confirm_delivery", "verify_delivery_proxy"].includes(receipt.receipt.action)
        || !receipt.receipt.records.some(value => value.kind === "delivery" && value.id === delivery.id
          && value.revision === delivery.revision && value.state === "confirmed"))
        planConflict("逆向计划须保留同次原交付移动、签收及唯一收据");
      if (receipt.status !== "recorded") throw new Error("原签收收据未收窄");
      await this.workflow.assertReceiptFactsIn(context, receipt.receipt);
      origins.push({ positionId: target.id, positionRevision: target.revision, batchId: target.batchId, lineId: target.lineId, unit: target.unit, quantity: to.quantity,
        deliveredPositionId: source.positionId, deliveredPositionRevision: source.positionRevision, deliveryId: source.deliveryId,
        deliveryRevision: source.deliveryRevision, deliveryMovementId: source.deliveryMovementId, deliveryOperationId: source.deliveryOperationId });
    }
    const source = Basis.parse({ tenantId: order.tenantId, enterpriseId: order.enterpriseId, orderId: order.id, projectId: order.projectScope?.projectId ?? null,
      pickupId: pickup.id, pickupRevision: pickup.revision, pickupOperationId: original.receipt.operationId, pickupMovementId: movement.id,
      incidentId: pickup.incidentId, occurredAt: pickup.occurredAt,
      customerDecision: { operationId: decision.operationId, revision: accepted!.revision, userId: decision.userId, decidedAt: decision.decidedAt },
      arrangementHash: arrangement.basisHash, carrier: arrangement.carrier, pickupNode: arrangement.source.pickupNode,
      receiver: arrangement.receiver, fees: arrangement.fees, nodes: arrangement.nodes, segments: arrangement.segments, flows: arrangement.flows,
      origins: origins.sort((left, right) => left.positionId < right.positionId ? -1 : left.positionId > right.positionId ? 1 : 0) });
    return ReversePlanSourceSchema.parse({ ...source, sourceHash: createHash("sha256").update(JSON.stringify(source)).digest("hex") });
  }
  async availabilityIn(context: ExceptionsContext, input: ReversePlanSource) {
    const source = ReversePlanSourceSchema.parse(input), original = await this.sourceIn(context, source.pickupId);
    if (JSON.stringify(source) !== JSON.stringify(original)) planConflict("原接回来源已变化，须重新核对逆向计划");
    const order = await this.workflow.order(context, source.orderId), facts = await this.cargo.facts(context, order), positions = [];
    for (const line of source.origins) {
      const position = facts.positions.find(value => value.id === line.positionId);
      if (!position || !this.cargo.belongs(order, position) || position.location.kind !== "node" || !sameNode(position.location.node, source.pickupNode)
        || position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit
        || reversePositionCustody(position).enterpriseId !== (line.uncollectedOrigin?.custodianEnterpriseId ?? source.carrier.enterpriseId))
        planConflict("原实际接回货物已移动或保管来源已变化，不能再次组织同一批货物");
      if (!position) throw new Error("原接回可用位置未收窄");
      const free = positionAvailability(position, facts.reservations, facts.holds).free;
      if (compare(free, decimal(line.quantity)) < 0) planConflict("逆向来源存在已领用、预留或冻结量，不能重复承诺运输");
      positions.push({ positionId: position.id, revision: position.revision, quantity: position.quantity, available: quantity(free) });
    }
    return ReversePlanAvailabilitySchema.parse({ orderRevision: order.revision, projectRevision: facts.project?.revision ?? null, positions });
  }
}

/** 转换者由中心供给；三个原Native对象必须原样传递，不能另起事务或制造当前权限。 */
export function createReverseTransportPlanSource(service: () => ReverseTransportPlanSources, contextIn: (context: PlansContext) => ExceptionsContext): NonNullable<PlansDependencies["reverseTransport"]> {
  const original = (context: PlansContext) => {
    const value = contextIn(context);
    if (value.principal !== context.principal || value.store !== context.store || value.access !== context.access)
      planConflict("逆向来源必须沿调用者同一原事务及当前权限视图");
    return value;
  };
  return { sourceIn: (context, pickupId) => service().sourceIn(original(context), pickupId),
    assertExecutionSourceIn: (context, source) => service().assertExecutionSourceIn(original(context), source),
    availabilityIn: (context, source) => service().availabilityIn(original(context), source),
    planChangeIn: (context, requestId) => service().planChangeIn(original(context), requestId),
    assertContinuationIn: (context, plan) => service().assertContinuationIn(original(context), plan) };
}

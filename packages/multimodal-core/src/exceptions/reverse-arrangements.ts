/** 原处置中的正式逆向安排复核原签收、路径和当前承运资格；数量只由原cargo移动，运单执行仍须真实原计划。 */
import { createHash } from "node:crypto";
import { compare, decimal } from "../billing/decimal";
import { reversePositionCustody } from "../transport-plans/contract-reverse-custody";
import { reverseExecutionReference } from "../transport-plans/reverse-execution-scope";
import { reversePlanAncestryIn, reversePlanReceiver } from "../transport-plans/reverse-plan-basis";
import type { Order } from "../orders/contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, quantity, sumQuantity, validateCargoPath } from "../transport-plans/rules";
import { DeliverySchema, isReversePickupKind, type Disposition } from "./contracts";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ExceptionsContext, ExceptionsDependencies } from "./ports";
import { ReverseTransportArrangementInput, ReverseTransportArrangementSchema,
  type ReverseTransportArrangement } from "./reverse-arrangement-contracts";
import { uncollectedCustodian, uncollectedReverseLinesIn } from "./uncollected-reverse-source";

const sameNode = (left: { id: string; version: number }, right: { id: string; version: number }) => left.id === right.id && left.version === right.version;
const Basis = ReverseTransportArrangementSchema.omit({ basisHash: true });
const hash = (value: Omit<ReverseTransportArrangement, "basisHash">) => createHash("sha256").update(JSON.stringify(Basis.parse(value))).digest("hex");
type Receipt = NonNullable<Disposition["counterpartyReceipt"]>;
export class ReverseTransportArrangements {
  constructor(readonly workflow: ExceptionsWorkflow, readonly cargo: ExceptionCargoTransactions) {}
  private historical(disposition: Disposition) {
    const arrangement = ReverseTransportArrangementSchema.parse(disposition.reverseArrangement), { basisHash, ...saved } = arrangement;
    if (!isReversePickupKind(disposition.kind) || !disposition.node || disposition.reversePlanId || disposition.reverseWaybillId
      || arrangement.source.orderId !== disposition.orderId || arrangement.source.projectId !== (disposition.projectId ?? null)
      || (arrangement.source.projectId === null) !== (arrangement.source.projectRevision === null)
      || arrangement.carrier.enterpriseId !== disposition.enterpriseId || arrangement.preparedBy !== disposition.createdBy
      || Date.parse(arrangement.preparedAt) !== Date.parse(disposition.createdAt) || !sameNode(arrangement.source.pickupNode, disposition.node)
      || hash(saved) !== basisHash || arrangement.source.lines.length !== disposition.lines.length
      || new Set(arrangement.source.lines.map(line => line.positionId)).size !== arrangement.source.lines.length
      || arrangement.source.lines.some(line => {
        const delivered = [line.deliveryId, line.deliveryRevision, line.deliveryMovementId, line.deliveryOperationId, line.deliveredAt];
        return disposition.kind === "reverse_uncollected" ? !line.uncollectedOrigin || delivered.some(value => value !== undefined)
          || line.uncollectedOrigin.incidentId !== disposition.incidentId || line.uncollectedOrigin.heldPositionId !== line.positionId
          || line.uncollectedOrigin.heldPositionRevision !== line.positionRevision
          || !disposition.lines.some(item => item.positionId === line.positionId && item.holdId === line.uncollectedOrigin!.holdId)
          : !!line.uncollectedOrigin || delivered.some(value => value === undefined);
      })
      || disposition.lines.some(line => !arrangement.source.lines.some(source => source.positionId === line.positionId
        && source.positionRevision === line.expectedRevision && compare(decimal(source.quantity), decimal(line.quantity)) === 0)))
      planConflict("原逆向安排缺少相符的处置、签收分配及不可变来源");
    return arrangement;
  }
  /** 同Native内部事实核对；调用域先核当前业务权限，此处不开放客户决定或承运安排读权。 */
  executionArrangementIn(context: ExceptionsContext, disposition: Disposition) {
    this.workflow.context(context.principal, context);
    if (disposition.tenantId !== context.access.tenantId) planConflict("原逆向安排不属于当前租户");
    return this.historical(disposition);
  }
  async planArrangementIn(context: ExceptionsContext, disposition: Disposition) {
    await this.workflow.assertReadIn(context, { kind: "disposition", value: disposition }, disposition.enterpriseId);
    return this.historical(disposition);
  }
  async prepareIn(context: ExceptionsContext, order: Order, lines: Disposition["lines"], node: NonNullable<Disposition["node"]>, input: unknown,
    preparedAt = this.workflow.clock().toISOString(), uncollectedIncidentId?: string) {
    const command = ReverseTransportArrangementInput.parse(input);
    const value = await this.readIn(context, order, lines, node, command, context.access.userId, preparedAt, uncollectedIncidentId);
    return ReverseTransportArrangementSchema.parse({ ...value, basisHash: hash(value) });
  }
  private async readIn(context: ExceptionsContext, order: Order, lines: Disposition["lines"], node: NonNullable<Disposition["node"]>,
    command: ReverseTransportArrangementInput, preparedBy: string, preparedAt: string, uncollectedIncidentId?: string): Promise<Omit<ReverseTransportArrangement, "basisHash">> {
    this.workflow.context(context.principal, context);
    if (!lines.length || new Set(lines.map(line => line.positionId)).size !== lines.length) planConflict("逆向安排须沿互不重复的原签收分配");
    // 当前只承诺本合同企业自营接回；其他企业须有正式逆向委托，不能拿正向委托当作退运接受。
    if (command.carrierEnterpriseId !== order.enterpriseId) planConflict("其他承运企业的正式逆向委托尚未接通，不能代其承诺退运");
    const carrier = await context.store.find(command.carrierEnterpriseId), plans = this.workflow.dependencies.transportPlans?.workflow;
    if (!carrier || carrier.tenantId !== order.tenantId || carrier.state !== "active") planConflict("逆向承运企业当前不可经营");
    if (!plans) planConflict("原运输资格参加者尚未接通，不能确认逆向安排");
    await plans!.qualifications(context, carrier!.id, [...new Set(command.segments.map(segment => segment.mode))]);
    const facts = await this.cargo.facts(context, order), sorted = [...lines].sort((left, right) => left.positionId < right.positionId ? -1 : left.positionId > right.positionId ? 1 : 0),
      sources: ReverseTransportArrangement["source"]["lines"] = uncollectedIncidentId
        ? await uncollectedReverseLinesIn(context, this.workflow, this.cargo, order, uncollectedIncidentId, sorted, node, preparedAt) : [];
    for (const line of uncollectedIncidentId ? [] : sorted) {
      const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position || position.location.kind !== "delivered" || compare(positive(line.quantity, position.unit), decimal(position.quantity)) > 0)
        planConflict("逆向来源须是本合同仍存在的已交付数量");
      if (!position || position.location.kind !== "delivered") throw new Error("逆向来源未收窄");
      const delivery = await this.workflow.get(context, "delivery", position.location.evidenceId);
      if (delivery.state !== "confirmed" || delivery.tenantId !== order.tenantId || delivery.orderId !== order.id || !delivery.signature
        || !delivery.deliveredPositionIds.includes(position.id) || !sameNode(delivery.node, node)
        || Date.parse(delivery.signature.signedAt) > Date.parse(preparedAt) || Date.parse(delivery.updatedAt) > Date.parse(preparedAt))
        planConflict("逆向安排须沿准确原签收、原交付节点及其后发生时间");
      const movement = facts.movements.find(value => value.id === delivery.movementId), target = movement?.to.filter(value => value.positionId === position.id);
      if (!movement || movement.tenantId !== order.tenantId || ("projectId" in movement
        ? movement.projectId !== order.projectScope?.projectId || movement.contractId !== order.id
        : !!order.projectScope || movement.orderId !== order.id || movement.enterpriseId !== order.enterpriseId)
        || movement.movementType !== "deliver" || movement.source.kind !== "exception" || movement.source.id !== delivery.id
        || movement.source.revision !== delivery.revision || Date.parse(movement.occurredAt) !== Date.parse(delivery.signature!.signedAt)
        || !movement.from.length || !target || target.length !== 1 || target[0].batchId !== position.batchId || target[0].lineId !== position.lineId
        || target[0].unit !== position.unit || compare(decimal(target[0].quantity), decimal(position.quantity)) < 0
        || movement.to.length !== delivery.deliveredPositionIds.length || new Set(delivery.deliveredPositionIds).size !== delivery.deliveredPositionIds.length
        || movement.to.some(value => !delivery.deliveredPositionIds.includes(value.positionId)))
        planConflict("逆向来源缺少本合同同次原交付移动及准确数量分配");
      // confirmed 字段不代替既成动作来源；只认原签收收据及其同次历史，不要求历史签署人再次取得当前权限。
      const original = await context.store.exceptions.operation(movement!.operationId), saved = await context.store.exceptions.version("delivery", delivery.id, delivery.revision);
      if (original.status !== "recorded" || original.receipt.operationId !== movement!.operationId
        || !["confirm_delivery", "verify_delivery_proxy"].includes(original.receipt.action) || original.receipt.tenantId !== order.tenantId
        || original.receipt.enterpriseId !== order.enterpriseId || original.receipt.orderId !== order.id || original.receipt.requesterUserId !== order.customerUserId
        || original.receipt.records.filter(value => value.kind === "delivery" && value.id === delivery.id).length !== 1
        || !original.receipt.records.some(value => value.kind === "delivery" && value.id === delivery.id && value.revision === delivery.revision && value.state === "confirmed")
        || !saved || JSON.stringify(DeliverySchema.parse(saved)) !== JSON.stringify(DeliverySchema.parse(delivery)))
        planConflict("逆向来源缺少同次已核签收唯一收据及准确历史版本");
      if (original.status !== "recorded") throw new Error("原签收收据未收窄");
      await this.workflow.assertReceipt(context, original.receipt);
      sources.push({ positionId: position.id, positionRevision: position.revision, batchId: position.batchId, lineId: position.lineId,
        unit: position.unit, quantity: quantity(positive(line.quantity, position.unit)), deliveryId: delivery.id, deliveryRevision: delivery.revision,
        deliveryMovementId: movement!.id, deliveryOperationId: original.receipt.operationId, deliveredAt: delivery.signature!.signedAt });
    }
    const cargo = [...new Set(sources.map(line => line.lineId))].map(lineId => {
      const group = sources.filter(line => line.lineId === lineId);
      if (new Set(group.map(line => line.unit)).size !== 1) planConflict("同一逆向货物行的原单位不一致");
      return { lineId, unit: group[0].unit, quantity: quantity(sumQuantity(group, line => line.quantity)) };
    });
    const leaves = command.flows.filter(flow => !command.flows.some(next => next.sources.some(source => source.flowId === flow.id)));
    const until = command.segments.map(segment => segment.arrivalUntil).sort().at(-1)!;
    validateCargoPath(command, { cargo, readyFrom: preparedAt, arrivalUntil: until });
    for (const flow of command.flows) {
      const segment = command.segments.find(segment => segment.id === flow.segmentId)!;
      if (!flow.sources.length && !sameNode(segment.from, node) || leaves.some(leaf => leaf.id === flow.id) && !sameNode(segment.to, command.receiver.node))
        planConflict("逆向路径须从原交付地接回并到双方确认的最终接收地，中间段不能冒充退回完成");
    }
    // 复用同一公共节点仓储及货物要求；正向合同端点保持原样，逆向端点只取本次独立确认方案。
    const nodes = new Map<string, ReverseTransportArrangement["nodes"][number]>();
    for (const segment of command.segments) for (const reference of [segment.from, segment.to]) {
      const version = await context.store.transportResources.version(reference), current = await context.store.transportResources.get(reference.id);
      if (!version || version.tenantId !== order.tenantId || version.enterpriseId !== null || version.data.kind !== "node" || !version.data.modes.includes(segment.mode)
        || !current || current.tenantId !== order.tenantId || current.publishedVersion !== reference.version || !["published", "draft", "in_review"].includes(current.state))
        planConflict("逆向路径须引用当前可用且支持本段方式的准确公共节点版本");
      if (!version || version.data.kind !== "node") throw new Error("逆向节点未收窄");
      nodes.set(`${reference.id}:${reference.version}`, { reference, title: version.title, address: version.data.address });
      for (const line of command.flows.filter(flow => flow.segmentId === segment.id).flatMap(flow => flow.cargo)) {
        const original = order.payload.kind === "transport" ? order.payload.cargo.find(cargo => cargo.lineId === line.lineId) : undefined;
        if (!original || [original.dangerousGoods, original.coldChain, original.oversize].includes("unknown")) planConflict("原货物特殊要求待核，不能承诺逆向运输");
        if (original.dangerousGoods === "yes" && version.data.limits.dangerousGoods !== "supported"
          || original.coldChain === "yes" && !version.data.limits.temperatureRequirements.trim()
          || line.unit === "tonne" && version.data.limits.maximumWeightTonnes !== null && compare(decimal(line.quantity), decimal(version.data.limits.maximumWeightTonnes)) > 0
          || line.unit === "m3" && version.data.limits.maximumVolumeM3 !== null && compare(decimal(line.quantity), decimal(version.data.limits.maximumVolumeM3)) > 0)
          planConflict("逆向批次超过原节点的已核作业能力");
      }
    }
    const { carrierEnterpriseId: _carrier, ...fields } = command;
    return { ...fields, carrier: { enterpriseId: carrier!.id, revision: carrier!.revision, legalName: carrier!.legalName },
      source: { orderId: order.id, orderRevision: order.revision, projectId: facts.project?.id ?? null, projectRevision: facts.project?.revision ?? null,
        pickupNode: node, lines: sources }, nodes: [...nodes].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(([, value]) => value),
      preparedBy, preparedAt };
  }
  async assertCurrentIn(context: ExceptionsContext, disposition: Disposition) {
    const arrangement = this.historical(disposition), order = await this.workflow.order(context, disposition.orderId);
    const { carrier, source: _source, nodes: _nodes, basisHash: _hash, preparedBy, preparedAt, ...fields } = arrangement;
    const current = await this.readIn(context, order, disposition.lines, disposition.node!, { ...fields, carrierEnterpriseId: carrier.enterpriseId }, preparedBy, preparedAt, disposition.kind === "reverse_uncollected" ? disposition.incidentId : undefined);
    if (hash(current) !== arrangement.basisHash) {
      // 原版本的签收分配、合同、项目、节点或承运主体变化后必须重新提出并由客户确认。
      planConflict("原逆向安排的签收、合同或承运来源已变化，请重新核对方案");
    }
    return arrangement;
  }
  async assertPickupIn(context: ExceptionsContext, disposition: Disposition, occurredAt: string, receipt?: Receipt) {
    const arrangement = await this.assertCurrentIn(context, disposition), decision = disposition.customerDecision;
    if (disposition.state !== "accepted" || !decision || decision.decision !== "accept" || Date.parse(decision.decidedAt) > Date.parse(occurredAt)
      || !receipt || receipt.signedBy !== arrangement.pickupSignerName || Date.parse(receipt.signedAt) !== Date.parse(occurredAt))
      planConflict("实际逆向接回须沿客户已确认方案及本次获授权交货人的原签署");
    for (const flow of arrangement.flows.filter(flow => !flow.sources.length)) {
      const segment = arrangement.segments.find(segment => segment.id === flow.segmentId)!;
      if (disposition.kind === "reverse_uncollected" ? Date.parse(occurredAt) > Date.parse(segment.departureFrom)
        : Date.parse(occurredAt) < Date.parse(segment.departureFrom) || Date.parse(occurredAt) > Date.parse(segment.departureUntil))
        planConflict("实际接回时间不在双方确认的逆向起运窗口内");
    }
  }
  /** 准备、提案和实际退回共用原数量来源；只读核对不等于客户批准或实际签署。 */
  async returnBasisIn(context: ExceptionsContext, pickupId: string, waybillId: string) {
    const pickup = await this.workflow.get(context, "disposition", pickupId);
    await this.workflow.assertReadIn(context, { kind: "disposition", value: pickup }, pickup.enterpriseId);
    return this.returnBasisFactsIn(context, pickupId, waybillId);
  }
  /** 原安排保留接回事实；最终接收地点沿当前已确认计划及原双方后继决定，不改原接回快照。 */
  async returnPlanFactsIn(context: ExceptionsContext, pickup: Disposition) {
    this.workflow.context(context.principal, context);
    const values = (await context.store.transportPlans.records(pickup.orderId, "reverse_plan"))
      .filter(value => value.source.pickupId === pickup.id && value.state === "confirmed"), execution = this.workflow.dependencies.transportPlans?.reverseExecution;
    if (values.length !== 1 || !values[0].flows.length || !execution) planConflict("最终退回缺少当前唯一已确认计划及原执行参加者");
    const scope = await execution.readIn(context, pickup.enterpriseId, reverseExecutionReference(values[0], values[0].flows[0].id));
    if (scope.plan.orderId !== pickup.orderId || scope.plan.source.pickupMovementId !== pickup.movementId || scope.plan.source.pickupId !== pickup.id)
      planConflict("当前最终接收安排不是本次原实际接回的后继");
    return { plan: scope.plan, receiver: reversePlanReceiver(scope.plan) };
  }
  /** 同Native事实核对；调用方单独核本企业实际保管权或货主权，不授整单读取。 */
  async returnBasisFactsIn(context: ExceptionsContext, pickupId: string, waybillId: string) {
    this.workflow.context(context.principal, context);
    const pickup = await this.workflow.get(context, "disposition", pickupId);
    if (!isReversePickupKind(pickup.kind) || pickup.state !== "executed" || pickup.customerDecision?.decision !== "accept"
      || !pickup.movementId || !pickup.occurredAt) planConflict("最终退回须关联客户已确认且实际完成的原接回");
    const arrangement = this.historical(pickup);
    const scope = await this.workflow.waybill(context, waybillId), current = await this.returnPlanFactsIn(context, pickup), receiver = current.receiver;
    if (!scope.reverse || scope.reverse.reference.pickupId !== pickup.id || scope.plan.id !== scope.reverse.reference.planId
      || scope.reverse.plan.source.arrangementHash !== arrangement.basisHash || scope.reverse.plan.source.pickupMovementId !== pickup.movementId
      || scope.order.id !== pickup.orderId || scope.reverse.executorEnterpriseId !== scope.waybill.operatorEnterpriseId
      || (scope.waybill.operatorEnterpriseId !== arrangement.carrier.enterpriseId && !scope.reverse.commission)
      || scope.waybill.state !== "arrived" || !scope.waybill.arrivedAt || Date.parse(scope.waybill.arrivedAt) < Date.parse(pickup.occurredAt!)
      || !scope.waybill.receiver.node || !sameNode(scope.waybill.receiver.node, receiver.node)
      || !scope.plan.continuation && (JSON.stringify(scope.plan.segments) !== JSON.stringify(arrangement.segments) || JSON.stringify(scope.plan.flows) !== JSON.stringify(arrangement.flows))
      || scope.plan.flows.some(flow => flow.sources.some(source => source.flowId === scope.waybill.flowId)))
      planConflict("原运单须沿同一已确认逆向路径、承运企业及最终运输批次，正向或中段运单不能替代");
    if (scope.plan.id !== current.plan.id) {
      const chain = await reversePlanAncestryIn(context, current.plan);
      if (!chain.has(scope.plan.id) || JSON.stringify(reversePlanReceiver(scope.plan)) !== JSON.stringify(receiver))
        planConflict("旧末段没有相符的后继最终接收安排");
      let child = current.plan;
      while (child.id !== scope.plan.id) {
        const continuation = child.continuation;
        if (!continuation?.retainedWaybillIds.includes(scope.waybill.id)
          || !continuation.pending.some(value => value.waybillId === scope.waybill.id && value.destination === "original_terminal"))
          planConflict("原末段未被逐代后继明确保留为最终退回，不能提前结转");
        child = chain.get(continuation.sourcePlan.planId)!;
      }
    }
    const order = await this.workflow.order(context, pickup.orderId), facts = await this.cargo.facts(context, order), related = new Set(pickup.targetPositionIds);
    const origin = facts.movements.find(movement => movement.id === pickup.movementId);
    if (!origin || origin.movementType !== (pickup.kind === "reverse_uncollected" ? "unload" : "reverse_delivery") || origin.source.kind !== "exception" || origin.source.id !== pickup.id
      || origin.source.revision !== pickup.revision || !origin.to.length || origin.to.some(line => !related.has(line.positionId)))
      planConflict("原逆向接回缺少同次真实货物移动");
    const original = await context.store.exceptions.operation(origin!.operationId);
    const custodian = uncollectedCustodian(pickup)?.custodianEnterpriseId ?? pickup.enterpriseId;
    if (original.status !== "recorded" || original.receipt.action !== (custodian === pickup.enterpriseId ? "execute_disposition" : "execute_uncollected_unload") || original.receipt.tenantId !== pickup.tenantId
      || original.receipt.orderId !== pickup.orderId || original.receipt.actorEnterpriseId !== custodian
      || original.receipt.records.length !== 1 || original.receipt.records[0].kind !== "disposition" || original.receipt.records[0].id !== pickup.id
      || original.receipt.records[0].revision !== pickup.revision || original.receipt.records[0].state !== "executed")
      planConflict("原逆向接回缺少同次唯一处置收据，不能凭申请或草稿移动量");
    await this.workflow.assertReceiptFactsIn(context, original.receipt);
    const execution = this.workflow.dependencies.transportPlans?.reverseExecution;
    if (!execution) planConflict("原逆向最终退回的准确数量后继参加者尚未接通");
    const lineage = await execution.lineageIn(context, scope.reverse!, await execution.factsIn(context, scope.reverse!));
    related.clear(); for (const id of lineage.keys()) related.add(id);
    return { pickup, arrangement, receiver, scope, order, facts, related };
  }
  async assertReturnProposalIn(context: ExceptionsContext, disposition: Disposition) {
    await this.workflow.assertReadIn(context, { kind: "disposition", value: disposition }, disposition.enterpriseId);
    return this.assertReturnProposalFactsIn(context, disposition);
  }
  async assertReturnProposalFactsIn(context: ExceptionsContext, disposition: Disposition) {
    if (!disposition.reversePickupDispositionId || !disposition.reversePlanId || !disposition.reverseWaybillId || !disposition.node)
      planConflict("退回提案须有原实际接回、逆向计划、已到达运单和最终接收节点");
    const basis = await this.returnBasisFactsIn(context, disposition.reversePickupDispositionId!, disposition.reverseWaybillId!),
      { pickup, receiver, scope, facts, related } = basis;
    if (pickup.orderId !== disposition.orderId || pickup.incidentId !== disposition.incidentId || pickup.tenantId !== disposition.tenantId
      || pickup.enterpriseId !== disposition.enterpriseId || pickup.projectId !== disposition.projectId
      || scope.plan.id !== disposition.reversePlanId || !sameNode(receiver.node, disposition.node!))
      planConflict("最终退回须沿同一合同、异常、实际接回和双方确认的最终节点");
    for (const line of disposition.lines) {
      const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position || !related.has(position.id) || position.location.kind !== "waybill" || position.location.waybillId !== scope.waybill.id
        || reversePositionCustody(position).enterpriseId !== scope.waybill.operatorEnterpriseId
        || ("projectId" in position || position.reverseCustody) && reversePositionCustody(position).receivingCommissionId !== (scope.reverse!.commission?.id ?? null)
        || position.location.phase !== "arrived" || !scope.waybill.cargo.some(value => value.lineId === position.lineId && value.unit === position.unit)
        || compare(positive(line.quantity, position.unit), decimal(position.quantity)) > 0)
        planConflict("退回数量须来自本次接回的最终运单实到保管量，不能选原签收或其他批次");
    }
    return basis;
  }
  async assertReturnIn(context: ExceptionsContext, disposition: Disposition, occurredAt: string, receipt?: Receipt) {
    const { pickup, receiver, scope } = await this.assertReturnProposalIn(context, disposition);
    if (Date.parse(pickup.occurredAt!) > Date.parse(occurredAt) || Date.parse(scope.waybill.arrivedAt!) > Date.parse(occurredAt)
      || !receipt || receipt.signedBy !== receiver.name || Date.parse(receipt.signedAt) !== Date.parse(occurredAt))
      planConflict("实际退回须晚于原接回及本运单实到，并保存双方确认接收人的同次签署");
  }
}

/** 中心可延迟取原服务实例，始终使用调用者同一Native，不提供恒真或另起事务的执行器。 */
export function createReverseTransportArrangementsSource(service: () => ReverseTransportArrangements): NonNullable<ExceptionsDependencies["reverseTransport"]> {
  return { assertPickupIn: (context, disposition, occurredAt, receipt) => service().assertPickupIn(context, disposition, occurredAt, receipt),
    assertReturnIn: (context, disposition, occurredAt, receipt) => service().assertReturnIn(context, disposition, occurredAt, receipt) };
}

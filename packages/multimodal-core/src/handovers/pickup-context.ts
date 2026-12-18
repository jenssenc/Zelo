/** 原接回首段或后继根节点交出；实际交出方沿原保管，新受托方须双签实收才取得货物。 */
import { add, compare, decimal, exact, subtract } from "../billing/decimal";
import { planConflict, positionAvailability, quantity } from "../transport-plans/rules";
import { reversePositionCustody } from "../transport-plans/contract-reverse-custody";
import { reverseCommissionExecutionReference, type ReverseExecutionScope } from "../transport-plans/reverse-execution-scope";
import type { RetainedOriginCustody } from "../transport-plans/reverse-cargo";
import { isReverseHandoverExecution, type HandoverExecutionReference } from "./execution-contracts";
import type { ProjectExecutionStage } from "../transport-plans/project-execution-scope";
import type { HandoversWorkflow } from "./context";
import type { HandoversContext } from "./ports";
import type { PickupHandover } from "./contracts";

export async function pickupHandoverScopeIn(workflow: HandoversWorkflow, context: HandoversContext, reference: HandoverExecutionReference,
  stage: ProjectExecutionStage = "read") {
  if (!isReverseHandoverExecution(reference)) planConflict("正向项目节点交接须沿原项目交出办理");
  const commission = reference.commission ? await context.store.transportPlans.get("commission", reference.commission.id) : undefined;
  if (!commission?.supplierEnterpriseId || commission.supplierEnterpriseId === commission.enterpriseId) planConflict("接回节点交出须有首段入驻承运企业的原已接受委托");
  const cargo = workflow.reverses().reverseExecution, receiver = await cargo.scopeIn(context, commission.supplierEnterpriseId, reference, stage),
    pending = receiver.commission?.reverseCustodyHandover, sourceScopes = new Map<string, ReverseExecutionScope>();
  if (pending) {
    for (const binding of pending.positions) {
      const original = await context.store.transportPlans.get("commission", binding.originalCommission.id);
      if (!original || original.supplierEnterpriseId !== pending.enterpriseId) planConflict("后继节点交出缺少原实际保管委托");
      const source = await cargo.readIn(context, pending.enterpriseId, reverseCommissionExecutionReference(original));
      if (source.order.id !== receiver.order.id || source.reference.pickupId !== receiver.reference.pickupId
        || source.reference.sourceHash !== receiver.reference.sourceHash) planConflict("节点交接双方不是同次原实际接回");
      sourceScopes.set(binding.positionId, source);
    }
    const source = sourceScopes.values().next().value, party = await context.store.find(receiver.executorEnterpriseId);
    if (!source || !party || party.tenantId !== receiver.order.tenantId) planConflict("后继节点交接缺少原双方企业");
    return { cargo, source, receiver, node: receiver.segment.from, pending, sourceScopes, receiverLegalName: party.legalName };
  }
  const
    { commission: _commission, ...sourceReference } = reference,
    source = await cargo.scopeIn(context, receiver.order.enterpriseId, sourceReference, stage), party = await context.store.find(commission.supplierEnterpriseId);
  if (source.flow.sources.length || source.plan.continuation?.roots.some(root => root.flowId === source.flow.id)
    || source.segment.from.id !== source.plan.source.pickupNode.id || source.segment.from.version !== source.plan.source.pickupNode.version
    || !party || party.tenantId !== source.order.tenantId)
    planConflict("本入口只交出原接回节点尚未进入运输段的首段货物；后继中转保管沿原交接接续");
  const roots = source.plan.source.origins, custodian = roots[0]?.uncollectedOrigin?.custodianEnterpriseId;
  let authority: ReverseExecutionScope | RetainedOriginCustody = source;
  if (custodian) {
    if (roots.some(root => root.uncollectedOrigin?.custodianEnterpriseId !== custodian))
      return planConflict("原站退运只接受同一实际保管企业的原卸货位置");
    authority = { order: source.order, project: source.project, executorEnterpriseId: custodian,
      retainedPickupId: source.plan.source.pickupId, rootPositionIds: new Set(roots.map(root => root.positionId)) };
  }
  return { cargo, source: authority, receiver, node: source.segment.from, pending, sourceScopes, receiverLegalName: party.legalName };
}
export type PickupHandoverScope = Awaited<ReturnType<typeof pickupHandoverScopeIn>>;
export async function assertPickupHandoverReadIn(workflow: HandoversWorkflow, context: HandoversContext, value: PickupHandover, stage: ProjectExecutionStage = "read") {
  const scope = await pickupHandoverScopeIn(workflow, context, value.receiverExecution, stage);
  if (value.enterpriseId !== scope.source.order.enterpriseId || value.operatorEnterpriseId !== scope.source.executorEnterpriseId || value.orderId !== scope.source.order.id
    || value.receiverEnterpriseId !== scope.receiver.executorEnterpriseId || value.node.id !== scope.node.id
    || value.node.version !== scope.node.version) planConflict("原接回节点交接与实际合同、节点或接受委托不符");
  return scope;
}
export function pickupSourceScope(scope: PickupHandoverScope, positionId: string) {
  const source = scope.pending ? scope.sourceScopes.get(positionId) : scope.source;
  if (!source) planConflict("本节点位置不属于原确认的交出范围"); return source;
}
export async function pickupSourcePositionsIn(context: HandoversContext, scope: PickupHandoverScope) {
  const facts = await scope.cargo.factsIn(context, scope.source), lineage = await scope.cargo.lineageIn(context, scope.receiver, facts);
  return { ...facts, positions: facts.positions.filter(position => {
    const original = lineage.get(position.id), custody = reversePositionCustody(position);
    if (!scope.cargo.belongs(scope.source, position) || position.location.kind !== "node" || !original
      || position.location.node.id !== scope.node.id || position.location.node.version !== scope.node.version) return false;
    if (scope.pending) {
      const binding = scope.pending.positions.find(row => row.positionId === position.id);
      if (!binding || binding.lineId !== position.lineId || binding.unit !== position.unit
        || custody.enterpriseId !== scope.pending.enterpriseId || custody.receivingCommissionId !== binding.originalCommission.id) return false;
      scope.cargo.owns(pickupSourceScope(scope, position.id), position); return true;
    }
    return original.receiverFlowId === null && original.sources.size === 1 && original.sources.has(null)
      && custody.enterpriseId === scope.source.executorEnterpriseId && !custody.receivingCommissionId
      && (!("retainedPickupId" in scope.source) || (scope.source.rootPositionIds.has(position.id) && position.uncollectedReturnId === scope.source.retainedPickupId));
  }) };
}
/** 准备投影和提交门槛共用同份累计事实；草稿不占量，待交占交出量，实收占实际量。 */
async function pickupHandoverUsageIn(context: HandoversContext, scope: PickupHandoverScope, excludedId?: string) {
  const facts = await scope.cargo.factsIn(context, scope.source), flowTotals = new Map<string, ReturnType<typeof decimal>>(),
    commissionTotals = new Map<string, ReturnType<typeof decimal>>(), positionTotals = new Map<string, ReturnType<typeof decimal>>();
  const count = (record: PickupHandover, lines: readonly { positionId: string; quantity: string }[]) => {
    for (const line of lines) {
      const position = facts.positions.find(row => row.id === line.positionId);
      if (!position || !scope.cargo.belongs(scope.source, position)) planConflict("原节点交接缺少同合同准确货物来源");
      const key = position.lineId + ":" + position.unit;
      flowTotals.set(key, add(flowTotals.get(key) ?? exact(0n), decimal(line.quantity)));
      positionTotals.set(position.id, add(positionTotals.get(position.id) ?? exact(0n), decimal(line.quantity)));
      if (isReverseHandoverExecution(record.receiverExecution) && record.receiverExecution.commission?.id === scope.receiver.reference.commission?.id)
        commissionTotals.set(key, add(commissionTotals.get(key) ?? exact(0n), decimal(line.quantity)));
    }
  };
  for (const other of await context.store.handovers.records(scope.source.order.id, "pickup_handover")) {
    if (!isReverseHandoverExecution(other.receiverExecution) || other.id === excludedId || other.receiverExecution.pickupId !== scope.receiver.reference.pickupId
      || other.receiverExecution.sourceHash !== scope.receiver.reference.sourceHash || other.receiverExecution.flowId !== scope.receiver.reference.flowId) continue;
    if (other.state === "submitted") count(other, other.lines);
    else if (["confirmed", "correction_requested"].includes(other.state)) count(other, other.accepted.map(line => ({ positionId: line.positionId, quantity: line.acceptedQuantity })));
  }
  for (const reservation of facts.reservations) {
    if (reservation.state === "released" || reservation.reverseExecution?.pickupId !== scope.receiver.reference.pickupId
      || reservation.reverseExecution.flowId !== scope.receiver.reference.flowId || reservation.reverseExecution.commission) continue;
    const key = reservation.lineId + ":" + reservation.unit;
    flowTotals.set(key, add(flowTotals.get(key) ?? exact(0n), decimal(reservation.quantity)));
  }
  return { facts, flowTotals, commissionTotals, positionTotals, count };
}
/** 物理可用量与批准余量取较小值；冻结和待交额度各自约束，不在物理量上重复扣减。 */
export async function pickupHandoverAvailabilityIn(context: HandoversContext, scope: PickupHandoverScope) {
  const { facts, flowTotals, commissionTotals, positionTotals } = await pickupHandoverUsageIn(context, scope);
  return new Map(facts.positions.map(position => {
    let available = positionAvailability(position, facts.reservations, facts.holds).free;
    const cap = (limit: string | undefined, used: ReturnType<typeof decimal> | undefined) => {
      const remaining = limit === undefined ? exact(0n) : subtract(decimal(limit), used ?? exact(0n));
      if (compare(remaining, available) < 0) available = remaining;
    };
    const key = position.lineId + ":" + position.unit;
    if (scope.pending) cap(scope.pending.positions.find(row => row.positionId === position.id)?.quantity, positionTotals.get(position.id));
    cap(scope.receiver.flow.cargo.find(row => row.lineId + ":" + row.unit === key)?.quantity, flowTotals.get(key));
    cap(scope.receiver.commission!.cargo.find(row => row.lineId + ":" + row.unit === key)?.quantity, commissionTotals.get(key));
    return [position.id, quantity(compare(available, exact(0n)) > 0 ? available : exact(0n))] as const;
  }));
}
/** 同一原委托和批次合并待交、实收；租户写事务串行，分散位置也不能重复承诺同份量。 */
export async function assertPickupHandoverCapacityIn(context: HandoversContext, scope: PickupHandoverScope, value: PickupHandover, accepted?: PickupHandover["accepted"]) {
  const { flowTotals, commissionTotals, positionTotals, count } = await pickupHandoverUsageIn(context, scope, value.id);
  count(value, accepted ? accepted.map(line => ({ positionId: line.positionId, quantity: line.acceptedQuantity })) : value.lines);
  if (scope.pending) for (const [id, total] of positionTotals) {
    const binding = scope.pending.positions.find(row => row.positionId === id);
    if (!binding || compare(total, decimal(binding.quantity)) > 0) planConflict("后继节点累计交接超过原双方确认的逐位置分配");
  }
  for (const [totals, cargo] of [[flowTotals, scope.receiver.flow.cargo], [commissionTotals, scope.receiver.commission!.cargo]] as const)
    for (const [key, total] of totals) {
      const line = cargo.find(row => row.lineId + ":" + row.unit === key);
      if (!line || compare(total, decimal(line.quantity)) > 0) planConflict("首段累计待交和实收超过原确认批次或本份接受委托");
    }
}

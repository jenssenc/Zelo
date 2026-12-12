/** 正向项目节点交出只认原合同保管量及准确已接受委托；不以委托成立推定实物已移交。 */
import { add, compare, decimal, exact, subtract } from "../billing/decimal";
import { ProjectExecutionReference } from "../transport-plans/project-execution-contracts";
import type { ProjectExecutionStage } from "../transport-plans/project-execution-scope";
import type { ProjectPosition } from "../transport-plans/project-contracts";
import { projectCargoBalances } from "../transport-plans/project-rules";
import { planConflict, positionAvailability, quantity } from "../transport-plans/rules";
import type { HandoversWorkflow } from "./context";
import type { HandoversContext } from "./ports";
import type { PickupHandover } from "./contracts";
import { isReverseHandoverExecution, type HandoverExecutionReference } from "./execution-contracts";
export async function projectPickupScopeIn(workflow: HandoversWorkflow, context: HandoversContext, input: HandoverExecutionReference, stage: ProjectExecutionStage = "read") {
  const reference = ProjectExecutionReference.parse(input);
  if (reference.basis.kind !== "commission") planConflict("节点交出须指定原受托企业已接受委托");
  const commission = await context.store.transportPlans.get("commission", reference.basis.id);
  if (!commission?.supplierEnterpriseId || commission.arrangement !== "delegated" || commission.supplierEnterpriseId === commission.enterpriseId)
    planConflict("本节点交接须有平台内不同企业的真实外委关系");
  const projects = workflow.projects(), receiver = await projects.execution.scopeIn(context, commission.supplierEnterpriseId, reference, stage),
    party = await context.store.find(commission.supplierEnterpriseId);
  if (!party || party.tenantId !== receiver.project.tenantId || !commission.respondedAt || !commission.responseMethod)
    planConflict("原受托企业或接受依据缺失");
  return { projects, receiver, node: receiver.segment.from, senderEnterpriseId: receiver.order.enterpriseId, receiverLegalName: party.legalName };
}
export type ProjectPickupScope = Awaited<ReturnType<typeof projectPickupScopeIn>>;
export async function assertProjectPickupReadIn(workflow: HandoversWorkflow, context: HandoversContext, value: PickupHandover, stage: ProjectExecutionStage = "read") {
  const scope = await projectPickupScopeIn(workflow, context, value.receiverExecution, stage);
  if (value.tenantId !== scope.receiver.project.tenantId || value.enterpriseId !== scope.senderEnterpriseId || value.operatorEnterpriseId !== scope.senderEnterpriseId
    || value.orderId !== scope.receiver.order.id || value.receiverEnterpriseId !== scope.receiver.executorEnterpriseId
    || value.node.id !== scope.node.id || value.node.version !== scope.node.version) planConflict("原节点交接与项目、双方企业或准确节点不符");
  return scope;
}
export async function projectPickupFactsIn(context: HandoversContext, scope: ProjectPickupScope) {
  const repo = context.store.transportPlans.projects, id = scope.receiver.project.id,
    positions = await repo.records(id, "position"), reservations = await repo.records(id, "reservation"), holds = await repo.records(id, "hold"), movements = await repo.records(id, "movement");
  projectCargoBalances(scope.receiver.project, positions, movements, reservations, holds);
  return { positions, reservations, holds, movements };
}
export function projectPickupPosition(scope: ProjectPickupScope, position: ProjectPosition) {
  const { receiver } = scope;
  return position.tenantId === receiver.project.tenantId && position.projectId === receiver.project.id && position.contractId === receiver.order.id
    && position.custodianEnterpriseId === scope.senderEnterpriseId && !position.receivingCommissionId && position.location.kind === "node"
    && position.location.node.id === scope.node.id && position.location.node.version === scope.node.version
    && (!position.receivingFlowId || position.receivingFlowId === receiver.flow.id)
    && (receiver.flow.sources.length ? receiver.flow.sources.some(source => source.flowId === position.sourceFlowId) : position.sourceFlowId === null);
}
/** 已提交占待交量，已确认占真实接收量；分散节点位置不能反复使用同份委托额度。 */
export async function projectPickupLimitsIn(context: HandoversContext, scope: ProjectPickupScope, excludedId?: string) {
  const facts = await projectPickupFactsIn(context, scope), flow = new Map<string, ReturnType<typeof decimal>>(), commission = new Map<string, ReturnType<typeof decimal>>();
  const addTo = (target: typeof flow, key: string, amount: string) => target.set(key, add(target.get(key) ?? exact(0n), decimal(amount)));
  for (const record of await context.store.handovers.records(scope.receiver.order.id, "pickup_handover")) {
    const ref = record.receiverExecution;
    if (isReverseHandoverExecution(ref) || ref.basis.kind !== "commission" || ref.projectId !== scope.receiver.project.id || record.id === excludedId) continue;
    const lines = record.state === "submitted" ? record.lines : ["confirmed", "correction_requested"].includes(record.state)
      ? record.accepted.map(row => ({ positionId: row.positionId, quantity: row.acceptedQuantity })) : [];
    for (const line of lines) {
      const source = facts.positions.find(row => row.id === line.positionId);
      if (!source || source.contractId !== scope.receiver.order.id) planConflict("原节点交接的货物来源缺失");
      const key = source.lineId + ":" + source.unit;
      if (ref.flowId === scope.receiver.flow.id) addTo(flow, key, line.quantity);
      if (ref.basis.id === scope.receiver.commission!.id) addTo(commission, key, line.quantity);
    }
  }
  for (const row of facts.reservations) if (row.state !== "released" && row.contractId === scope.receiver.order.id
    && row.flowId === scope.receiver.flow.id && row.executorEnterpriseId === scope.senderEnterpriseId) addTo(flow, row.lineId + ":" + row.unit, row.quantity);
  return { facts, flow, commission };
}
export async function assertProjectPickupCapacityIn(context: HandoversContext, scope: ProjectPickupScope, value: PickupHandover, accepted?: PickupHandover["accepted"]) {
  const totals = await projectPickupLimitsIn(context, scope, value.id), proposed = new Map<string, ReturnType<typeof decimal>>();
  for (const row of accepted ? accepted.map(line => ({ positionId: line.positionId, quantity: line.acceptedQuantity })) : value.lines) {
    const position = totals.facts.positions.find(line => line.id === row.positionId);
    if (!position || !projectPickupPosition(scope, position)) planConflict("节点交出超出原合同保管与批次流范围");
    const key = position.lineId + ":" + position.unit; proposed.set(key, add(proposed.get(key) ?? exact(0n), decimal(row.quantity)));
  }
  for (const [key, amount] of proposed) for (const [used, cargo] of [[totals.flow, scope.receiver.flow.cargo], [totals.commission, scope.receiver.commission!.cargo]] as const) {
    const line = cargo.find(row => row.lineId + ":" + row.unit === key);
    if (!line || compare(add(used.get(key) ?? exact(0n), amount), decimal(line.quantity)) > 0) planConflict("累计节点交出超过原共同计划批次或接受委托货量");
  }
}
export async function projectPickupAvailableIn(context: HandoversContext, scope: ProjectPickupScope) {
  const totals = await projectPickupLimitsIn(context, scope);
  return totals.facts.positions.filter(position => projectPickupPosition(scope, position)).map(position => {
    let amount = positionAvailability(position, totals.facts.reservations, totals.facts.holds).free;
    const key = position.lineId + ":" + position.unit;
    for (const [used, cargo] of [[totals.flow, scope.receiver.flow.cargo], [totals.commission, scope.receiver.commission!.cargo]] as const) {
      const line = cargo.find(row => row.lineId === position.lineId && row.unit === position.unit), remaining = line ? subtract(decimal(line.quantity), used.get(key) ?? exact(0n)) : exact(0n);
      if (compare(amount, remaining) > 0) amount = remaining;
    }
    return { position, available: quantity(compare(amount, exact(0n)) > 0 ? amount : exact(0n)) };
  });
}

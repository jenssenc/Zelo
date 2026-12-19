/** 原首接位置的退还资格；只读核原数量链与在箱关系，不代实际交货或授予客户营运权限。 */
import type { Order } from "../orders/contracts";
import { assertUnloadedProjectCargoIn } from "../waybills/unloaded-cargo";
import type { ContainersContext } from "../handovers/containers/ports";
import { compare, decimal } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positionAvailability, positive } from "../transport-plans/rules";
import type { Disposition } from "./contracts";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionCargoTransactions } from "./ledger";
import type { ExceptionsContext, ExceptionsDependencies } from "./ports";

export async function assertOriginReturnIn(workflow: ExceptionsWorkflow, cargo: ExceptionCargoTransactions, context: ExceptionsContext,
  order: Order, proposal: Pick<Disposition, "kind" | "node" | "lines" | "incidentId" | "reversePlanId" | "reverseWaybillId" | "reversePickupDispositionId"> & { reverseArrangement?: unknown }) {
  if (proposal.kind !== "origin_return" || !order.projectScope || !proposal.node || proposal.reversePlanId || proposal.reverseWaybillId
    || proposal.reverseArrangement || proposal.reversePickupDispositionId || !proposal.lines.length
    || new Set(proposal.lines.map(line => line.positionId)).size !== proposal.lines.length)
    return planConflict("起点退还须引用本项目原实收位置及节点，不能混用已交付逆向来源");
  const facts = await cargo.facts(context, order), repository = context.store.transportPlans.projects,
    batches = await repository.records(order.projectScope.projectId, "batch"), bills = await context.store.waybills.waybills({ orderId: order.id });
  for (const line of proposal.lines) {
    const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
    if (!position || !("projectId" in position) || position.custodianEnterpriseId !== order.enterpriseId || position.sourceFlowId !== null
      || position.receivingFlowId || position.location.kind !== "node" || position.location.node.id !== proposal.node.id
      || position.location.node.version !== proposal.node.version || position.unit === "container")
      return planConflict("仅本合同企业仍在原首接节点保管的散货可直接交还货主；已装载或移交须先办理原处置");
    const batch = batches.find(value => value.id === position.batchId), origin = batch && facts.movements.find(value => value.id === batch.originMovementId),
      originalPosition = await repository.version("position", position.id, 1);
    if (!batch || batch.tenantId !== order.tenantId || batch.projectId !== order.projectScope.projectId || batch.sources.length
      || !origin || !("contractId" in origin) || origin.contractId !== order.id || origin.movementType !== "receive" || origin.from.length
      || !origin.to.some(value => value.positionId === position.id && value.batchId === position.batchId && value.lineId === position.lineId && value.unit === position.unit)
      || !originalPosition || originalPosition.contractId !== order.id || originalPosition.custodianEnterpriseId !== order.enterpriseId
      || originalPosition.location.kind !== "node" || JSON.stringify(originalPosition.location) !== JSON.stringify(position.location))
      return planConflict("起点退还缺少本合同唯一首接及原始节点版本，不能把后继实收当作货主首接");
    const movements = facts.movements.filter(value => [...value.from, ...value.to].some(item => item.batchId === batch.id));
    if (movements.some(value => !["receive", "load", "unload", "return"].includes(value.movementType)
      || "projectTransfer" in value && value.projectTransfer
      || value.source.kind === "waybill" && (!bills.some(bill => bill.id === value.source.id)
        || bills.some(bill => bill.id === value.source.id && (bill.departedAt || bill.arrivedAt || bill.occurrences.some(item => ["depart", "arrive"].includes(item.action)))))))
      return planConflict("本首接批次已有后继运输、交接或来源不明的运动，须沿原实际退运方案办理");
    await assertUnloadedProjectCargoIn(context, order, movements.filter((value): value is import("../transport-plans/project-contracts").ProjectMovement => "projectId" in value));
    if (facts.reservations.some(value => value.positionId === position.id && value.state !== "released"))
      return planConflict("原货物仍有有效预留，须先通过原运单或预留释放后再提出退还");
    const hold = line.holdId ? facts.holds.find(value => value.id === line.holdId) : null;
    if (line.holdId && (!hold || hold.state !== "frozen" || hold.sourceId !== proposal.incidentId || hold.positionId !== position.id
      || compare(decimal(hold.quantity), decimal(line.quantity)) !== 0)) return planConflict("退还只可消费本异常准确原冻结");
    const otherHolds = facts.holds.filter(value => value.id !== line.holdId);
    if (compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, otherHolds).free) > 0)
      return planConflict("退还量超过本次可处置原货物，其他质量或交接冻结仍须保留");
  }
  if (!workflow.dependencies.originReturnCargo) return planConflict("原在箱关系核验尚未接通，不能确认散货已交还");
  await workflow.dependencies.originReturnCargo.assertUnpackedIn(context, order);
}

export function createOriginReturnCargoParticipant(scope: (context: ExceptionsContext) => ContainersContext): NonNullable<ExceptionsDependencies["originReturnCargo"]> {
  return { async assertUnpackedIn(original, order) {
    const context = scope(original);
    if (!Object.is(context.store, original.store) || context.access !== original.access || context.principal !== original.principal)
      return planConflict("退还在箱关系须沿原身份与同一Native读取");
    if (!order.projectScope || order.tenantId !== context.access.tenantId) return planConflict("退还原项目范围不符");
    const project = await context.store.orders.project(order.projectScope.projectId);
    if (!project || project.tenantId !== order.tenantId || !project.contractIds.includes(order.id)) return planConflict("退还原项目合同关系不符");
    // 本片只接原首接散货。任何在箱关系留给实际拆箱/整箱交接，不能仅凭运单未填箱号放行。
    for (const id of project.contractIds) if ((await context.store.containers.bindings({ orderId: id })).some(value => value.state === "packed"))
      return planConflict("原项目仍有实际在箱货物，须先沿原拆箱或整箱交接核清");
  } };
}

/** 逐项核原合同单据、起点保管、占用和交接承诺；只有已核未接量才可重订。 */
import { compare, decimal, exact } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import { effectiveOrderAllocations, reduceOrderAllocationLines } from "../orders/contract-obligations";
import { ProjectContractReleaseSource } from "../orders/contract-adjustment-contracts";
import { projectPartialReleaseIssue } from "../orders/project-contract-release";
import type { TransportProject } from "../orders/project-contracts";
import type { ProjectMovement, ProjectPosition } from "../transport-plans/project-contracts";
import { planConflict } from "../transport-plans/rules";
import type { ProjectTransferSnapshot } from "../transport-plans/project-execution-contracts";
import { assertClosedOriginProjectWaybillIn } from "../waybills/unloaded-cargo";
import type { TransportChangeAgreement, TransportChangeImpact } from "./change-contracts";
import type { ExceptionsContext } from "./ports";
import type { TransportChangeRequests } from "./changes";

function originPositionIdentity(value: ProjectPosition) {
  const { revision: _revision, updatedBy: _by, updatedAt: _at, quantity: _quantity, ...identity } = value;
  return JSON.stringify(identity);
}

/** 首接与已核原地卸回不丢原货；当前无占用时，后继仍只重订未接货物。 */
async function assertProjectOriginCustodyIn(context: ExceptionsContext, order: Order, project: TransportProject,
  positions: readonly ProjectPosition[], movements: readonly ProjectMovement[], closed: readonly ProjectMovement[]) {
  const origin = project.segments[0], scope = order.projectScope?.service, repository = context.store.transportPlans.projects;
  if (project.mode !== "MULTI_DIRECT" || !origin || scope?.category !== "transport_segment" || scope.segmentId !== origin.id
    || !positions.length || !movements.length) return planConflict("仅可保留本合同已在项目起点原样保管的首接量；其他履行须先核原处置结果");
  const commissions = await context.store.transportPlans.records(order.id, "commission");
  if (commissions.some(value => value.tenantId !== order.tenantId || value.orderId !== order.id || ["pending", "accepted", "cancel_pending"].includes(value.state)))
    return planConflict("本合同还有未决委托或委托依据不符，须先核原取消结果");
  const byId = new Map(positions.map(value => [value.id, value])), seenPositions = new Set<string>(), seenOperations = new Set<string>(), closedIds = new Set(closed.map(value => value.id));
  for (const movement of movements) {
    if (closedIds.has(movement.id)) continue;
    const item = movement.to[0], position = item && byId.get(item.positionId);
    if (movement.movementType !== "receive" || movement.reversedMovementId !== null || movement.projectTransfer
      || movement.from.length || movement.to.length !== 1 || movement.actorEnterpriseId !== order.enterpriseId
      || movement.source.kind !== "receipt" || movement.source.id !== movement.id || movement.source.revision !== movement.revision
      || seenOperations.has(movement.operationId) || !position || seenPositions.has(position.id) || position.location.kind !== "node"
      || position.location.node.id !== origin.from.id || position.location.node.version !== origin.from.version || position.custodianEnterpriseId !== order.enterpriseId
      || position.sourceFlowId !== null || position.receivingFlowId || position.receivingCommissionId || position.batchId !== item.batchId
      || position.lineId !== item.lineId || position.unit !== item.unit || compare(decimal(position.quantity), decimal(item.quantity)) !== 0)
      return planConflict("首接位置、批次或保管企业已变化，不能以起点未接余量办理重订");
    const [batch, original, storedMovement, initial, current] = await Promise.all([repository.get("batch", position.batchId), repository.operation(movement.operationId),
      repository.version("movement", movement.id, movement.revision), repository.version("position", position.id, 1), repository.version("position", position.id, position.revision)]);
    if (!batch || batch.projectId !== project.id || batch.tenantId !== order.tenantId || batch.originMovementId !== movement.id
      || batch.lineId !== position.lineId || batch.unit !== position.unit || batch.sources.length
      || !movement.measurement || JSON.stringify(storedMovement) !== JSON.stringify(movement) || JSON.stringify(current) !== JSON.stringify(position)
      || !initial || compare(decimal(initial.quantity), decimal(item.quantity)) !== 0
      || originPositionIdentity(initial) !== originPositionIdentity(position) || original.status !== "recorded") return planConflict("当前起点保管缺少完整的原首接、计量及位置历史");
    const { receipt } = original;
    if (receipt.action !== "receive_project_cargo" || receipt.operationId !== movement.operationId || receipt.tenantId !== order.tenantId
      || receipt.projectId !== project.id || receipt.enterpriseId !== order.enterpriseId || receipt.actorId !== movement.createdBy || receipt.records.length !== 3
      || !([{ kind: "movement", value: movement }, { kind: "batch", value: batch }, { kind: "position", value: initial }] as const).every(({ kind, value }) =>
        receipt.records.some(reference => reference.kind === kind && reference.id === value.id && reference.revision === value.revision && reference.state === value.state)))
      return planConflict("当前起点保管缺少准确的原首接操作收据");
    seenPositions.add(position.id); seenOperations.add(movement.operationId);
  }
  for (const load of closed.filter(value => value.movementType === "load")) {
    if (load.from.some(line => !seenPositions.has(line.positionId))) return planConflict("原装卸未回到本合同准确首接位置");
  }
  const emptied = new Set<string>();
  for (const load of closed.filter(value => value.movementType === "load")) for (const line of load.to) {
    const position = byId.get(line.positionId), initial = await repository.version("position", line.positionId, 1);
    if (!position || !initial || emptied.has(position.id) || compare(decimal(position.quantity), exact(0n)) !== 0
      || originPositionIdentity(initial) !== originPositionIdentity(position)
      || JSON.stringify(await repository.version("position", position.id, position.revision)) !== JSON.stringify(position))
      return planConflict("原卸回保管位置并未按原量清空，须先核实物及后续处置");
    emptied.add(position.id);
  }
  if (seenPositions.size + emptied.size !== positions.length) planConflict("有未核对的原保管位置，不能推定为未履行量");
}

export async function projectContractReleaseSourceIn(requests: TransportChangeRequests, context: ExceptionsContext, order: Order,
  agreement: TransportChangeAgreement, current: TransportChangeImpact) {
  const project = await requests.workflow.project(context, order), allocations = effectiveOrderAllocations(order);
  if (!agreement.noExternalCommitmentsEvidence) planConflict("项目解除重订须在双方原方案中明确本合同无外部已订资源的核查依据，未接观察不能视为没有占用");
  if (!project || current.projectId !== project.id || current.projectRevision !== project.revision || agreement.impact.projectId !== project.id
    || agreement.impact.projectRevision !== project.revision || current.activeCommitments || current.frozenPositions)
    return planConflict("原项目版本已变化或本合同有未决承诺，须先按原结果核对重订范围");
  const remaining = reduceOrderAllocationLines(allocations, agreement.obligations.map(line => {
    const actual = current.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit);
    if (!actual || compare(decimal(line.alreadyReceived), decimal(actual.received)) !== 0) planConflict("本次减量与原实收依据不一致");
    return { lineId: line.lineId, unit: line.unit, previousQuantity: line.currentContracted, quantity: line.remainingContracted, receivedQuantity: actual!.received };
  }));
  const issue = projectPartialReleaseIssue(order, remaining);
  if (issue) planConflict(issue);
  const share = await context.store.orders.get("share", order.shareId);
  if (!share || share.tenantId !== order.tenantId || share.state !== "accepted" || share.orderId !== order.id || share.acceptedQuoteId !== order.quoteId
    || share.projectScope?.projectId !== project.id) planConflict("原成交份额和项目合同关系不完整");
  const bills = await context.store.waybills.waybills({ orderId: order.id });
  if (bills.some(value => value.tenantId !== order.tenantId || value.orderId !== order.id || !["cancelled", "deleted"].includes(value.state)))
    planConflict("本合同仍有原运单，已装货物须先真实卸回并办理取消或其他处置");
  const capacities = (await Promise.all(bills.filter(value => !value.occurrences.length).map(value => context.store.waybills.capacities({ waybillId: value.id })))).flat();
  if (capacities.some(value => value.tenantId !== order.tenantId || value.state !== "released")) planConflict("本合同原运输占用尚未实际释放");
  const repository = context.store.transportPlans.projects, positions = await repository.records(project.id, "position"),
    movements = await repository.records(project.id, "movement"), reservations = await repository.records(project.id, "reservation"),
    holds = await repository.records(project.id, "hold"), promises = (transfer: ProjectTransferSnapshot | undefined) => Boolean(transfer
      && [transfer.source.orderId, transfer.receiver.orderId].includes(order.id));
  if ([...positions, ...movements, ...reservations, ...holds].some(value => value.tenantId !== order.tenantId || value.projectId !== project.id))
    planConflict("原项目数量及承诺来源范围不符");
  if (movements.some(value => promises(value.projectTransfer)) || reservations.some(value => value.contractId === order.id && value.state !== "released")
    || holds.some(value => value.state === "frozen" && (value.contractId === order.id || promises(value.projectTransfer))))
    planConflict("原合同已有上下段交接承诺或仍占用货物，须先核原处置结果");
  const ownPositions = positions.filter(value => value.contractId === order.id), ownMovements = movements.filter(value => value.contractId === order.id);
  const closed: ProjectMovement[] = [];
  for (const bill of bills.filter(value => value.occurrences.length)) closed.push(...await assertClosedOriginProjectWaybillIn(context, order, bill, ownMovements));
  if (ownPositions.length || ownMovements.length || current.cargo.some(line => compare(decimal(line.received), exact(0n)) > 0))
    await assertProjectOriginCustodyIn(context, order, project, ownPositions, ownMovements, closed);
  return ProjectContractReleaseSource.parse({ projectId: project.id, projectRevision: project.revision,
    sourceShareId: share!.id, sourceShareRevision: share!.revision });
}

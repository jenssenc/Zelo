/** 核未发运装载及真实卸回的原收据和项目移动；只读历史，不释放货物、容量或替代当前办理权限。 */
import { createHash } from "node:crypto";
import { compare, decimal } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import type { ProjectMovement } from "../transport-plans/project-contracts";
import { planConflict, sumQuantity } from "../transport-plans/rules";
import { LoadWaybill, TripOccurrence, type Waybill } from "./contracts";
import type { WaybillsStore } from "./ports";

type Context = { store: Pick<WaybillsStore, "waybills" | "transportPlans"> };
function fixedFields(value: Waybill) {
  const { revision: _revision, updatedBy: _by, updatedAt: _at, state: _state, tripId: _trip,
    cargoReservationIds: _reservations, custodyPositionIds: _custody, assignedAt: _assigned, acceptedBy: _acceptedBy,
    acceptedAt: _acceptedAt, loadedAt: _loaded, loadingMeasurements: _measurements, occurrences: _occurrences, evidence: _evidence, ...fixed } = value;
  return JSON.stringify(fixed);
}
async function originalIn(context: Context, order: Order, movement: ProjectMovement, action: "load" | "unload") {
  const { source } = movement, repository = context.store.waybills;
  if (!order.projectScope || movement.tenantId !== order.tenantId || movement.projectId !== order.projectScope.projectId
    || movement.contractId !== order.id || movement.actorEnterpriseId !== order.enterpriseId || movement.projectTransfer
    || movement.movementType !== action || source.kind !== "waybill" || !source.revision || source.revision < 2
    || JSON.stringify(await context.store.transportPlans.projects.version("movement", movement.id, 1)) !== JSON.stringify(movement))
    return planConflict("原装卸移动缺少本合同准确历史");
  const before = await repository.version("waybill", source.id, source.revision - 1), after = await repository.version("waybill", source.id, source.revision),
    observed = await repository.operation(movement.operationId), occurrence = after?.occurrences.at(-1);
  if (!before || !after || !occurrence || before.id !== source.id || after.id !== source.id || before.revision !== source.revision - 1
    || after.revision !== source.revision || after.tenantId !== order.tenantId || after.orderId !== order.id
    || after.enterpriseId !== order.enterpriseId || after.operatorEnterpriseId !== order.enterpriseId
    || after.projectExecution?.projectId !== order.projectScope.projectId || after.reverseExecution
    || before.state !== (action === "load" ? "planned" : "loaded") || after.state !== (action === "load" ? "loaded" : "draft")
    || !before.tripId || after.departedAt || after.arrivedAt || before.occurrences.some(value => !["load", "unload"].includes(value.action))
    || after.updatedBy !== movement.createdBy || movement.updatedBy !== movement.createdBy || Date.parse(movement.createdAt) > Date.parse(after.updatedAt)
    || occurrence.action !== action || occurrence.occurredAt !== movement.occurredAt || Date.parse(occurrence.recordedAt) > Date.parse(after.updatedAt)
    || after.evidence !== movement.evidence || fixedFields(before) !== fixedFields(after)
    || after.occurrences.length !== before.occurrences.length + 1
    || JSON.stringify(after.occurrences.slice(0, -1)) !== JSON.stringify(before.occurrences))
    return planConflict("原装卸缺少连续运单版本或已有实际发到");
  const { action: _action, recordedAt: _recorded, ...actual } = occurrence,
    common = { operationId: movement.operationId, expectedRevision: before.revision, evidence: after.evidence, occurrence: actual },
    command = action === "load" ? LoadWaybill.parse({ ...common, measurements: after.loadingMeasurements }) : TripOccurrence.parse(common),
    fingerprint = createHash("sha256").update(JSON.stringify([order.tenantId, after.updatedBy, "operator", order.enterpriseId,
      "waybills:execute", `${action}_waybill`, after.id, command])).digest("hex");
  if (observed.status !== "recorded" || observed.receipt.action !== `${action}_waybill` || observed.receipt.actorId !== after.updatedBy
    || observed.receipt.fingerprint !== fingerprint || observed.receipt.tenantId !== order.tenantId
    || observed.receipt.enterpriseId !== order.enterpriseId || observed.receipt.requesterUserId !== null
    || observed.receipt.records.filter(value => value.kind === "waybill").length !== 1
    || !observed.receipt.records.some(value => value.kind === "waybill" && value.id === after.id && value.revision === after.revision && value.state === after.state))
    return planConflict("原装卸操作收据、办理人或输入指纹缺失，不能据状态推定已卸回");
  if (action === "load" ? after.tripId !== before.tripId || after.loadedAt !== occurrence.occurredAt
    || JSON.stringify(after.cargoReservationIds) !== JSON.stringify(before.cargoReservationIds)
    || JSON.stringify(after.custodyPositionIds) !== JSON.stringify(movement.to.map(value => value.positionId))
    : after.tripId !== null || after.loadedAt !== null || after.cargoReservationIds.length || after.custodyPositionIds.length
      || after.loadingMeasurements.length || after.assignedAt !== null || after.acceptedBy !== null || after.acceptedAt !== null)
    return planConflict("原卸回结果尚未解除原运单货物分配");
  return { before, after, tripId: before.tripId };
}

/** 返回原装载趟次供原取消服务处理；historical只核已退还当时版本，后续他票使用同趟不改写原结果。 */
export async function assertUnloadedProjectCargoIn(context: Context, order: Order, movements: readonly ProjectMovement[], historical = false) {
  const loads = movements.filter(value => value.movementType === "load"), unloads = movements.filter(value => value.movementType === "unload"),
    result: { waybillId: string; tripId: string; loadId: string; unloadId: string }[] = [], latest = new Map<string, Waybill>();
  if (unloads.length !== loads.length || new Set([...loads, ...unloads].map(value => value.id)).size !== loads.length + unloads.length)
    return planConflict("原装载尚未逐次实际卸回或装卸历史重复");
  for (const load of loads) {
    const reverses = unloads.filter(value => value.reversedMovementId === load.id), unload = reverses[0];
    if (load.reversedMovementId || reverses.length !== 1 || !unload || unload.source.id !== load.source.id
      || JSON.stringify(unload.from) !== JSON.stringify(load.to) || JSON.stringify(unload.to) !== JSON.stringify(load.from)
      || Date.parse(unload.occurredAt) < Date.parse(load.occurredAt) || !load.from.length || !load.to.length
      || new Set(load.from.map(value => value.positionId)).size !== load.from.length
      || new Set(load.to.map(value => value.positionId)).size !== load.to.length)
      return planConflict("实际卸回未逐项反向对应唯一原装载");
    const loaded = await originalIn(context, order, load, "load"), unloaded = await originalIn(context, order, unload, "unload");
    if (JSON.stringify(loaded.after) !== JSON.stringify(unloaded.before) || loaded.tripId !== unloaded.tripId)
      return planConflict("原装载与卸回之间存在其他运单发生");
    for (const line of load.from) {
      const position = await context.store.transportPlans.projects.version("position", line.positionId, 1);
      if (!position || position.projectId !== load.projectId || position.contractId !== order.id || position.custodianEnterpriseId !== order.enterpriseId
        || position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit
        || position.location.kind !== "node" || position.sourceFlowId !== null || position.receivingFlowId
        || position.location.node.id !== loaded.before.sender.node?.id || position.location.node.version !== loaded.before.sender.node.version
        || compare(sumQuantity(load.from.filter(value => value.batchId === line.batchId && value.lineId === line.lineId && value.unit === line.unit), value => value.quantity),
          sumQuantity(load.to.filter(value => value.batchId === line.batchId && value.lineId === line.lineId && value.unit === line.unit), value => value.quantity)) !== 0)
        return planConflict("原装卸未闭合到本合同首接节点与同批货物");
    }
    for (const line of load.to) {
      const position = await context.store.transportPlans.projects.version("position", line.positionId, 1);
      if (!position || position.projectId !== load.projectId || position.contractId !== order.id || position.custodianEnterpriseId !== order.enterpriseId
        || position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit
        || position.location.kind !== "waybill" || position.location.waybillId !== loaded.after.id || position.location.phase !== "loaded"
        || position.sourceFlowId !== loaded.after.flowId || compare(decimal(position.quantity), decimal(line.quantity)) !== 0
        || !load.from.some(value => value.batchId === line.batchId && value.lineId === line.lineId && value.unit === line.unit))
        return planConflict("原装载保管位置与实际卸回货物不符");
    }
    if (!historical) {
      const current = await context.store.waybills.get("waybill", loaded.after.id);
      if (!current || current.tenantId !== order.tenantId || current.orderId !== order.id || current.operatorEnterpriseId !== order.enterpriseId
        || !["draft", "cancelled"].includes(current.state) || current.tripId || current.loadedAt || current.departedAt || current.arrivedAt
        || current.cargoReservationIds.length || current.custodyPositionIds.length
        || current.occurrences.some(value => !["load", "unload"].includes(value.action)))
        return planConflict("卸回运单已再次分派、装载或发到，须先核当前实际责任");
    }
    if (!latest.has(unloaded.after.id) || latest.get(unloaded.after.id)!.revision < unloaded.after.revision) latest.set(unloaded.after.id, unloaded.after);
    result.push({ waybillId: loaded.after.id, tripId: loaded.tripId, loadId: load.id, unloadId: unload.id });
  }
  for (const [id, last] of latest) {
    if (last.occurrences.length !== 2 * result.filter(value => value.waybillId === id).length
      || last.occurrences.some((value, index) => value.action !== (index % 2 === 0 ? "load" : "unload")))
      return planConflict("原运单存在未由准确货物移动和收据覆盖的装卸历史");
    if (!historical && JSON.stringify((await context.store.waybills.get("waybill", id))?.occurrences) !== JSON.stringify(last.occurrences))
      return planConflict("当前运单发生与原完整卸回历史不一致");
  }
  return result;
}

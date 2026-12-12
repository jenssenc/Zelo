/** 从原货物移动图取得箱内货物当前位置，禁止将原位置变零当作箱已空；不重建库存账。 */
import { add, compare, decimal, exact } from "../../billing/decimal";
import type { CargoMovement, CargoPosition } from "../../transport-plans/contracts";
import { planConflict } from "../../transport-plans/rules";
import type { ContainerBinding } from "../container-contracts";
import type { ContainersContext } from "./ports";

export function cargoDescendants(positionId: string, lineId: string, movements: readonly CargoMovement[], from?: string): Set<string> {
  const related = new Set([positionId]); let changed = true;
  while (changed) {
    changed = false;
    for (const movement of movements) if ((!from || Date.parse(movement.occurredAt) >= Date.parse(from)) && movement.from.some(value => value.lineId === lineId && related.has(value.positionId))) {
      // 原实装、卸回、交接保持逐行from/to；同货物行分在多个箱时不能扩散到另一箱。
      const paired = ["load", "unload", "handover", "deliver", "reverse_delivery", "return", "loss"].includes(movement.movementType)
        && movement.from.length === movement.to.length && movement.from.every((source, index) => {
          const target = movement.to[index]; return source.lineId === target.lineId && source.unit === target.unit && compare(decimal(source.quantity), decimal(target.quantity)) === 0;
        });
      const targets = paired ? movement.to.filter((_value, index) => movement.from[index].lineId === lineId && related.has(movement.from[index].positionId)) : movement.to;
      for (const value of targets) if (value.lineId === lineId && !related.has(value.positionId)) { related.add(value.positionId); changed = true; }
    }
  }
  return related;
}
export async function bindingCargo(context: ContainersContext, binding: ContainerBinding) {
  const positions = await context.store.transportPlans.records(binding.orderId, "position"), movements = await context.store.transportPlans.records(binding.orderId, "movement");
  if ([...positions, ...movements].some(value => value.tenantId !== binding.tenantId || value.enterpriseId !== binding.enterpriseId || value.orderId !== binding.orderId)) planConflict("原箱内货物账范围不符");
  return binding.cargo.map(line => {
    const related = cargoDescendants(line.positionId, line.lineId, movements, binding.packedAt), present = positions.filter(value => related.has(value.id) && value.unit === line.unit && compare(decimal(value.quantity), exact(0n)) > 0);
    if (compare(present.reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n)), decimal(line.quantity)) !== 0) planConflict("箱内原货物位置量不符；混入其他批次或缺失须先核清，不能视为空箱");
    return { line, related, present };
  });
}
export function atNode(positions: readonly CargoPosition[], node: { id: string; version: number }) {
  return positions.length > 0 && positions.every(value => value.location.kind === "node" && value.location.node.id === node.id && value.location.node.version === node.version);
}
/** 箱主及最初装箱方都不自动获得交接后的货物处置权，当前作业方沿真实接收/运单保管取得。 */
export async function bindingCustodians(context: ContainersContext, binding: ContainerBinding): Promise<Set<string>> {
  const cargo = await bindingCargo(context, binding), handovers = await context.store.handovers.records(binding.orderId, "handover"),
    movements = await context.store.transportPlans.records(binding.orderId, "movement"), result = new Set<string>();
  for (const fact of cargo) for (const position of fact.present) {
    if (position.location.kind === "waybill") {
      const bill = await context.store.waybills.get("waybill", position.location.waybillId);
      if (!bill || bill.tenantId !== binding.tenantId || bill.orderId !== binding.orderId) planConflict("原箱货保管运单关系不符");
      result.add(bill.operatorEnterpriseId);
    } else if (position.location.kind === "node") {
      const node = position.location.node, origins = handovers.filter(value => ["confirmed", "correction_requested"].includes(value.state) && value.node.id === node.id && value.node.version === node.version
        && value.destinationPositionIds.some(id => cargoDescendants(id, position.lineId, movements.filter(move => move.movementType === "restructure")).has(position.id)));
      if (origins.length) origins.forEach(value => result.add(value.receiverEnterpriseId)); else result.add(binding.operatorEnterpriseId);
    } else planConflict("原箱货已交付、退回或损失，须沿原处置核清装拆关系");
  }
  return result;
}
export async function currentSeal(context: ContainersContext, containerId: string, at?: string) {
  const rows = await context.store.containers.seals(containerId);
  const relevant = rows.filter(value => !at || Date.parse(value.occurredAt) <= Date.parse(at));
  return relevant.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id))[0] ?? null;
}

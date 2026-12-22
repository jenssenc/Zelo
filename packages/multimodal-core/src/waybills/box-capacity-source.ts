/** 从已预留实存和原装箱谱系核出实体箱及其TEU。不创建装箱、保管或箱使用授权。 */
import { compare, decimal } from "../billing/decimal";
import { atNode, bindingCargo } from "../handovers/containers/facts";
import type { ContainersContext } from "../handovers/containers/ports";
import { planConflict, positive, sumQuantity } from "../transport-plans/rules";
import type { TransportReference } from "../transport-resources/contracts";
import type { Trip, Waybill } from "./contracts";
import type { WaybillsContext } from "./ports";

export type BoxCapacitySource = { container: TransportReference; quantity: string };
export const sameCapacityReference = (a: TransportReference, b: TransportReference) => a.id === b.id && a.version === b.version;

/** 给当前承运人的草稿配载页提供本单原箱最小计量。预留和全部同箱货物仍在原写入时复核。 */
export async function boxCapacityDraftOptionsIn(context: WaybillsContext, bill: Waybill) {
  const containers = context.store.containers, declared = new Set(bill.cargo.flatMap(line => line.containerIds));
  if (!declared.size || !containers || bill.projectExecution || bill.reverseExecution || bill.railwayService === "bulk_request") return undefined;
  const bindings = (await containers.bindings({ orderId: bill.orderId })).filter(row => row.state === "packed" && row.tenantId === bill.tenantId
    && row.orderId === bill.orderId && row.enterpriseId === bill.enterpriseId && declared.has(row.containerId));
  const rows = [];
  for (const id of [...declared].sort()) {
    const lines = bill.cargo.filter(line => line.containerIds.includes(id)), own = bindings.filter(row => row.containerId === id);
    if (lines.some(line => !own.some(row => row.cargo.some(cargo => cargo.lineId === line.lineId && cargo.unit === line.unit)))) continue;
    const box = await containers.get("container", id);
    if (!box || box.id !== id || box.tenantId !== bill.tenantId || box.state !== "active" || box.source.confirmation !== "confirmed" || !box.source.confirmedAt
      || compare(decimal(box.teu), decimal("0")) <= 0 || own.some(row => row.containerRevision !== box.revision || row.containerType !== box.containerType)
      || lines.some(line => line.containerType !== box.containerType)) continue;
    rows.push({ container: { id, version: box.revision }, label: `${box.registry} ${box.identifier} · ${box.containerType}`, teu: box.teu });
  }
  return rows;
}

export async function boxCapacitySourcesIn(context: WaybillsContext, waybill: Waybill, trip: Trip, at: string): Promise<BoxCapacitySource[]> {
  const containers = context.store.containers;
  if (!containers || waybill.projectExecution || waybill.reverseExecution || waybill.railwayService === "bulk_request")
    return planConflict("当前执行依据尚无原箱货保管来源，不能预留TEU箱位");
  if (waybill.tenantId !== context.access.tenantId || trip.tenantId !== waybill.tenantId || trip.enterpriseId !== waybill.operatorEnterpriseId)
    return planConflict("原箱位、运单和趟次范围不符");
  const declared = new Set(waybill.cargo.flatMap(line => line.containerIds));
  if (!declared.size) return planConflict("TEU须引用本次已预留货物的真实原箱");
  const reservationCache = new Map<string, ReturnType<typeof reservationsIn>>();
  function reservationsIn(orderId: string) { return context.store.transportPlans.records(orderId, "reservation"); }
  const holdsFor = (orderId: string) => {
    let pending = reservationCache.get(orderId);
    if (!pending) { pending = reservationsIn(orderId); reservationCache.set(orderId, pending); }
    return pending;
  };
  const selected = (await holdsFor(waybill.orderId)).filter(value => value.waybillId === waybill.id && value.state === "reserved");
  if (!selected.length || (waybill.state === "planned" && (selected.length !== waybill.cargoReservationIds.length
    || selected.some(value => !waybill.cargoReservationIds.includes(value.id))))) planConflict("箱位计算缺少本运单准确货物预留");
  const own = (await containers.bindings({ orderId: waybill.orderId })).filter(value => value.state === "packed");
  const facts = new Map<string, ReturnType<typeof bindingCargo>>();
  const readCargo = (binding: Parameters<typeof bindingCargo>[1]) => {
    // 原谱系只读当前同Native的计划仓储；此处不使用箱货接口权限或另开执行器。
    let pending = facts.get(binding.id);
    if (!pending) { pending = bindingCargo(context as ContainersContext, binding); facts.set(binding.id, pending); }
    return pending;
  };
  const matched = new Map<string, string>();
  for (const binding of own) {
    if (binding.tenantId !== waybill.tenantId || binding.orderId !== waybill.orderId || binding.enterpriseId !== waybill.enterpriseId)
      planConflict("原装箱关系不属于本合同");
    for (const fact of await readCargo(binding)) for (const position of fact.present) {
      if (!selected.some(value => value.positionId === position.id)) continue;
      if (!atNode([position], trip.from) || matched.has(position.id)) planConflict("同一领用位置须明确属于唯一原箱及本趟装货节点");
      matched.set(position.id, binding.containerId);
    }
  }
  for (const line of waybill.cargo) {
    const held = selected.filter(value => value.lineId === line.lineId && value.unit === line.unit), ids = new Set(held.flatMap(value => {
      const id = matched.get(value.positionId); return id ? [id] : [];
    }));
    if (compare(sumQuantity(held, value => value.quantity), decimal(line.quantity)) !== 0 || ids.size !== line.containerIds.length
      || line.containerIds.some(id => !ids.has(id)) || (ids.size > 0 && held.some(value => !matched.has(value.positionId))))
      planConflict("运单货物行、已预留实存与原装箱须逐项相符，不能把散货并入同一有箱行");
  }
  if (selected.some(row => !waybill.cargo.some(line => line.lineId === row.lineId && line.unit === row.unit))) planConflict("箱位计算包含本运单之外的货物预留");

  const sources: BoxCapacitySource[] = [];
  for (const id of [...declared].sort()) {
    const box = await containers.get("container", id), bindings = (await containers.bindings({ containerId: id })).filter(value => value.state === "packed");
    if (!box || box.id !== id || box.tenantId !== waybill.tenantId || box.state !== "active" || box.source.confirmation !== "confirmed" || !box.source.confirmedAt
      || Date.parse(box.availableFrom) > Date.parse(trip.loadFrom) || Date.parse(box.availableUntil) < Date.parse(trip.releaseUntil)
      || !bindings.length || !bindings.some(value => value.orderId === waybill.orderId)
      || waybill.cargo.some(line => line.containerIds.includes(id) && line.containerType !== box.containerType))
      return planConflict("原箱型、确认来源或有效使用时段不支持本次箱位预留");
    positive(box.teu, "TEU");
    for (const binding of bindings) {
      if (binding.tenantId !== waybill.tenantId || binding.containerId !== box.id || binding.containerRevision !== box.revision
        || binding.containerType !== box.containerType || Date.parse(binding.packedAt) > Date.parse(at)) planConflict("原箱身份或装箱区间已变化");
      const held = await holdsFor(binding.orderId);
      const assertCoLoad = async (otherId: string, lineId: string, loaded: boolean) => {
        const other = await context.store.waybills.get("waybill", otherId);
        if (!other || other.tenantId !== waybill.tenantId || other.tripId !== trip.id || other.operatorEnterpriseId !== trip.enterpriseId
          || other.orderId !== binding.orderId || other.state !== (loaded ? "loaded" : "planned")
          || !other.cargo.some(line => line.lineId === lineId && line.containerIds.includes(id)))
          planConflict("同一原箱已有其他趟次或不相符的真实运输占用");
      };
      for (const fact of await readCargo(binding)) for (const position of fact.present) {
        if (position.location.kind === "waybill") await assertCoLoad(position.location.waybillId, position.lineId, true);
        else {
          if (!atNode([position], trip.from)) planConflict("原箱内仍有货物不在本趟装货节点");
          for (const row of held.filter(value => value.positionId === position.id && value.state === "reserved" && value.waybillId && value.waybillId !== waybill.id))
            await assertCoLoad(row.waybillId!, position.lineId, false);
        }
      }
    }
    sources.push({ container: { id: box.id, version: box.revision }, quantity: box.teu });
  }
  return sources;
}

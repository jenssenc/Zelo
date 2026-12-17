/** 末段完整原箱沿原装箱、封志、运单保管和本人签收核定；签收不写开箱、还箱或新的计量账。 */
import { compare, decimal, exact } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import type { CargoPosition } from "../transport-plans/contracts";
import { planConflict, positive, sumQuantity, validateMeasurement } from "../transport-plans/rules";
import type { Waybill } from "../waybills/contracts";
import { cargoDescendants } from "../handovers/containers/facts";
import type { WholeBoxObservation } from "../handovers/whole-box-contracts";
import type { Container } from "../handovers/container-contracts";
import { DeliveryBoxTransfer, type Delivery, type DeliveryBoxOption } from "./contracts";
import type { ExceptionsContext } from "./ports";

type AvailableBox = { box: Container; lines: DeliveryBoxOption["lines"]; bindings: Array<{ id: string; version: number }> };
type PositionBasis = Pick<CargoPosition, "id" | "revision" | "quantity" | "location">;
type Scope = { packed: Set<string>; choices: AvailableBox[] };
const identity = (row: { registry: string; identifier: string }) => `${row.registry}:${row.identifier}`;
const ref = (row: { id: string; revision: number }) => ({ id: row.id, version: row.revision });

export async function deliveryBoxScopeIn(context: ExceptionsContext, order: Order, waybill: Waybill): Promise<Scope> {
  const packed = new Set<string>(), choices: AvailableBox[] = [], declared = waybill.cargo.some(row => row.containerIds.length || row.containerType || row.unit === "container"),
    containers = context.store.containers;
  if (order.projectScope || waybill.projectExecution) {
    if (declared) planConflict("项目最终整箱签收须沿项目原箱货权威办理");
    return { packed, choices };
  }
  if (!containers) {
    if (declared || waybill.directLoad?.wholeBoxes) planConflict("本批缺原箱货仓储，无法核对实际箱内清单");
    return { packed, choices };
  }
  const own = (await containers.bindings({ orderId: order.id })).filter(row => row.state === "packed");
  if (!own.length) return { packed, choices };
  const positions = await context.store.transportPlans.records(order.id, "position"), movements = await context.store.transportPlans.records(order.id, "movement"),
    indexed = new Map(own.map(row => [row.id, row])), facts = new Map<string, CargoPosition[]>();
  if ([...positions, ...movements].some(row => row.tenantId !== order.tenantId || row.orderId !== order.id || row.enterpriseId !== order.enterpriseId))
    return planConflict("原在箱货物与本合同数量账范围不符");
  for (const binding of own) {
    if (binding.tenantId !== order.tenantId || binding.orderId !== order.id || binding.enterpriseId !== order.enterpriseId)
      return planConflict("本批原装箱清单不属于签收合同");
    const cargo = binding.cargo.flatMap(line => {
      const related = cargoDescendants(line.positionId, line.lineId, movements, binding.packedAt), present = positions.filter(row => related.has(row.id)
        && row.unit === line.unit && compare(decimal(row.quantity), exact(0n)) > 0);
      if (compare(sumQuantity(present, row => row.quantity), decimal(line.quantity)) !== 0)
        return planConflict("原在箱清单量与当前实物位置不符");
      return present;
    });
    facts.set(binding.id, cargo);
    for (const position of cargo) if (position.location.kind === "waybill"
      && position.location.waybillId === waybill.id && position.location.phase === "arrived") {
      if (packed.has(position.id)) return planConflict("本批同一保管位置存在重复装箱关系");
      packed.add(position.id);
    }
  }
  if (!packed.size || !containers.get || !containers.seals) return { packed, choices };
  for (const id of [...new Set(own.filter(row => facts.get(row.id)?.some(position => packed.has(position.id))).map(row => row.containerId))].sort()) {
    const box = await containers.get("container", id), all = (await containers.bindings({ containerId: id })).filter(row => row.state === "packed");
    if (!box || box.id !== id || box.tenantId !== order.tenantId || box.state !== "active" || box.source.confirmation !== "confirmed" || !box.source.confirmedAt
      || !all.length || all.some(row => row.orderId !== order.id || row.tenantId !== order.tenantId || row.enterpriseId !== order.enterpriseId || row.containerId !== id
        || row.containerRevision !== box.revision || row.containerType !== box.containerType || identity(row) !== identity(box)
        || indexed.get(row.id)?.revision !== row.revision)) continue;
    const positions = all.flatMap(binding => facts.get(binding.id)!);
    if (!positions.length || positions.length > 100 || new Set(positions.map(row => row.id)).size !== positions.length
      || positions.some(row => !packed.has(row.id) || row.location.kind !== "waybill" || row.location.waybillId !== waybill.id || row.location.phase !== "arrived"
        || !waybill.custodyPositionIds.includes(row.id) || !waybill.cargo.some(line => line.lineId === row.lineId && line.unit === row.unit
          && line.containerType === box.containerType && line.containerIds.includes(id)))) continue;
    choices.push({ box, lines: positions.map(row => ({ positionId: row.id, expectedRevision: row.revision, quantity: row.quantity }))
      .sort((left, right) => left.positionId.localeCompare(right.positionId)), bindings: all.map(ref).sort((left, right) => left.id.localeCompare(right.id)) });
  }
  return { packed, choices };
}

export function deliveryBoxOption({ box, lines }: AvailableBox): DeliveryBoxOption {
  return { registry: box.registry, identifier: box.identifier, container: ref(box), containerType: box.containerType, lines };
}

function observedAt(value: WholeBoxObservation, at: string, now: Date) {
  if (value.exterior !== "intact") planConflict("箱体有外观异议时须先登记实际货况和处置，不能签为完好整箱");
  if (value.measurement) {
    validateMeasurement(value.measurement, at, now);
    if (Date.parse(value.measurement.measuredAt) > Date.parse(at)) planConflict("原整箱计量不能晚于本次实际核对");
  }
}

async function sealAtIn(context: ExceptionsContext, id: string, at: string) {
  const containers = context.store.containers;
  if (!containers?.seals) return planConflict("原箱封历史读取尚未接通");
  const seals = await containers.seals(id);
  return seals.filter(value => Date.parse(value.occurredAt) <= Date.parse(at))
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id))[0] ?? null;
}

export async function prepareSealedDeliveryIn(context: ExceptionsContext, scope: Scope, observations: readonly WholeBoxObservation[], at: string, now: Date) {
  const keyed = new Map(observations.map(value => [identity(value), value]));
  const boxes = scope.choices.filter(({ box }) => keyed.has(identity(box)));
  if (!boxes.length || boxes.length !== keyed.size || keyed.size !== observations.length)
    return planConflict("须逐一选择本批同合同、同运单的完整真实原箱，不能按一票部分签收同箱货物");
  const lines = boxes.flatMap(value => value.lines);
  if (lines.length > 100 || new Set(lines.map(value => value.positionId)).size !== lines.length) planConflict("本批箱内原货物行过多或重复，不能作为本次签收");
  const transfer = [];
  const containers = context.store.containers;
  if (!containers?.seals) return planConflict("原箱封历史读取尚未接通");
  for (const { box, lines, bindings } of boxes) {
    const seen = keyed.get(identity(box))!;
    observedAt(seen, at, now); positive(box.teu, "TEU");
    const seal = await sealAtIn(context, box.id, at), active = (await containers.bindings({ containerId: box.id })).filter(row => row.state === "packed");
    if (active.some(row => Date.parse(row.packedAt) > Date.parse(at)) || seal && (seal.tenantId !== box.tenantId || seal.containerId !== box.id)
      || !seal && active.some(row => row.sealAtPacking !== null) || seen.seal !== (seal?.seal ?? null)) planConflict("现场所见箱封或装箱时间与原记录不符");
    transfer.push({ container: ref(box), containerType: box.containerType, teu: box.teu, sealReference: seal ? ref(seal) : null,
      bindings, positionIds: lines.map(row => row.positionId), sent: seen, received: null });
  }
  return { lines, transfer: DeliveryBoxTransfer.parse({ basis: "unopened_manifest", boxes: transfer }) };
}

export async function receiveSealedDeliveryIn(context: ExceptionsContext, order: Order, waybill: Waybill, previous: Delivery,
  observations: readonly WholeBoxObservation[] | undefined, at: string, now: Date) {
  if (!previous.wholeBoxTransfer) {
    if (observations) planConflict("本批没有原整箱交出，不能补写整箱签收");
    return;
  }
  if (!observations) return planConflict("整箱须由获权收货人独立核对箱号、封志及外观");
  const original = previous.wholeBoxTransfer, scope = await deliveryBoxScopeIn(context, order, waybill),
    found = await prepareSealedDeliveryIn(context, scope, original.boxes.map(box => box.sent), previous.occurredAt, now);
  if (JSON.stringify(found.transfer) !== JSON.stringify(original)) return planConflict("原箱号、装箱清单、保管位置或交出封志已变化");
  const seen = new Map(observations.map(value => [identity(value), value]));
  if (seen.size !== original.boxes.length || seen.size !== observations.length) return planConflict("须核对本次待签全部原箱，不能遗漏或重复");
  const boxes = [];
  for (const box of original.boxes) {
    const received = seen.get(identity(box.sent)), seal = await sealAtIn(context, box.container.id, at);
    if (!received || received.seal !== box.sent.seal || received.seal !== (seal?.seal ?? null)
      || JSON.stringify(box.sealReference) !== JSON.stringify(seal ? ref(seal) : null)) return planConflict("本次独立核验的封志不同或原箱封已经变更");
    observedAt(received, at, now); boxes.push({ ...box, received });
  }
  return DeliveryBoxTransfer.parse({ ...original, boxes });
}

export function assertCompleteSealedReceipt(delivery: Delivery, position: PositionBasis, actual: Delivery["actual"][number], quantity: string) {
  const box = delivery.wholeBoxTransfer?.boxes.find(value => value.positionIds.includes(position.id));
  if (!box?.received || actual.measurement !== null || compare(decimal(actual.delivered), decimal(quantity)) !== 0
    || compare(decimal(position.quantity), decimal(quantity)) !== 0
    || [actual.refused, actual.shortage, actual.damagedDelivered].some(value => compare(decimal(value), decimal("0")) !== 0))
    planConflict("未开箱签收须确认全部原箱清单量；不能填写箱内逐件实测、部分实收或推测差异");
}

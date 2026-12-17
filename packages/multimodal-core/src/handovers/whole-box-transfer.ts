/** 同一物理箱的全部在箱位置须一次交接；保管仍由原交接移动记账，不写装箱、换封或首接。 */
import { compare, decimal } from "../billing/decimal";
import type { CargoMeasurement, CargoPosition } from "../transport-plans/contracts";
import { planConflict, positive, validateMeasurement } from "../transport-plans/rules";
import type { Waybill } from "../waybills/contracts";
import type { Handover, HandoverAcceptedLine, HandoverLine } from "./contracts";
import { bindingCargo, currentSeal } from "./containers/facts";
import type { ContainersContext } from "./containers/ports";
import type { HandoversContext } from "./ports";
import { sameSharedBoxArrival, WholeBoxTransfer, wholeBoxManifestMeasurement, type WholeBoxObservation } from "./whole-box-contracts";

type Position = Pick<CargoPosition, "id" | "lineId" | "unit" | "quantity" | "location">;
const identity = (value: Pick<WholeBoxObservation, "registry" | "identifier">) => `${value.registry}:${value.identifier}`;
const ref = (value: { id: string; revision: number }) => ({ id: value.id, version: value.revision });
const hasMeasure = (value: CargoMeasurement) => [value.gross, value.tare, value.net, value.volumeM3].some(amount => amount !== null);
export const isWholeBoxLine = (handover: Handover, positionId: string) => handover.wholeBoxTransfer?.boxes.some(box => box.positionIds.includes(positionId)) ?? false;

export function assertManifestLine(measurement: CargoMeasurement, at: string, now: Date) {
  if (hasMeasure(measurement) || Date.parse(measurement.measuredAt) > Date.parse(at))
    planConflict("整箱按封志、外观和原装箱清单交接；箱内未逐件核验，不能填写货物行实测值");
  validateMeasurement(measurement, at, now);
}

function checkObservation(observation: WholeBoxObservation, at: string, now: Date) {
  if (observation.measurement) {
    validateMeasurement(observation.measurement, at, now);
    if (Date.parse(observation.measurement.measuredAt) > Date.parse(at)) planConflict("实测整箱的时间不能晚于本次交接");
  }
}

/** 同箱储位只按同一实际到达趟次合计；其他票的装箱行不进入本票交接或准备结果。 */
export async function sharedBoxArrivalIn(context: HandoversContext, waybill: Waybill, containerId: string) {
  const containers = context.store.containers, tenantId = context.access.tenantId;
  if (!containers?.get || !containers.seals || waybill.projectExecution || waybill.reverseExecution || !waybill.tripId || !waybill.receiver.node)
    return planConflict("缺少同一到达趟次和真实装箱的共同储位依据");
  const box = await containers.get("container", containerId), trip = await context.store.waybills.get("trip", waybill.tripId);
  if (!box || box.id !== containerId || box.tenantId !== tenantId || box.state !== "active" || box.source.confirmation !== "confirmed" || !box.source.confirmedAt
    || !trip || trip.id !== waybill.tripId || trip.tenantId !== tenantId || trip.state !== "arrived" || !trip.actualArrivalAt
    || trip.enterpriseId !== waybill.operatorEnterpriseId || trip.to.id !== waybill.receiver.node.id || trip.to.version !== waybill.receiver.node.version)
    return planConflict("共同储位须沿已确认原箱和实际到达同一节点的原趟次");
  positive(box.teu, "TEU");
  const source = new Map<string, Waybill>(), positions = new Map<string, Set<string>>(), seen = new Set<string>();
  for (const binding of (await containers.bindings({ containerId })).filter(row => row.state === "packed")) {
    if (binding.tenantId !== tenantId || binding.containerId !== box.id || binding.containerRevision !== box.revision || binding.containerType !== box.containerType
      || identity(binding) !== identity(box) || Date.parse(binding.packedAt) > Date.parse(trip.actualArrivalAt)) return planConflict("共同储位的原有效装箱关系已变化");
    for (const { present } of await bindingCargo(context as ContainersContext, binding)) for (const position of present) {
      if (seen.has(position.id) || position.location.kind !== "waybill" || position.location.phase !== "arrived") return planConflict("整箱须完整到达同一趟次，不能只接收部分在箱货物");
      const id = position.location.waybillId, bill = source.get(id) ?? await context.store.waybills.get("waybill", id);
      if (!bill || bill.id !== id || bill.tenantId !== tenantId || bill.orderId !== binding.orderId || bill.enterpriseId !== binding.enterpriseId
        || bill.operatorEnterpriseId !== trip.enterpriseId || bill.tripId !== trip.id || bill.state !== "arrived" || bill.arrivedAt !== trip.actualArrivalAt
        || bill.projectExecution || bill.reverseExecution || bill.receiver.node?.id !== trip.to.id || bill.receiver.node.version !== trip.to.version
        || !bill.custodyPositionIds.includes(position.id) || !bill.cargo.some(row => row.lineId === position.lineId && row.unit === position.unit
          && row.containerType === box.containerType && row.containerIds.includes(box.id))) return planConflict("整箱各票须处于原同趟同节点的实到保管");
      source.set(id, bill); seen.add(position.id);
      const group = positions.get(id) ?? new Set<string>(); group.add(position.id); positions.set(id, group);
    }
  }
  if (!positions.has(waybill.id) || positions.size < 2 || positions.size > 50) return planConflict("共同储位需要两至五十张完整关联的已到达运单");
  return { arrival: { container: ref(box), tripId: trip.id }, positions, teu: box.teu };
}

/** 交出页按现场所见的物理箱号准备全量原位置；业务核对仍由下面的同源校验完成。 */
export async function prepareWholeBoxLinesIn(context: HandoversContext, waybill: Waybill, observations: readonly WholeBoxObservation[], at: string): Promise<HandoverLine[]> {
  const containers = context.store.containers;
  if (!containers || waybill.projectExecution || waybill.reverseExecution) return planConflict("当前执行依据尚无完整原箱货保管来源");
  const seen = new Map(observations.map(row => [identity(row), row])), matches = new Set<string>(), lines: HandoverLine[] = [];
  for (const binding of (await containers.bindings({ orderId: waybill.orderId })).filter(row => row.state === "packed")) {
    const key = identity(binding), observation = seen.get(key);
    if (!observation) continue;
    const facts = await bindingCargo(context as ContainersContext, binding);
    for (const { present } of facts) for (const position of present) if (position.location.kind === "waybill" && position.location.waybillId === waybill.id && position.location.phase === "arrived") {
      lines.push({ positionId: position.id, expectedRevision: position.revision, quantity: position.quantity, condition: observation.exterior,
        containerMarks: [], measurement: wholeBoxManifestMeasurement(at, observation.evidence), evidence: observation.evidence });
      matches.add(key);
    }
  }
  if (seen.size !== observations.length || matches.size !== seen.size || !lines.length || lines.length > 100)
    planConflict("本次现场所见箱号须逐箱对应本运单原到达保管和完整装箱清单");
  return lines;
}

/** 用原运单和真实装箱谱系识别未拆箱货，包括交出方没有填写箱号的情形。 */
export async function wholeBoxSourceIn(context: HandoversContext, waybill: Waybill, value: Handover,
  positions: readonly Position[], observations: readonly WholeBoxObservation[] | undefined, now: Date): Promise<WholeBoxTransfer | undefined> {
  const selected = new Map(value.lines.map(line => [line.positionId, line])), boxesForLines = new Map<string, string>();
  const sharedArrival = value.stationStayId ? (await context.store.handovers.get("stay", value.stationStayId))?.sharedBox : undefined;
  const hinted = positions.some(position => selected.has(position.id) && waybill.cargo.some(line => line.lineId === position.lineId && line.unit === position.unit
    && (line.containerIds.length || line.containerType || line.unit === "container")));
  if (value.projectTransfer || value.reverseTransfer || waybill.projectExecution || waybill.reverseExecution) {
    if (hinted || observations?.length || value.wholeBoxTransfer || sharedArrival) planConflict("此执行依据的整箱保管参加者尚未接通，不能用散货交接替代");
    return;
  }
  const containers = context.store.containers;
  if (!containers) return planConflict("缺少原箱货来源，不能核对本次实物交接");
  const physical = context as ContainersContext;
  const byBinding = new Map<string, ReturnType<typeof bindingCargo>>();
  const read = (binding: Parameters<typeof bindingCargo>[1]) => {
    let pending = byBinding.get(binding.id);
    if (!pending) { pending = bindingCargo(physical, binding); byBinding.set(binding.id, pending); }
    return pending;
  };
  for (const binding of (await containers.bindings({ orderId: value.orderId })).filter(row => row.state === "packed")) {
    if (binding.tenantId !== value.tenantId || binding.orderId !== value.orderId || binding.enterpriseId !== value.enterpriseId)
      planConflict("原装箱区间不属于本合同");
    for (const { present } of await read(binding)) for (const position of present) if (selected.has(position.id)) {
      if (boxesForLines.has(position.id)) planConflict("同一货物位置出现重复原箱关系");
      boxesForLines.set(position.id, binding.containerId);
    }
  }
  if (!boxesForLines.size) {
    if (hinted || observations?.length || value.wholeBoxTransfer || sharedArrival || value.directTarget) planConflict("未取得本次交出货物的真实原箱关系");
    return;
  }
  if (!observations?.length || boxesForLines.size !== value.lines.length || selected.size !== value.lines.length)
    return planConflict("在箱货物须按完整原箱交接；请登记箱号、封志和外观，散货另行交出");
  if (value.receiverPartyId !== null || (!value.stationStayId && !value.directTarget) || !containers.get || !containers.seals)
    return planConflict("整箱需要获权接收方在线双签、实际交接去向和原箱封事实");
  const keyed = new Map(observations.map(observation => [identity(observation), observation]));
  const ids = [...new Set(boxesForLines.values())].sort();
  if (ids.length !== keyed.size || keyed.size !== observations.length) planConflict("每只真实原箱须有且只有一份所见箱封记录");
  if (sharedArrival && (ids.length !== 1 || ids[0] !== sharedArrival.container.id || waybill.tripId !== sharedArrival.tripId))
    planConflict("共同储位只能交出该趟同一原箱，不能混入其他整箱或散货");
  const boxes: WholeBoxTransfer["boxes"] = [];
  for (const id of ids) {
    const box = await containers.get("container", id);
    if (!box || box.id !== id || box.tenantId !== value.tenantId || box.state !== "active" || box.source.confirmation !== "confirmed" || !box.source.confirmedAt)
      return planConflict("原箱身份、版本或确认来源不可用");
    const seen = keyed.get(identity(box));
    if (!seen) return planConflict("现场箱号与本次原装箱清单不符");
    checkObservation(seen, value.occurredAt, now); positive(box.teu, "TEU");
    const bindings = (await containers.bindings({ containerId: id })).filter(row => row.state === "packed");
    if (!bindings.length || bindings.some(row => row.tenantId !== value.tenantId || row.containerId !== id || row.containerRevision !== box.revision
      || row.containerType !== box.containerType || row.registry !== box.registry || row.identifier !== box.identifier || Date.parse(row.packedAt) > Date.parse(value.occurredAt)))
      planConflict("原箱型、编号或有效装箱区间与本次办理不符");
    const seal = await currentSeal(physical, id, value.occurredAt);
    if (seal && (seal.tenantId !== value.tenantId || seal.containerId !== id) || !seal && bindings.some(binding => binding.sealAtPacking !== null)
      || seen.seal !== (seal?.seal ?? null)) planConflict("现场所见封志与原封志历史不符，须先沿原动作核实差异");
    if (sharedArrival && !sameSharedBoxArrival(sharedArrival, { container: ref(box), tripId: sharedArrival.tripId }))
      planConflict("共同储位的原箱版本已变化");
    const all = new Set<string>(), represented = new Map<string, { id: string; version: number }>();
    for (const binding of bindings) {
      if (sharedArrival && binding.orderId !== value.orderId) continue;
      if (binding.orderId !== value.orderId || binding.enterpriseId !== value.enterpriseId)
        planConflict("同箱还有其他票货物，须沿完整物理箱一次共同确认，不能单票拆分保管");
      for (const { present } of await read(binding)) for (const position of present) {
        if (sharedArrival && position.location.kind === "waybill" && position.location.waybillId !== waybill.id && position.location.phase === "arrived") continue;
        const line = selected.get(position.id), cargo = waybill.cargo.find(row => row.lineId === position.lineId && row.unit === position.unit);
        if (all.has(position.id) || boxesForLines.get(position.id) !== id || !line || position.location.kind !== "waybill"
          || position.location.waybillId !== waybill.id || position.location.phase !== "arrived" || !cargo?.containerIds.includes(id) || cargo.containerType !== box.containerType
          || compare(decimal(line.quantity), decimal(position.quantity)) !== 0)
          planConflict("本次交接未覆盖同一原箱的全部到达保管量；不能部分交出或以申报货量替代");
        all.add(position.id);
        represented.set(binding.id, ref(binding));
      }
    }
    if (!all.size || all.size !== [...boxesForLines.values()].filter(value => value === id).length) planConflict("原箱货物位置、数量或装箱关联已变化");
    boxes.push({ container: ref(box), containerType: box.containerType, teu: box.teu, sealReference: seal ? ref(seal) : null,
      bindings: (sharedArrival ? [...represented.values()] : bindings.map(ref)).sort((a, b) => a.id.localeCompare(b.id)), positionIds: [...all].sort(), sent: seen, received: null });
  }
  return WholeBoxTransfer.parse({ basis: "unopened_manifest", boxes, ...(sharedArrival ? { sharedArrival } : {}) });
}

export async function assertHandoverBoxSourceIn(context: HandoversContext, waybill: Waybill, value: Handover, positions: readonly Position[], now: Date) {
  const previous = value.wholeBoxTransfer, found = await wholeBoxSourceIn(context, waybill, value, positions, previous?.boxes.map(box => box.sent), now);
  if (JSON.stringify(found) !== JSON.stringify(previous)) planConflict("原整箱身份、装箱区间或交出依据已变化，须重新核对");
  return found;
}

export async function receiveWholeBoxesIn(context: HandoversContext, value: Handover, transfer: WholeBoxTransfer | undefined,
  accepted: readonly HandoverAcceptedLine[], observations: readonly WholeBoxObservation[] | undefined, at: string, now: Date) {
  if (!transfer) {
    if (observations?.length) planConflict("本次交接没有原整箱交出记录");
    return;
  }
  const observed = new Map(observations?.map(row => [identity(row), row]));
  if (observed.size !== transfer.boxes.length || observed.size !== observations?.length || accepted.length !== value.lines.length
    || new Set(accepted.map(line => line.positionId)).size !== accepted.length) planConflict("须由接收方逐箱核对所见封志、外观及全部清单量");
  const boxes: WholeBoxTransfer["boxes"] = [];
  for (const box of transfer.boxes) {
    const seen = observed.get(identity(box.sent)), seal = await currentSeal(context as ContainersContext, box.container.id, at);
    if (!seen || seen.seal !== box.sent.seal || (seal?.seal ?? null) !== seen.seal || JSON.stringify(seal ? ref(seal) : null) !== JSON.stringify(box.sealReference))
      return planConflict("接收所见封志不同或期间已换封，须先核实箱封差异，不能作未开箱实收");
    checkObservation(seen, at, now);
    for (const id of box.positionIds) {
      const line = value.lines.find(row => row.positionId === id), actual = accepted.find(row => row.positionId === id);
      if (!line || !actual || compare(decimal(actual.acceptedQuantity), decimal(line.quantity)) !== 0 || !["none", "damage", "needs_review"].includes(actual.difference)
        || (box.sent.exterior !== "intact" || seen.exterior !== "intact") && actual.difference === "none" || actual.receiptFileId)
        return planConflict("整箱实收须保留完整清单量及外观差异；不按推测填短少、实测或双磅结果");
      assertManifestLine(actual.measurement, at, now);
    }
    boxes.push({ ...box, received: seen });
  }
  return WholeBoxTransfer.parse({ ...transfer, boxes });
}

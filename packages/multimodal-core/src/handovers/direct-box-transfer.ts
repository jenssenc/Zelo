/** 普通合同整箱直转沿同计划前序和原在箱实到位置；不借项目账、场站或新装箱补足来源。 */
import { compare, decimal } from "../billing/decimal";
import { planConflict, positionAvailability } from "../transport-plans/rules";
import type { Waybill } from "../waybills/contracts";
import { bindingCargo } from "./containers/facts";
import type { ContainersContext } from "./containers/ports";
import type { HandoversWorkflow } from "./context";
import type { DirectTransferTargets } from "./direct-transfer-contracts";
import type { HandoversContext } from "./ports";

export function isLegacyBoxWaybill(value: Waybill) {
  return !value.projectExecution && !value.reverseExecution && value.railwayService !== "bulk_request" && value.cargo.length > 0
    && value.cargo.every(line => !!line.containerType && line.containerIds.length > 0);
}

export async function legacyDirectBoxFlowIn(context: HandoversContext, source: Waybill, target: Waybill) {
  if (source.projectExecution || source.reverseExecution || !isLegacyBoxWaybill(target) || source.id === target.id
    || source.tenantId !== context.access.tenantId || target.tenantId !== source.tenantId || target.orderId !== source.orderId
    || target.enterpriseId !== source.enterpriseId || target.planId !== source.planId || target.segmentId === source.segmentId
    || !source.receiver.node || source.receiver.node.id !== target.sender.node?.id || source.receiver.node.version !== target.sender.node.version)
    return;
  const plan = await context.store.transportPlans.get("plan", target.planId);
  if (!plan || plan.tenantId !== target.tenantId || plan.orderId !== target.orderId || plan.enterpriseId !== target.enterpriseId
    || !["confirmed", "superseded"].includes(plan.state)) return;
  const flow = plan.flows.find(row => row.id === target.flowId && row.segmentId === target.segmentId),
    upstream = plan.flows.find(row => row.id === source.flowId && row.segmentId === source.segmentId),
    incoming = flow?.sources.find(row => row.flowId === upstream?.id);
  if (flow && incoming && plan.segments.some(row => row.id === source.segmentId && row.to.id === source.receiver.node?.id && row.to.version === source.receiver.node.version)
    && plan.segments.some(row => row.id === target.segmentId && row.from.id === target.sender.node?.id && row.from.version === target.sender.node.version))
    return { flow, incoming };
}

/** 只给原交出方投影同运单完整箱，其他合同在箱时不泄露货物或装箱信息。 */
export async function directBoxChoicesIn(context: HandoversContext, workflow: HandoversWorkflow, waybill: Waybill) {
  const result: NonNullable<DirectTransferTargets["source"]["boxes"]> = [];
  const containers = context.store.containers;
  if (!containers?.get) return planConflict("原箱货参加者尚未接入，不能准备整箱直转");
  const { reservations, holds } = await workflow.cargoFacts(context, waybill.orderId);
  for (const id of [...new Set(waybill.cargo.flatMap(line => line.containerIds))].sort()) {
    const box = await containers.get("container", id);
    if (!box || box.id !== id || box.state !== "active" || box.tenantId !== waybill.tenantId || box.source.confirmation !== "confirmed" || !box.source.confirmedAt) continue;
    const bindings = (await containers.bindings({ containerId: id })).filter(row => row.state === "packed");
    if (!bindings.length || bindings.some(row => row.containerId !== id || row.containerRevision !== box.revision || row.containerType !== box.containerType
      || row.orderId !== waybill.orderId || row.tenantId !== waybill.tenantId || row.enterpriseId !== waybill.enterpriseId)) continue;
    const positions = (await Promise.all(bindings.map(binding => bindingCargo(context as ContainersContext, binding)))).flat(1).flatMap(row => row.present);
    if (!positions.length || new Set(positions.map(row => row.id)).size !== positions.length || positions.some(row => row.location.kind !== "waybill"
      || row.location.waybillId !== waybill.id || row.location.phase !== "arrived" || !waybill.cargo.some(line => line.lineId === row.lineId && line.unit === row.unit
        && line.containerType === box.containerType && line.containerIds.includes(id)) || compare(positionAvailability(row, reservations, holds).free, decimal(row.quantity)) < 0)) continue;
    result.push({ container: { id, version: box.revision }, registry: box.registry, identifier: box.identifier, containerType: box.containerType, teu: box.teu });
  }
  return result;
}

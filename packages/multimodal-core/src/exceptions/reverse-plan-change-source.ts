/** 原MM09后继提案的实物来源；核原计划确认和接回后继，只准备条款，不释放占用、改计划或转移保管。 */
import { createHash } from "node:crypto";
import type { Order } from "../orders/contracts";
import { add, compare, decimal, exact } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { type CargoLine, type PlanFlow, type PlanSegment } from "../transport-plans/contracts";
import { reversePlanChangeStateIn } from "./reverse-plan-preparation";
import { planConflict, positive, quantity, sumQuantity, validateCargoPath } from "../transport-plans/rules";
import type { ExceptionsContext } from "./ports";
import type { ExceptionsWorkflow } from "./context";
import { ReversePlanChangeImpact, ReversePlanChangePlanReference, ReversePlanChangeProposal,
  type ReversePlanChangePendingFacts } from "./reverse-plan-change-contracts";

const sameNode = (left: { id: string; version: number }, right: { id: string; version: number }) => left.id === right.id && left.version === right.version;
const aggregate = (lines: readonly CargoLine[]): CargoLine[] => {
  return [...new Set(lines.map(line => line.lineId))].sort().map(lineId => {
    const group = lines.filter(line => line.lineId === lineId);
    if (new Set(group.map(line => line.unit)).size !== 1) planConflict("逆向后继同一货物行不能混用计量单位");
    return { lineId, unit: group[0].unit, quantity: quantity(sumQuantity(group, line => line.quantity)) };
  });
};
function equalCargo(actual: readonly CargoLine[], expected: readonly CargoLine[], message: string) {
  const left = aggregate(actual), right = aggregate(expected);
  if (left.length !== right.length || left.some(line => !right.some(value => value.lineId === line.lineId && value.unit === line.unit
    && compare(decimal(value.quantity), decimal(line.quantity)) === 0))) planConflict(message);
}

export async function reversePlanChangeImpactIn(workflow: ExceptionsWorkflow, context: ExceptionsContext, order: Order,
  input: unknown, lineIds: readonly string[]): Promise<ReversePlanChangeImpact> {
  workflow.context(context.principal, context);
  const proposal = ReversePlanChangeProposal.parse(input), { history, preparation } = await reversePlanChangeStateIn(workflow, context, order, proposal.sourcePlan),
    positions = preparation.positions, remaining = preparation.cargo.map(({ title: _title, ...line }) => line);
  if (remaining.some(line => !lineIds.includes(line.lineId)))
    planConflict("完整逆向后继须覆盖本次接回全部未结束货物；已退回或损失不再次安排");
  if (new Set(proposal.pending.map(value => value.positionId)).size !== proposal.pending.length || proposal.pending.length !== preparation.pending.length)
    planConflict("原在途及待交接货物须逐位置保留，不能再次作为节点库存");
  const pending: ReversePlanChangePendingFacts[] = [];
  for (const original of preparation.pending) {
    const supplied = proposal.pending.find(value => value.positionId === original.id);
    if (!supplied || supplied.waybillId !== original.waybillId || supplied.expectedWaybillRevision !== original.waybillRevision
      || compare(decimal(supplied.quantity), decimal(original.quantity)) !== 0)
      planConflict("后继在途引用须匹配原运单、当前保管方及完整实际数量");
    expectPlanRevision(original, supplied.expectedRevision);
    if (supplied.destination === "original_terminal" && (!original.originalTerminalReceiver || !sameNode(original.to, proposal.receiver.node)
      || JSON.stringify(original.originalTerminalReceiver) !== JSON.stringify(proposal.receiver)))
      planConflict("仅原末段及原确认接收人可保留原终点退回，不能把中段当完成");
    const { originalTerminalReceiver: _receiver, ...facts } = original;
    pending.push({ ...facts, destination: supplied.destination });
  }
  if (!proposal.flows.length || !proposal.segments.length) planConflict("后继须有新的待运段，原末段继续履约不虚造空运输计划");
  if (proposal.flows.some(flow => [...history.values()].some(original => original.flows.some(old => old.id === flow.id)))
    || proposal.segments.some(segment => [...history.values()].some(original => original.segments.some(old => old.id === segment.id))))
    planConflict("未来变更使用新段和新批次引用，不能改写父计划已执行路径");
  const roots = proposal.flows.filter(flow => !flow.sources.length), assigned = new Map<string, ReturnType<typeof decimal>>();
  if (new Set(proposal.roots.map(root => root.flowId)).size !== proposal.roots.length || proposal.roots.length !== roots.length)
    planConflict("后继每个节点起运批次须有唯一准确位置分配");
  for (const root of roots) {
    const source = proposal.roots.find(value => value.flowId === root.id), segment = proposal.segments.find(value => value.id === root.segmentId);
    if (!source || !segment || new Set(source.positions.map(value => value.positionId)).size !== source.positions.length) planConflict("后继起运批次来源缺失或重复");
    const cargo: CargoLine[] = [];
    for (const supplied of source.positions) {
      const position = positions.find(value => value.id === supplied.positionId);
      if (!position || !sameNode(position.node, segment.from)) planConflict("新起运段必须沿当前实际节点，不能按原接回地重造在库");
      expectPlanRevision(position, supplied.expectedRevision); positive(supplied.quantity, position.unit);
      assigned.set(position.id, add(assigned.get(position.id) ?? exact(0n), decimal(supplied.quantity)));
      cargo.push({ lineId: position.lineId, unit: position.unit, quantity: supplied.quantity });
    }
    equalCargo(cargo, root.cargo, "后继节点批次量必须与逐位置分配完全相等");
  }
  if (positions.some(position => compare(assigned.get(position.id) ?? exact(0n), decimal(position.quantity)) !== 0))
    planConflict("原节点剩余量须完整且只分配一次；冻结及预留另列待解除，不能丢弃");
  // 仅为复用原路径校验投影父边界；这是已存父段/实际保管量，不保存为新运输或再次首接。
  const boundaries = [...new Set(pending.filter(value => value.destination === "future_flow").map(value => value.flowId))].map(flowId => {
    const original = [...history.values()].find(value => value.flows.some(flow => flow.id === flowId))!,
      source = original.flows.find(value => value.id === flowId)!, segment = original.segments.find(value => value.id === source.segmentId)!;
    const cargo = aggregate(pending.filter(value => value.flowId === flowId && value.destination === "future_flow"));
    return { flow: { ...source, sources: [], cargo } as PlanFlow, segment };
  });
  const newCargo = aggregate([...positions, ...pending.filter(value => value.destination === "future_flow")]),
    segments: PlanSegment[] = [...new Map([...boundaries.map(value => value.segment), ...proposal.segments].map(value => [value.id, value])).values()],
    flows = [...boundaries.map(value => value.flow), ...proposal.flows];
  validateCargoPath({ segments, flows }, { cargo: newCargo,
    readyFrom: [workflow.clock().toISOString(), ...boundaries.map(value => value.segment.departureFrom)].sort()[0],
    arrivalUntil: proposal.segments.map(value => value.arrivalUntil).sort().at(-1)! });
  if (proposal.segments.some(segment => Date.parse(segment.departureFrom) < workflow.clock().getTime())) planConflict("新的未来运输段不能回填为已执行");
  for (const flow of proposal.flows.filter(flow => !proposal.flows.some(next => next.sources.some(value => value.flowId === flow.id)))) {
    const segment = proposal.segments.find(value => value.id === flow.segmentId)!;
    if (!sameNode(segment.to, proposal.receiver.node)) planConflict("后继末段必须沿本次双方拟确认的最终接收地点");
  }
  const nodeVersions = [];
  for (const segment of proposal.segments) for (const reference of [segment.from, segment.to]) {
    const node = await context.store.transportResources.version(reference), current = await context.store.transportResources.get(reference.id);
    if (!node || node.tenantId !== order.tenantId || node.enterpriseId !== null || node.data.kind !== "node" || !node.data.modes.includes(segment.mode)
      || !current || current.tenantId !== order.tenantId || current.publishedVersion !== reference.version || !["published", "draft", "in_review"].includes(current.state))
      planConflict("逆向后继须引用当前可用且支持该方式的原公共节点版本");
    for (const line of proposal.flows.filter(flow => flow.segmentId === segment.id).flatMap(flow => flow.cargo)) {
      const cargo = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === line.lineId) : undefined;
      if (!cargo || [cargo.dangerousGoods, cargo.coldChain, cargo.oversize].includes("unknown")) planConflict("原货物特殊要求待核，不能确认逆向后继路径");
      if (cargo.dangerousGoods === "yes" && node.data.limits.dangerousGoods !== "supported"
        || cargo.coldChain === "yes" && !node.data.limits.temperatureRequirements.trim()
        || line.unit === "tonne" && node.data.limits.maximumWeightTonnes !== null && compare(decimal(line.quantity), decimal(node.data.limits.maximumWeightTonnes)) > 0
        || line.unit === "m3" && node.data.limits.maximumVolumeM3 !== null && compare(decimal(line.quantity), decimal(node.data.limits.maximumVolumeM3)) > 0)
        planConflict("逆向后继批次超过原节点已核作业条件");
    }
    nodeVersions.push({ id: node.id, revision: node.revision, currentRevision: current.revision, data: node.data });
  }
  const retainedWaybillIds = [...new Set(pending.map(value => value.waybillId))].sort(),
    fields = { sourcePlan: ReversePlanChangePlanReference.parse(proposal.sourcePlan), orderId: order.id, projectId: preparation.projectId,
      orderRevision: order.revision, projectRevision: preparation.projectRevision, cargo: remaining, positions, pending,
      retainedWaybillIds, requiredReleases: preparation.requiredReleases, requiredCustodyContinuations: preparation.requiredCustodyContinuations,
      businessEffect: "prepare_reverse_plan_change_terms_only" as const },
    basisHash = createHash("sha256").update(JSON.stringify({ fields, proposal, nodeVersions })).digest("hex");
  return ReversePlanChangeImpact.parse({ ...fields, basisHash });
}

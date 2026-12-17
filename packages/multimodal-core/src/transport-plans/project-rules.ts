/** 项目合同只覆盖原服务段及货物份额；各段运量不汇总为项目首接，继续用原路径/数量算法。 */
import { compare, decimal } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import { effectiveOrderAllocations } from "../orders/contract-obligations";
import type { TransportProject } from "../orders/project-contracts";
import type { ProjectHold, ProjectMovement, ProjectPlan, ProjectPosition, ProjectReservation } from "./project-contracts";
import { assertCargoAgainst, balanceCargo, planConflict, quantity, sumQuantity, validateCargoPath } from "./rules";
const sameNode = (left: { id: string; version: number }, right: { id: string; version: number }) => left.id === right.id && left.version === right.version;
export function contractFlowIds(plan: ProjectPlan, orderId: string) { return plan.bindings.filter(value => value.orderId === orderId).flatMap(value => value.flowIds); }
export function contractSegmentCargo(plan: ProjectPlan, orderId: string, segmentId: string) {
  const ids = contractFlowIds(plan, orderId), lines = plan.flows.filter(value => value.segmentId === segmentId && ids.includes(value.id)).flatMap(value => value.cargo);
  return [...new Set(lines.map(value => value.lineId))].map(lineId => {
    const values = lines.filter(value => value.lineId === lineId); return { lineId, unit: values[0].unit, quantity: quantity(sumQuantity(values, value => value.quantity)) };
  });
}
export function validateProjectPlan(plan: ProjectPlan, project: TransportProject, orders: readonly Order[]) {
  if (plan.tenantId !== project.tenantId || plan.projectId !== project.id || plan.configurationRevision !== project.configurationRevision || !project.modeLockedAt) planConflict("项目模式及合同尚未确定，不能形成可执行共同计划");
  validateCargoPath(plan, { cargo: project.cargo, readyFrom: project.segments[0].fromAt, arrivalUntil: project.segments.at(-1)!.untilAt });
  for (const flow of plan.flows) {
    const segment = plan.segments.find(value => value.id === flow.segmentId)!;
    if (!flow.sources.length && !sameNode(segment.from, project.segments[0].from)
      || !plan.flows.some(value => value.sources.some(source => source.flowId === flow.id)) && !sameNode(segment.to, project.segments.at(-1)!.to))
      planConflict("项目首接必须在原货物来源起点，最终计划交付必须到客户原终点；中段不是新货源或最终交付");
  }
  if (plan.segments.length !== project.segments.length) planConflict("计划必须覆盖原项目各段，不能擅自删去未执行合同");
  for (const segment of plan.segments) {
    const original = project.segments.find(value => value.id === segment.id);
    if (!original || !sameNode(original.from, segment.from) || !sameNode(original.to, segment.to) || original.mode !== segment.mode
      || Date.parse(segment.departureFrom) < Date.parse(original.fromAt) || Date.parse(segment.arrivalUntil) > Date.parse(original.untilAt)) planConflict("共同计划不得超出客户原项目段、节点、方式及时间范围");
  }
  if (new Set(plan.bindings.map(value => value.orderId)).size !== plan.bindings.length) planConflict("同合同计划范围不得重复绑定");
  if (new Set(plan.approvals.map(value => value.orderId)).size !== plan.approvals.length
    || plan.approvals.some(approval => !plan.bindings.some(binding => binding.orderId === approval.orderId && binding.orderRevision === approval.orderRevision)
      || !orders.some(order => order.id === approval.orderId && order.enterpriseId === approval.enterpriseId))) planConflict("共同计划确认不属于本版本的真实合同企业");
  if (plan.state !== "draft" && (!plan.confirmedAt || plan.bindings.some(binding => !plan.approvals.some(approval => approval.orderId === binding.orderId
    && approval.orderRevision === binding.orderRevision && Date.parse(approval.at) <= Date.parse(plan.confirmedAt!))))) planConflict("共同计划缺少各承接合同准确版本的真实确认");
  const assigned = new Set<string>();
  for (const binding of plan.bindings) {
    const order = orders.find(value => value.id === binding.orderId), scope = order?.projectScope;
    if (!order || !scope || order.revision !== binding.orderRevision || order.quoteId !== binding.quoteId || order.quoteVersion !== binding.quoteVersion
      || scope.scopeId !== binding.scopeId || scope.scopeRevision !== binding.scopeRevision || scope.projectId !== project.id) planConflict("计划须引用当前真实合同和原服务范围版本");
    const effectiveCargo = effectiveOrderAllocations(order!);
    if (new Set(binding.flowIds).size !== binding.flowIds.length) planConflict("同合同不能重复承诺同一货物批次流");
    for (const id of binding.flowIds) {
      const flow = plan.flows.find(value => value.id === id), segment = plan.segments.find(value => value.id === flow?.segmentId);
      if (!flow || !segment || assigned.has(id) || scope!.service.category !== "full_transport" && scope!.service.segmentId !== segment.id) planConflict("本合同只能承接原段，且同一段货物批次只能由一个直接合同承接");
      assigned.add(id); assertCargoAgainst(effectiveCargo, flow!.cargo);
      if (Date.parse(segment!.departureFrom) < Date.parse(scope!.service.fromAt)
        || Date.parse(segment!.arrivalUntil) > Date.parse(scope!.service.untilAt)
        || order!.acceptedQuote?.promisedArrivalAt && Date.parse(segment!.arrivalUntil) > Date.parse(order!.acceptedQuote.promisedArrivalAt)) planConflict("计划段超出原合同承接期间或已接受报价时限");
    }
    const segments = new Set(binding.flowIds.map(id => plan.flows.find(value => value.id === id)!.segmentId));
    for (const segmentId of segments) for (const line of contractSegmentCargo(plan, order!.id, segmentId)) {
      const allocation = effectiveCargo.find(value => value.lineId === line.lineId && value.unit === line.unit);
      if (!allocation || compare(decimal(line.quantity), decimal(allocation.quantity)) > 0) planConflict("计划段分配超出本合同货物数量");
    }
    if (scope!.mode === "SINGLE_LEAD" && (plan.bindings.length !== 1 || binding.flowIds.length !== plan.flows.length)) planConflict("单主承运须沿唯一主合同组织全部项目货物");
  }
  if (assigned.size !== plan.flows.length) planConflict("项目尚有未落实的承接段，须补齐真实合同或客户明确的分期/暂存安排；不能发往无人接收点");
}
export function projectCargoBalances(project: TransportProject, positions: readonly ProjectPosition[], movements: readonly ProjectMovement[], reservations: readonly ProjectReservation[], holds: readonly ProjectHold[]) {
  for (const value of [...positions, ...movements, ...reservations, ...holds]) if (value.tenantId !== project.tenantId || value.projectId !== project.id) planConflict("数量记录不属于原项目货物来源");
  return balanceCargo(project.cargo, positions, movements, reservations, holds);
}

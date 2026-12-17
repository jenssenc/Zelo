/** 重订份额只承接本次有效减量；原成交父份额和剩余合同义务不因重订被覆盖。 */
import { compare, decimal, exact, fixed, subtract } from "../billing/decimal";
import { MultimodalError } from "../contracts";
import type { DemandAllocation, DemandShare, Order } from "./contracts";
import type { TransportProject } from "./project-contracts";
import { ProjectReleasedContractReference, type OrderContractAdjustment } from "./contract-adjustment-contracts";
import { effectiveOrderAllocations } from "./contract-obligations";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export function projectPartialReleaseIssue(order: Order, remaining: readonly DemandAllocation[]) {
  if (!remaining.some(line => compare(decimal(line.quantity), exact(0n)) > 0)) return;
  if (order.projectScope?.mode !== "MULTI_DIRECT") return "单主承运保留唯一主合同；部分未履行量不能另成交为第二份主合同";
  if (order.acceptedQuote?.terms.trunkFormation) return "含成团条件的合同须按原成团及解除约定处理，不能在普通入口先释放部分重订量";
}

export function releasedProjectAllocations(lines: OrderContractAdjustment["lines"]): DemandAllocation[] {
  const allocations: DemandAllocation[] = [], seen = new Set<string>();
  for (const line of lines) {
    const delta = subtract(decimal(line.previousQuantity), decimal(line.quantity));
    if (seen.has(line.lineId) || delta.numerator < 0n || compare(decimal(line.receivedQuantity), decimal(line.quantity)) > 0)
      conflict("重订份额须按原逐行有效减量计算，不能释放已实收或未减少的义务");
    seen.add(line.lineId);
    if (delta.numerator > 0n) allocations.push({ lineId: line.lineId, unit: line.unit, quantity: fixed(delta, 6, "down").replace(/0+$/, "").replace(/\.$/, "") });
  }
  if (!allocations.length) conflict("须确有未履行减量才形成原重订份额");
  return allocations;
}

function sameAllocations(left: readonly DemandAllocation[], right: readonly DemandAllocation[]) {
  return left.length === right.length && new Set(left.map(line => line.lineId)).size === left.length
    && left.every(line => right.some(value => value.lineId === line.lineId && value.unit === line.unit
      && compare(decimal(value.quantity), decimal(line.quantity)) === 0));
}

export function assertReleasedProjectShare(project: TransportProject, parent: DemandShare, child: DemandShare, orders: readonly Order[]) {
  const reference = ProjectReleasedContractReference.parse(child.releasedContract), order = orders.find(value => value.id === reference.orderId),
    adjustment = order?.contractAdjustments?.find(value => value.id === reference.adjustmentId), source = adjustment?.projectRelease, result = adjustment?.releasedShare;
  if (parent.state !== "accepted" || parent.orderId !== reference.orderId || child.parentShareId !== parent.id || !order || !adjustment || !source || !result
    || order.tenantId !== project.tenantId || order.shareId !== parent.id || order.projectScope?.projectId !== project.id
    || order.quoteId !== parent.acceptedQuoteId || order.revision < reference.orderRevision || adjustment.operationId !== reference.operationId
    || adjustment.requestId !== reference.requestId || adjustment.requestRevision !== reference.requestRevision || adjustment.agreementHash !== reference.agreementHash
    || adjustment.resultOrderRevision !== reference.orderRevision || source.projectId !== project.id || source.sourceShareId !== parent.id
    || source.sourceShareRevision !== parent.revision || source.projectRevision + 1 !== result.projectRevision || result.projectId !== project.id
    || result.shareId !== child.id || result.shareRevision !== 1 || child.revision < result.shareRevision || project.revision < result.projectRevision
    || !reference.releasedShare || JSON.stringify(reference.releasedShare) !== JSON.stringify(result) || !adjustment.noExternalCommitmentsEvidence
    || child.releasedTrunkCondition || child.createdBy !== adjustment.appliedBy || Date.parse(child.createdAt) < Date.parse(adjustment.appliedAt))
    conflict("重订份额缺少对应原合同、真实解除及准确结果版本");
  if (!sameAllocations(parent.allocations, order!.allocations)
    || !sameAllocations(child.allocations, releasedProjectAllocations(adjustment!.lines)))
    conflict("重订货物与原成交份额、本次准确减少量不符");
  // 用实施当时的有效量校验本次减量，不拿后继成交或后来的全量解除覆盖历史。
  const remaining = effectiveOrderAllocations({ ...order!, revision: adjustment!.resultOrderRevision,
    contractAdjustments: order!.contractAdjustments!.filter(value => value.resultOrderRevision <= adjustment!.resultOrderRevision), trunkFailureRelease: undefined });
  const issue = projectPartialReleaseIssue(order!, remaining);
  if (issue) conflict(issue);
}

/** 纯数量投影供原领域及两端读取；按订单历史版本重建有效义务，不写库、不引入服务端执行器。 */
import { compare, decimal, exact } from "../billing/decimal";
import { MultimodalError } from "../contracts";
import type { DemandAllocation, Order } from "./contracts";
import { OrderContractAdjustment } from "./contract-adjustment-contracts";
import { TrunkFailureRelease } from "./trunk-failure-contracts";
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };

export function reduceOrderAllocationLines(current: readonly DemandAllocation[], lines: OrderContractAdjustment["lines"]): DemandAllocation[] {
  if (new Set(lines.map(line => line.lineId)).size !== lines.length) conflict("原合同调整包含重复货物行");
  let reduced = false;
  for (const line of lines) {
    const original = current.find(value => value.lineId === line.lineId && value.unit === line.unit);
    if (!original || compare(decimal(original.quantity), decimal(line.previousQuantity)) !== 0
      || compare(decimal(line.quantity), decimal(line.receivedQuantity)) < 0 || compare(decimal(line.quantity), decimal(line.previousQuantity)) > 0)
      conflict("合同调整须沿原有效量扣未履行部分，不能抹掉实收责任或增加未经核定的义务");
    if (["piece", "container", "vehicle"].includes(line.unit)) for (const value of [line.quantity, line.receivedQuantity]) {
      const amount = decimal(value); if (amount.numerator % amount.denominator !== 0n) conflict("件、箱、车合同调整须保留整数口径");
    }
    reduced ||= compare(decimal(line.quantity), decimal(line.previousQuantity)) < 0;
  }
  if (!reduced) conflict("本次须有实际减少的未履行量；其他条款变更另走原实施动作");
  return current.map(line => ({ ...line, quantity: lines.find(value => value.lineId === line.lineId)?.quantity ?? line.quantity }));
}

/** 历史订单只使用当时已有的调整；原签约量不覆盖，零义务行仍留在数量/完成投影中。 */
type ObligationOrder = Pick<Order, "id" | "tenantId" | "enterpriseId" | "customerUserId" | "revision" | "allocations" | "contractAdjustments" | "trunkFailureRelease" | "state">;
export function effectiveOrderAllocations(order: ObligationOrder): DemandAllocation[] {
  let result = order.allocations.map(line => ({ ...line })), previousRevision = 0;
  const ids = new Set<string>(), requests = new Set<string>(), operations = new Set<string>();
  for (const input of order.contractAdjustments ?? []) {
    const adjustment = OrderContractAdjustment.parse(input);
    if (adjustment.tenantId !== order.tenantId || adjustment.enterpriseId !== order.enterpriseId || adjustment.orderId !== order.id
      || adjustment.customerUserId !== order.customerUserId || adjustment.customerConfirmation.by !== order.customerUserId
      || adjustment.previousOrderRevision < previousRevision || adjustment.previousOrderRevision + 1 !== adjustment.resultOrderRevision
      || adjustment.resultOrderRevision > order.revision || ids.has(adjustment.id) || requests.has(adjustment.requestId) || operations.has(adjustment.operationId))
      conflict("原合同调整的主体、来源、顺序或结果版本不完整");
    ids.add(adjustment.id); requests.add(adjustment.requestId); operations.add(adjustment.operationId); previousRevision = adjustment.resultOrderRevision;
    result = reduceOrderAllocationLines(result, adjustment.lines);
  }
  if (order.trunkFailureRelease) {
    const release = TrunkFailureRelease.parse(order.trunkFailureRelease), source = release.source;
    if (order.state !== "cancelled" || release.orderId !== order.id || source.orderId !== order.id || source.tenantId !== order.tenantId
      || source.enterpriseId !== order.enterpriseId || source.orderRevision !== release.previousOrderRevision
      || release.previousOrderRevision < previousRevision || release.resultOrderRevision !== release.previousOrderRevision + 1
      || release.resultOrderRevision > order.revision || source.cargo.length !== result.length
      || source.cargo.some(line => !result.some(value => value.lineId === line.lineId && value.unit === line.unit && compare(decimal(value.quantity), decimal(line.quantity)) === 0)))
      conflict("成团解除缺少原合同完整有效量及连续结果版本，不能减少其他义务");
    result = result.map(line => ({ ...line, quantity: "0" }));
  }
  return result;
}
export function activeOrderAllocations(order: ObligationOrder): DemandAllocation[] {
  return effectiveOrderAllocations(order).filter(line => compare(decimal(line.quantity), exact(0n)) > 0);
}

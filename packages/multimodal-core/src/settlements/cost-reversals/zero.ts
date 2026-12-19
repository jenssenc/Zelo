/** 归零版本必须完整保留原范围；纯结构判定供原成本历史复用，不读取当前价格或授予权限。 */
import type { CostAllocation } from "../contracts";
export function isZeroCostReplacement(original: CostAllocation, value: CostAllocation): boolean {
  const fields = (cost: CostAllocation) => ({ category: cost.category, taxStatus: cost.taxStatus, basis: cost.basis,
    items: cost.items, remainderBusinessId: cost.remainderBusinessId, occurredAt: cost.occurredAt });
  return original.amount !== "0.00" && value.amount === "0.00" && value.replacesId === original.id
    && value.id !== original.id && value.sourceId !== original.sourceId && value.tenantId === original.tenantId
    && value.enterpriseId === original.enterpriseId && value.revision === 1 && value.createdBy === value.updatedBy
    && value.createdAt === value.updatedAt && Date.parse(value.createdAt) >= Date.parse(original.updatedAt)
    && JSON.stringify(fields(value)) === JSON.stringify(fields(original))
    && value.allocations.length === original.allocations.length
    && value.allocations.every((line, index) => line.amount === "0.00"
      && line.business.kind === original.allocations[index].business.kind && line.business.id === original.allocations[index].business.id);
}

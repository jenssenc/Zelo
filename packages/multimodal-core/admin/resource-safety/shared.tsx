/** 安全维护页面复用运输模块的原收据恢复和公共页面宿主，不新建HTTP或缓存。 */
import { DataTableStatus } from "@rental-os/platform-admin/ui";
import { SafetyReceiptLookup, SafetyReceiptSchema, type SafetyReceipt, type SafetyRecord } from "../../src/resource-safety/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
export { transportOperationFailure as safetyOperationFailure } from "../transport-resources/operation";
export { at, destination, options, permit, useTransportNavigation as useSafetyNavigation } from "../transport-resources/shared";
export const safetyKindLabels = { standard: "检查与质检标准", equipment: "场站设备", plan: "资源检查计划", inspection: "实际检查", maintenance: "缺陷与维修", unavailability: "不可用限制", driver_work: "司机工作记录", training: "场站安全培训", driver_policy: "司机工时规则" };
export const safetyStateLabels = { draft: "草稿", active: "已启用", recorded: "已登记事实", in_progress: "维修中", completed: "已完成待复核", reviewed: "已复核恢复", retired: "已停用", released: "已解除限制", deleted: "已删除草稿" };
export const safetyActionLabels = { activate: "启用计划或规则", record: "登记真实执行结果", retire: "停止后续使用", delete_draft: "删除未使用草稿", start: "开始维修", complete: "登记维修完成", review: "复核并恢复可用", release: "解除不可用限制" };
export function SafetyStatus({ state }: { state: SafetyRecord["state"] }) {
  return <DataTableStatus variant="soft" tone={["active", "recorded", "reviewed"].includes(state) ? "success" : ["in_progress", "completed"].includes(state) ? "warning" : "neutral"}>{safetyStateLabels[state]}</DataTableStatus>;
}
export function useSafetyOperation(recordId?: string, enterpriseId?: string | null) {
  return useMultimodalOriginalOperation<SafetyReceipt>({ module: "resource-safety", receipt: input => SafetyReceiptSchema.parse(input),
    lookup: input => SafetyReceiptLookup.parse(input), identity: receipt => receipt.safety }, recordId, enterpriseId);
}

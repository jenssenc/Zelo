/** 优化读取与保存共用原运输成员、岗位和数据范围；此参加者不依赖任何优化结果仓储。 */
import { MultimodalError } from "../contracts";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { WaybillsStore } from "../waybills/ports";
import type { OptimizationAccess } from "./ports";
import type { OptimizationPermission } from "./contracts";
import type { MultimodalWaybillsService } from "../waybills/service";
export interface OptimizationAuthorityContext { principal: CorePrincipal; store: WaybillsStore; access: OptimizationAccess }
export async function authorizeOptimizationIn(context: OptimizationAuthorityContext, enterpriseId: string, permission: OptimizationPermission,
  waybills: Pick<MultimodalWaybillsService, "workflow">, write = false, newBusiness = false) {
  if (context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId || context.principal.audience !== "operator"
    || !context.access.optimizationPermissions.includes(permission)) throw new MultimodalError("denied", "当前身份或优化权限不符");
  if (write && context.access.supervisionRead) throw new MultimodalError("denied", "监管身份不能代企业选择或提交调度安排");
  // 原成员、数据范围、岗位和经营状态仍由运输执行领域判断；建议权限不扩大资源授权。
  await waybills.workflow.enterprise(context, enterpriseId, write ? "waybills:manage" : "waybills:read", write, newBusiness);
}

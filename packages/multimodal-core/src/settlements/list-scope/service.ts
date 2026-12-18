/** 已核财务入口在原事务内取得完整列表范围；不将单页逐行过滤冒充完整分页。 */
import { MultimodalError } from "../../contracts";
import type { SettlementContext } from "../context";
import type { SettlementSources } from "../ports";
import { assertOperationsEnterprises } from "../../reporting/operations/access";
import { SettlementReadScope } from "./contracts";

export async function readSettlementScopeIn(context: SettlementContext, sources: Partial<SettlementSources>): Promise<SettlementReadScope> {
  const { store, access, enterprise } = context, principal = access.principal;
  const deny = (): never => { throw new MultimodalError("denied", "缺少当前身份完整的财务业务读取范围"); };
  if (!principal || principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
    || enterprise.tenantId !== access.tenantId) return deny();
  if (access.operationsRead) assertOperationsEnterprises(access, [enterprise.id]);
  if (access.supervisionRead && access.dataScope !== "all") return deny();
  const decoded = SettlementReadScope.safeParse(await sources.readScope?.(store, access, enterprise.id));
  if (!decoded.success) return deny();
  const scope = decoded.data;
  if (scope.tenantId !== access.tenantId || scope.enterpriseId !== enterprise.id || scope.userId !== access.userId
    || scope.audience !== principal.audience || scope.dataScope !== access.dataScope || scope.organizationId !== access.organizationId
    || scope.dataScope === "organization" && !scope.organizationId || scope.scope.kind === "enterprise" && access.dataScope !== "all") return deny();
  if (scope.scope.kind === "businesses" && new Set(scope.scope.businesses.map(value => `${value.kind}:${value.id}`)).size !== scope.scope.businesses.length) return deny();
  return scope;
}

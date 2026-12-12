/** 消费原Auth投影的独立运营读权与当前企业集合；不登记权限、不生成身份、不授企业写权。 */
import { MultimodalError } from "../../contracts";
export interface PlatformOperationsReadAccess {
  operationsRead?: boolean;
  operationsPermissions?: readonly "platform-operations:read"[];
  operationsEnterpriseIds?: readonly string[];
}
export function assertOperationsEnterprises(access: PlatformOperationsReadAccess & { dataScope: string }, enterpriseIds: readonly string[]) {
  if (!access.operationsRead || !access.operationsPermissions?.includes("platform-operations:read") || access.dataScope !== "all"
    || !access.operationsEnterpriseIds || enterpriseIds.some(id => !access.operationsEnterpriseIds!.includes(id)))
    throw new MultimodalError("denied", "缺少当前独立运营读权或原企业范围");
}

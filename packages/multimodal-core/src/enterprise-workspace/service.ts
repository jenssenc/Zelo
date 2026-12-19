/** 同一认证事务读取当前用户的有效岗位。建档、同组织或曾经任职均不代表当前成员。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { multimodalNative, type MultimodalSqlTransaction } from "../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../service";
import { assertOperationsEnterprises } from "../reporting/operations/access";
import { Id } from "../enterprise-contracts";
import { requirePlatformOperations } from "../operations-sources";
import { OperationsEnterpriseProfile, WorkplaceScope } from "./contracts";
import { multimodalSql as mmSql } from "../postgres-sql";


type Row = { tenantId:string; userId:string; enterpriseId:string; legalName:string; state:string; role:string;
  revision:bigint|number; membershipRevision:bigint|number; organizationId:string|null; createdBy:string };
const denied = () => new MultimodalError("denied","当前后台账号的企业岗位或数据范围已变化，请重新进入");

export class EnterpriseWorkspaceService {
  constructor(private readonly execution: MultimodalExecution,
    private readonly native: (store: MultimodalRepository) => MultimodalSqlTransaction) {}
  profile(principal: CorePrincipal, enterpriseId: string) {
    Id.parse(enterpriseId);
    if (principal.audience !== "operator") throw denied();
    return this.execution.run({principal,permission:"platform-operations:read",purpose:"business"}, async (store,access) => {
      requirePlatformOperations(access);
      if (!access.enterpriseRead || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId) throw denied();
      assertOperationsEnterprises(access,[enterpriseId]);
      const enterprise = await store.find(enterpriseId);
      if (!enterprise || enterprise.id !== enterpriseId || enterprise.tenantId !== access.tenantId) throw denied();
      const {tenantId,id,legalName,creditCode,contactName,contactPhone,state,revision,createdAt,updatedAt} = enterprise;
      const profile = OperationsEnterpriseProfile.parse({
        tenantId,id,legalName,creditCode,contactName,contactPhone,state,revision,createdAt,updatedAt
      });
      await access.revalidate?.();
      return profile;
    });
  }
  current(principal: CorePrincipal) {
    if (principal.audience !== "operator") throw denied();
    return this.execution.run({principal, permission:"enterprise:read", purpose:"business"}, async (store, access) => {
      const { tenantId,userId,dataScope,organizationId } = access;
      if (tenantId !== principal.tenantId || userId !== principal.subjectId || !access.enterpriseRead
        || (dataScope === "organization" && !organizationId) || !["own","organization","all"].includes(dataScope)) throw denied();
      if (access.operationsRead) assertOperationsEnterprises(access, []);
      const platform = Boolean(access.globalRead || access.supervisionRead || access.operationsRead);
      if (platform && dataScope !== "all") throw denied();
      // 直接从成员关系起查，不读取申请队列，不受上次筛选、页码和客户档案影响。
      const rows = await this.native(store).$queryRaw<Row[]>(mmSql`SELECT e.tenant_id AS "tenantId",m.user_id AS "userId",
        e.id AS "enterpriseId",e.legal_name AS "legalName",e.state,e.revision,m.revision AS "membershipRevision",
        e.created_by AS "createdBy",e.organization_id AS "organizationId",m.role
        FROM "multimodal_enterprise_members" m JOIN "multimodal_enterprises" e
          ON e.tenant_id=m.tenant_id AND e.id=m.enterprise_id
        WHERE m.tenant_id=${tenantId} AND m.user_id=${userId} AND m.active=TRUE AND e.state IN ('active','suspended')
          AND (${dataScope}='all' OR (${dataScope}='own' AND e.created_by=${userId})
            OR (${dataScope}='organization' AND e.organization_id=${organizationId}))
        ORDER BY e.legal_name,e.id`);
      if (new Set(rows.map(r=>r.enterpriseId)).size!==rows.length) throw denied();
      const scope = WorkplaceScope.parse({tenantId,userId,platform,rows:rows.map(row=>{
        if (row.tenantId!==tenantId || row.userId!==userId || dataScope==="own" && row.createdBy!==userId
          || dataScope==="organization" && row.organizationId!==organizationId) throw denied();
        return {enterpriseId:row.enterpriseId,legalName:row.legalName,state:row.state,role:row.role,
          revision:Number(row.revision),membershipRevision:Number(row.membershipRevision)};
      })});
      await access.revalidate?.();
      return scope;
    });
  }
}

export function createWorkspaceServices({execution}:{execution:MultimodalExecution}) {
  return {enterpriseWorkspace:new EnterpriseWorkspaceService(execution,multimodalNative)};
}

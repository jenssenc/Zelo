/** 受原企业执行器的租户写锁保护，组织核定与证据、全域原号及审计一并提交。 */
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalSql as sql } from "../postgres-sql";
import { findMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex } from "../operation-index";
import { OrganizationRecord } from "./contracts";
import type { OrganizationRepository } from "./service";

const mismatch=()=>new MultimodalError("state_conflict","企业组织核定记录不一致");
export function organizationRepository(tx:MultimodalSqlTransaction,tenant:string,
  audit:(record:OrganizationRecord,hash:string)=>Promise<void>):OrganizationRepository {
  return {
    async operation(enterpriseId,operationId,actor,fp) {
      const index=await findMultimodalOperationIndex(tx,tenant,operationId);
      if(!index) return;
      if(String(index.storageKind)!=="enterprise_organization" || index.actorId!==actor || index.enterpriseId!==enterpriseId
        || fp && index.fingerprint!==fp) throw new MultimodalError("operation_conflict","请核对原操作、办理人及核定内容");
      const [row]=await tx.$queryRaw<{body:unknown;revision:number|bigint}[]>(sql`SELECT body,revision
        FROM "multimodal_enterprise_organization_records" WHERE tenant_id=${tenant} AND enterprise_id=${enterpriseId}
        AND operation_id=${operationId}`);
      if(!row) throw mismatch();
      const v=OrganizationRecord.parse(typeof row.body==="string"?JSON.parse(row.body):row.body);
      if(v.actorId!==actor || v.tenantId!==tenant || v.enterpriseId!==enterpriseId || v.operationId!==operationId
        || v.revision!==Number(row.revision) || v.organization.id!==index.result?.organizationId
        || v.revision!==index.result.revision) throw mismatch();
      return v;
    },
    async pendingStaff(id) {
      const rows=await tx.$queryRaw<{id:string}[]>(sql`SELECT r.id FROM "multimodal_staff_requests" r
        WHERE r.tenant_id=${tenant} AND r.enterprise_id=${id} AND r.state IN ('pending','inviting','assigning')
        AND NOT EXISTS (SELECT 1 FROM "multimodal_staff_requests" n
          WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.revision>r.revision) LIMIT 1`);
      return rows.length>0;
    },
    async save(record,e,fingerprint) {
      const v=OrganizationRecord.parse(record), kind=MultimodalOperationStorage.safeParse("enterprise_organization");
      if(!kind.success) throw new MultimodalError("state_conflict","企业组织核定尚未登记");
      if(e.tenantId!==tenant || v.tenantId!==tenant || e.id!==v.enterpriseId || e.revision!==v.revision
        || e.organizationId!==v.organization.id || e.updatedAt!==v.confirmedAt) throw mismatch();
      const count=await tx.$executeRaw(sql`UPDATE "multimodal_enterprises" SET organization_id=${v.organization.id},
        revision=${v.revision},updated_at=${new Date(v.confirmedAt)}
        WHERE tenant_id=${tenant} AND id=${v.enterpriseId} AND revision=${v.revision-1}
          AND organization_id IS NOT DISTINCT FROM ${v.previousOrganizationId} AND state IN ('approved','active')`);
      if(count!==1) throw new MultimodalError("revision_conflict","企业资料已变化，请重新读取");
      await saveMultimodalOperationIndex(tx,tenant,kind.data,{enterpriseId:e.id,enterprise:e,
        operationId:v.operationId,actorId:v.actorId,fingerprint});
      const added=await tx.$executeRaw(sql`INSERT INTO "multimodal_enterprise_organization_records"
        (tenant_id,operation_id,enterprise_id,revision,body)
        VALUES (${tenant},${v.operationId},${v.enterpriseId},${v.revision},CAST(${JSON.stringify(v)} AS JSONB))`);
      if(added!==1) throw mismatch();
      await audit(v,fingerprint);
    }
  };
}

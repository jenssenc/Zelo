/** 在本次租户事务中追加材料和审核版本。末版筛选先于待审过滤，独立原号必须与该版主体一致。 */
import { MultimodalError } from "../contracts";
import type { Enterprise } from "../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalSql as sql } from "../postgres-sql";
import { findMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex } from "../operation-index";
import { requiredMaterials, Verification, type Subject } from "./contracts";
import { AccountRecord } from "../portal/account-applications/contracts";
type Row={enterprise_id:string;party_id:string;revision:number|bigint;operation_id:string;state:string;body:unknown};
const conflict=()=>new MultimodalError("operation_conflict","请核对原认证操作及主体");
export function verificationRepository(tx:MultimodalSqlTransaction,tenantId:string) {
  const decode=(row:Row)=>{
    const v=Verification.parse(typeof row.body==="string"?JSON.parse(row.body):row.body);
    if(v.tenantId!==tenantId || v.enterpriseId!==row.enterprise_id || v.partyId!==row.party_id
      || v.revision!==Number(row.revision) || v.operationId!==row.operation_id || v.state!==row.state
      || (v.state==="pending")!==(v.actorId===v.applicantId)
      || (v.state==="pending" ? v.message!==null || v.evidence!==null : !v.message || !v.evidence))throw conflict();
    const kinds=requiredMaterials(v.kind);
    if(v.documents.length!==kinds.length || kinds.some(kind=>!v.documents.some(d=>d.kind===kind))
      || new Set(v.documents.map(d=>d.proof.fileId)).size!==kinds.length
      || new Set(v.documents.map(d=>d.proof.sha256)).size!==kinds.length)throw conflict();
    return v;
  };
  const checked=async(row:Row)=>{
    const v=decode(row),index=await findMultimodalOperationIndex(tx,tenantId,v.operationId);
    if(!index || String(index.storageKind)!=="customer_verification" || index.actorId!==v.actorId
      || index.enterpriseId!==v.enterpriseId)throw conflict();
    return v;
  };
  return {
    // 个人客户不能由联系手机、同名、业务员或组织管理员岗位推定本人。
    async personalOwner(s:Subject,legalName:string) {
      const rows=await tx.$queryRaw<{body:unknown;operation_id:string;source_sha256:string}[]>(sql`
        SELECT r.body,r.operation_id,r.source_sha256 FROM "multimodal_portal_account_requests" r
        WHERE r.tenant_id=${tenantId} AND r.kind='individual' AND r.state='bound'
          AND COALESCE(r.body #>> '{binding,enterpriseId}', jsonb_typeof(r.body #> '{binding,enterpriseId}'))=${s.enterpriseId}
          AND COALESCE(r.body #>> '{binding,partyId}', jsonb_typeof(r.body #> '{binding,partyId}'))=${s.partyId}
          AND NOT EXISTS (SELECT 1 FROM "multimodal_portal_account_requests" n WHERE n.tenant_id=r.tenant_id
            AND n.id=r.id AND n.revision>r.revision)`);
      const owners=new Map<string,number>();
      for(const row of rows) {
        const v=AccountRecord.parse(typeof row.body==="string"?JSON.parse(row.body):row.body),b=v.binding;
        if(!b || v.tenantId!==tenantId || v.operationId!==row.operation_id || v.state!=="bound"
          || v.applicantType!=="individual" || b.enterpriseId!==s.enterpriseId || b.partyId!==s.partyId
          || v.applicantId && b.userId!==v.applicantId)throw conflict();
        if(v.submitted.entityName!==legalName)continue;
        const index=await findMultimodalOperationIndex(tx,tenantId,v.operationId);
        if(!index || String(index.storageKind)!=="portal_application" || index.actorId!==v.reviewer
          || index.fingerprint!==row.source_sha256)throw conflict();
        owners.set(b.userId,Math.max(owners.get(b.userId)??0,b.memberRevision));
      }
      return owners;
    },
    async subjects(userId:string) {
      return tx.$queryRaw<Subject[]>(sql`SELECT m.enterprise_id AS "enterpriseId",m.party_id AS "partyId"
        FROM "multimodal_customer_members" m WHERE m.tenant_id=${tenantId} AND m.user_id=${userId}
        AND (m.body #> '{active}')=to_jsonb(true) ORDER BY m.enterprise_id,m.party_id`);
    },
    async current(s:Subject) {
      const [r]=await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_customer_verifications"
        WHERE tenant_id=${tenantId} AND enterprise_id=${s.enterpriseId} AND party_id=${s.partyId} ORDER BY revision DESC LIMIT 1`);
      return r && checked(r);
    },
    async pending(after?:Subject) {
      const rows=await tx.$queryRaw<Row[]>(sql`SELECT r.* FROM "multimodal_customer_verifications" r
        WHERE r.tenant_id=${tenantId} AND r.state='pending'
          AND (r.enterprise_id,r.party_id)>(${after?.enterpriseId??""},${after?.partyId??""})
          AND NOT EXISTS (SELECT 1 FROM "multimodal_customer_verifications" n WHERE n.tenant_id=r.tenant_id
            AND n.enterprise_id=r.enterprise_id AND n.party_id=r.party_id AND n.revision>r.revision)
        ORDER BY r.enterprise_id,r.party_id LIMIT 100`);
      return rows.map(decode);
    },
    async original(op:string,actor:string,fingerprint?:string) {
      const index=await findMultimodalOperationIndex(tx,tenantId,op);
      if(!index)return;
      if(String(index.storageKind)!=="customer_verification" || index.actorId!==actor
        || fingerprint && index.fingerprint!==fingerprint)throw conflict();
      const [row]=await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_customer_verifications"
        WHERE tenant_id=${tenantId} AND operation_id=${op}`);
      const v=row && decode(row);
      if(!v || v.operationId!==op || v.actorId!==actor || v.enterpriseId!==index.enterpriseId)throw conflict();
      return v;
    },
    async append(enterprise:Enterprise,value:Verification,fingerprint:string) {
      const v=Verification.parse(value),kind=MultimodalOperationStorage.safeParse("customer_verification");
      if(!kind.success || v.tenantId!==tenantId || enterprise.id!==v.enterpriseId || enterprise.tenantId!==tenantId)
        throw new MultimodalError("state_conflict","请核对认证操作索引登记及服务企业");
      await saveMultimodalOperationIndex(tx,tenantId,kind.data,{actorId:v.actorId,operationId:v.operationId,
        enterpriseId:v.enterpriseId,enterprise,fingerprint});
      const n=await tx.$executeRaw(sql`INSERT INTO "multimodal_customer_verifications"
        (tenant_id,enterprise_id,party_id,revision,operation_id,state,body)
        VALUES (${tenantId},${v.enterpriseId},${v.partyId},${v.revision},${v.operationId},${v.state},CAST(${JSON.stringify(v)} AS JSONB))`);
      if(n!==1)throw new MultimodalError("state_conflict","认证版本未写入");
    }
  };
}
export type VerificationRepository=ReturnType<typeof verificationRepository>;

/** 只向货主指定的在岗服务企业提供已核准的建档字段。建档、成员授权及开通确认分别留在原服务。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { multimodalSql as sql } from "../../postgres-sql";
import type { Enterprise } from "../../enterprise-contracts";
import type { MultimodalRepository } from "../../service";
import { Id, MultimodalError } from "../../contracts";
import type { Party } from "../../directory-contracts";
import { findMultimodalOperationIndex } from "../../operation-index";
import { AccountRecord, CustomerRegistration, RegistrationQueue } from "./contracts";
import type { ApplicationContext } from "./services";

const unavailable=()=>new MultimodalError("state_conflict","请核对原核准记录、指定企业及现有客户档案");
const denied=()=>new MultimodalError("denied","需本企业客户管理岗位及资料读写权限");
export function registrationStore(tx:MultimodalSqlTransaction,tenantId:string) {
  return {
    async pending(enterpriseId:string,after?:string) {
      const rows=await tx.$queryRaw<{id:string}[]>(sql`SELECT r.id FROM "multimodal_portal_account_requests" r
        WHERE r.tenant_id=${tenantId} AND r.kind IN ('individual','enterprise') AND r.state='approved'
          AND COALESCE(r.body #>> '{serviceEnterpriseId}', jsonb_typeof(r.body #> '{serviceEnterpriseId}'))=${enterpriseId} AND r.id>${after??""}
          AND NOT EXISTS (SELECT 1 FROM "multimodal_portal_account_requests" n WHERE n.tenant_id=r.tenant_id
            AND n.id=r.id AND n.revision>r.revision)
          AND NOT EXISTS (SELECT 1 FROM "multimodal_customer_registrations" c WHERE c.tenant_id=r.tenant_id AND c.application_id=r.id)
        ORDER BY r.id LIMIT 21`);
      return rows.map(row=>Id.parse(row.id));
    },
    async read(enterprise:Enterprise,applicationNo:string) {
      if(enterprise.tenantId!==tenantId || enterprise.state!=="active")throw denied();
      type Source={body:unknown;revision:bigint|number;operation_id:string;source_sha256:string;kind:string;state:string};
      const [row]=await tx.$queryRaw<Source[]>(sql`SELECT r.* FROM "multimodal_portal_account_requests" r
        WHERE r.tenant_id=${tenantId} AND r.id=${applicationNo}
          AND NOT EXISTS (SELECT 1 FROM "multimodal_customer_registrations" c WHERE c.tenant_id=r.tenant_id AND c.application_id=r.id)
        ORDER BY r.revision DESC LIMIT 1`);
      if(!row || row.state!=="approved")throw unavailable();
      const v=AccountRecord.parse(typeof row.body==="string"?JSON.parse(row.body):row.body),data=v.submitted;
      if(v.state!=="approved" || v.binding || !v.reviewer || !v.evidence || v.applicationNo!==applicationNo
        || v.tenantId!==tenantId || v.serviceEnterpriseId!==enterprise.id || data.serviceCode!==enterprise.creditCode
        || v.operationId!==row.operation_id || v.revision!==Number(row.revision) || v.applicantType!==row.kind
        || v.applicantType!==data.applicantType || data.applicantType==="carrier"
        || (data.applicantType==="enterprise")!==!!data.registrationCode)throw unavailable();
      const original=await findMultimodalOperationIndex(tx,tenantId,v.operationId);
      if(!original || String(original.storageKind)!=="portal_application" || original.actorId!==v.reviewer
        || original.fingerprint!==row.source_sha256)throw unavailable();
      // 同名个人不自动合并。姓名和电话相同的记录交企业先回原档核实。
      const code=data.registrationCode??null;
      const [existing]=await tx.$queryRaw<{id:string}[]>(sql`SELECT id FROM "multimodal_parties"
        WHERE tenant_id=${tenantId} AND enterprise_id=${enterprise.id} AND kind='customer' AND state<>'deleted'
          AND (registration_code=${code} OR (${code}::text IS NULL AND registration_code IS NULL AND legal_name=${data.entityName}
            AND COALESCE(body #>> '{contactPhone}', jsonb_typeof(body #> '{contactPhone}'))=${data.phone}))
        ORDER BY id LIMIT 1`);
      return CustomerRegistration.parse({applicationNo,revision:v.revision,enterpriseId:enterprise.id,approvedAt:v.updatedAt,
        entityKind:code?"organization":"individual",registrationCode:code,legalName:data.entityName,
        contactName:data.contactName,contactPhone:data.phone,existingPartyId:existing?.id??null});
    },
    async record(approval:CustomerRegistration,party:Party,operationId:string) {
      const original=await findMultimodalOperationIndex(tx,tenantId,operationId);
      if(!original || original.storageKind!=="legacy" || original.enterpriseId!==party.enterpriseId
        || original.actorId!==party.createdBy || party.tenantId!==tenantId || party.enterpriseId!==approval.enterpriseId
        || party.kind!=="customer" || party.revision!==1 || party.state!=="draft")throw unavailable();
      const changed=await tx.$executeRaw(sql`INSERT INTO "multimodal_customer_registrations"
        (tenant_id,application_id,approval_revision,enterprise_id,party_id,operation_id)
        VALUES (${tenantId},${approval.applicationNo},${approval.revision},${party.enterpriseId},${party.id},${operationId})`);
      if(changed!==1)throw unavailable();
    },
    async partyId(applicationNo:string) {
      const [row]=await tx.$queryRaw<{party_id:string}[]>(sql`SELECT party_id FROM "multimodal_customer_registrations"
        WHERE tenant_id=${tenantId} AND application_id=${applicationNo}`);
      return row && Id.parse(row.party_id);
    }
  };
}
export type RegistrationStore=ReturnType<typeof registrationStore>;

export function customerRegistrationQueue(ctx:Pick<ApplicationContext,"execution"|"directory">,
  repo:(store:MultimodalRepository,tenant:string)=>RegistrationStore) {
  return (p:CorePrincipal,enterpriseId:string,after?:string)=>{
    Id.parse(enterpriseId);Id.optional().parse(after);
    return ctx.execution.run({principal:p,permission:"parties:manage",purpose:"business"},async(store,a)=>{
      if(p.audience!=="operator" || a.userId!==p.subjectId || a.tenantId!==p.tenantId || a.supervisionRead
        || !a.enterpriseRead || !a.directoryPermissions?.includes("parties:manage"))throw denied();
      await ctx.directory.assertReadIn(store,a,enterpriseId,"parties:read");
      const ent=await store.find(enterpriseId);
      if(!ent || ent.tenantId!==a.tenantId || ent.id!==enterpriseId || ent.state!=="active"
        || !(await store.members(enterpriseId)).some(m=>m.userId===a.userId && m.enterpriseId===enterpriseId
          && m.active && (m.role==="administrator" || m.role==="business")))throw denied();
      const source=repo(store,a.tenantId),ids=await source.pending(enterpriseId,after),rows=[];
      for(const id of ids.slice(0,20))rows.push(await source.read(ent,id));
      await a.revalidate?.();
      return RegistrationQueue.parse({rows,next:ids.length>20?ids[19]:null});
    });
  };
}

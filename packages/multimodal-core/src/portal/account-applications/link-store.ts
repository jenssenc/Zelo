/** 原租户锁内的不可变申请版本。客户意向使用独立收据，关联结果引用目录原操作，不再占第二个操作号。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import { multimodalSql as sql } from "../../postgres-sql";
import { MultimodalError } from "../../contracts";
import { findMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex } from "../../operation-index";
import { LinkRecord } from "./link-contracts";
import { registrationStore, type RegistrationStore } from "./registration";

export interface LinkStore {
  registrations:RegistrationStore;
  recordIds(userId:string,enterpriseId:string,partyId:string,kind:"order"|"quote",after?:string):Promise<string[]>;
  current(number:string):Promise<LinkRecord|undefined>;
  pending(userId:string,enterpriseId:string,role:LinkRecord["role"],registrationCode:string|null):Promise<LinkRecord|undefined>;
  original(operationId:string,userId:string,fingerprint?:string):Promise<LinkRecord|undefined>;
  page(userId:string,after?:string):Promise<LinkRecord[]>;
  append(value:LinkRecord):Promise<void>;
}
type Row={request_no:string;revision:number|bigint;operation_id:string;user_id:string;enterprise_id:string;state:string;body:unknown};
const conflict=()=>new MultimodalError("operation_conflict","请核对原客户关联申请及操作记录");
export function linkStore(tx:MultimodalSqlTransaction,tenantId:string):LinkStore {
  const decode=(r:Row)=>{
    const v=LinkRecord.parse(typeof r.body==="string"?JSON.parse(r.body):r.body);
    if(v.tenantId!==tenantId || v.number!==r.request_no || v.userId!==r.user_id || v.enterpriseId!==r.enterprise_id
      || v.operationId!==r.operation_id || v.state!==r.state || Number(r.revision)!==(v.state==="pending"?1:2)
      || (v.state==="bound")!==(v.partyId!==null) || v.state!=="bound" && v.userId!==v.actorId)throw conflict();
    return v;
  };
  return {
    registrations:registrationStore(tx,tenantId),
    async recordIds(userId,enterpriseId,partyId,kind,after) {
      // 不把同服务企业中另一客户、同组织同事或未发布的报价算入本页和后续游标。
      const rows=await tx.$queryRaw<{id:string}[]>(sql`SELECT c.id FROM "multimodal_order_records" c
        JOIN "multimodal_order_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
        WHERE c.tenant_id=${tenantId} AND c.enterprise_id=${enterpriseId} AND c.customer_id=${partyId}
          AND c.requester_user_id=${userId} AND c.kind=${kind} AND c.id>${after??""}
          AND (c.kind='order' OR (c.state IN ('approved','accepted','expired','superseded')
            AND jsonb_typeof(v.body #> '{value,releasedAt}')='string'))
        ORDER BY c.id LIMIT 21`);
      return rows.map(r=>r.id);
    },
    async pending(userId,enterpriseId,role,registrationCode) {
      // 只在原租户写锁中用于新递件。单位用法定代码，个人用本人身份，不按可改的名称判定。
      const [row]=await tx.$queryRaw<Row[]>(sql`SELECT r.* FROM "multimodal_customer_link_requests" r
        WHERE r.tenant_id=${tenantId} AND r.user_id=${userId} AND r.enterprise_id=${enterpriseId}
          AND r.state='pending' AND COALESCE(r.body #>> '{role}', jsonb_typeof(r.body #> '{role}'))=${role}
          AND ((${registrationCode}::text IS NULL AND jsonb_typeof(r.body #> '{registrationCode}')='null')
            OR COALESCE(r.body #>> '{registrationCode}', jsonb_typeof(r.body #> '{registrationCode}'))=${registrationCode})
          AND NOT EXISTS(SELECT 1 FROM "multimodal_customer_link_requests" n WHERE n.tenant_id=r.tenant_id
            AND n.request_no=r.request_no AND n.revision>r.revision)
        ORDER BY r.request_no LIMIT 1`);
      return row && decode(row);
    },
    async current(number) {
      const [row]=await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_customer_link_requests"
        WHERE tenant_id=${tenantId} AND request_no=${number} ORDER BY revision DESC LIMIT 1`);
      return row && decode(row);
    },
    async original(op,userId,fp) {
      const index=await findMultimodalOperationIndex(tx,tenantId,op);
      if(!index)return;
      if(String(index.storageKind)!=="customer_link" || index.actorId!==userId || fp && index.fingerprint!==fp)throw conflict();
      const [row]=await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_customer_link_requests"
        WHERE tenant_id=${tenantId} AND operation_id=${op}`);
      const v=row && decode(row);
      if(!v || v.userId!==userId || v.operationId!==op || v.state==="bound" || v.fingerprint!==index.fingerprint)throw conflict();
      return v;
    },
    async page(userId,after) {
      const cursor=after??"";
      const rows=await tx.$queryRaw<Row[]>(sql`SELECT r.* FROM "multimodal_customer_link_requests" r
        WHERE r.tenant_id=${tenantId} AND r.user_id=${userId} AND r.request_no>${cursor}
          AND NOT EXISTS (SELECT 1 FROM "multimodal_customer_link_requests" n WHERE n.tenant_id=r.tenant_id
            AND n.request_no=r.request_no AND n.revision>r.revision)
        ORDER BY r.request_no LIMIT 21`);
      return rows.map(decode);
    },
    async append(input) {
      const v=LinkRecord.parse(input);
      if(v.tenantId!==tenantId)throw conflict();
      if(v.state!=="bound") {
        const kind=MultimodalOperationStorage.safeParse("customer_link");
        if(!kind.success || v.userId!==v.actorId || v.partyId!==null)throw conflict();
        await saveMultimodalOperationIndex(tx,tenantId,kind.data,{actorId:v.userId,operationId:v.operationId,
          fingerprint:v.fingerprint,enterpriseId:null,enterprise:null});
      } else {
        const prior=await findMultimodalOperationIndex(tx,tenantId,v.operationId);
        if(!v.partyId || !prior || prior.storageKind!=="legacy" || prior.actorId!==v.actorId
          || prior.fingerprint!==v.fingerprint || prior.enterpriseId!==v.enterpriseId)throw conflict();
      }
      const changed=await tx.$executeRaw(sql`INSERT INTO "multimodal_customer_link_requests"
        (tenant_id,request_no,revision,enterprise_id,user_id,operation_id,state,body)
        VALUES (${tenantId},${v.number},${v.state==="pending"?1:2},${v.enterpriseId},${v.userId},${v.operationId},${v.state},CAST(${JSON.stringify(v)} AS JSONB))`);
      if(changed!==1)throw conflict();
    }
  };
}

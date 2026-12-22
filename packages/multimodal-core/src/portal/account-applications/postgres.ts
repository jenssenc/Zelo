/** 复用宿主原租户事务。匿名提交不虚构操作账号，审核动作沿统一索引和原审计。 */
import type { z } from "zod";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { multimodalInstantSql as sql } from "../../postgres-sql";
import { findMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex } from "../../operation-index";
import { AccountRecord, type AccountQuery } from "./contracts";
export interface IntakeRepository {
  serviceEnterprise(code:string):Promise<string|undefined>;
  current(id:string):Promise<AccountRecord|undefined>;
  version(id:string,revision:number):Promise<AccountRecord|undefined>;
  sources(v:AccountRecord,after?:string):Promise<string[]>;
  original(operationId:string,actor:string|null,fingerprint?:string,submission?:boolean):Promise<AccountRecord|undefined>;
  mine(userId:string|null,visitorRef:string,after?:string):Promise<{current:AccountRecord;submitted:AccountRecord}[]>;
  existing(userId:string|null,visitorRef:string,kind:AccountRecord["applicantType"],code:string|null,
    except?:string):Promise<{current:AccountRecord;submitted:AccountRecord}|undefined>;
  page(q:z.infer<typeof AccountQuery>):Promise<{rows:AccountRecord[];total:number}>;
  append(v:AccountRecord,fingerprint:string):Promise<void>;
}
type Row = {id:string;revision:number|bigint;operation_id:string;source_sha256:string;kind:string;state:string;body:unknown;applicant_id:string|null};
const bad = () => new MultimodalError("state_conflict","原申请与提交记录不一致");
export function accountRepository(tx:MultimodalSqlTransaction,tenant:string,
  audit:(value:AccountRecord,hash:string)=>Promise<void>):IntakeRepository {
  function decode(row:Row) {
    const v = AccountRecord.parse(typeof row.body==="string"?JSON.parse(row.body):row.body);
    if (v.tenantId!==tenant || v.applicationNo!==row.id || v.revision!==Number(row.revision) || v.operationId!==row.operation_id
      || v.submitted.applicantType!==row.kind || v.applicantType!==row.kind || v.state!==row.state
      || !!v.serviceEnterpriseId!==!!v.submitted.serviceCode || v.serviceEnterpriseId && v.applicantType==="carrier"
      || (v.state==="bound")!==!!v.binding || (v.state==="returned" || v.state==="rejected")!==!!v.reason
      || (v.applicantId??null)!==row.applicant_id || (v.state==="submitted")!==(v.reviewer===null)) throw bad();
    return v;
  }
  async function withSubmission(row:Row) {
    const current=decode(row);
    if(current.state==="submitted")return {current,submitted:current};
    // 审核决定的操作号只属于经办人，申请人恢复用最近一次递件号。
    const [source]=await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_portal_account_requests"
      WHERE tenant_id=${tenant} AND id=${row.id} AND state='submitted' ORDER BY revision DESC LIMIT 1`);
    if(!source)throw bad();
    return {current,submitted:decode(source)};
  }
  return {
    async serviceEnterprise(code) {
      const rows=await tx.$queryRaw<{id:string}[]>(sql`SELECT id FROM "multimodal_enterprises"
        WHERE tenant_id=${tenant} AND credit_code=${code} AND state='active' LIMIT 2`);
      return rows.length===1?rows[0].id:undefined;
    },
    // 只定位当前申请完全匹配的原动作。结果仍回原仓储核收据、权限、版本和实际账号。
    async sources(v,after) {
      if(v.state!=="approved" || v.tenantId!==tenant) throw bad();
      const data=v.submitted, cursor=after??"", code=data.registrationCode??null;
      type Source={op:string};
      const rows=data.applicantType==="carrier"
        ? await tx.$queryRaw<Source[]>(sql`SELECT o.operation_id AS op
          FROM "multimodal_enterprises" e JOIN "multimodal_operations" o ON o.tenant_id=e.tenant_id AND o.enterprise_id=e.id
          WHERE e.tenant_id=${tenant} AND e.state='active' AND e.credit_code=${code} AND e.legal_name=${data.entityName}
            AND e.contact_name=${data.contactName} AND e.contact_phone=${data.phone} AND o.operation_id>${cursor}
            AND COALESCE(o.result #>> '{administratorId}', jsonb_typeof(o.result #> '{administratorId}'))=e.administrator_id
            AND COALESCE(o.result #>> '{state}', jsonb_typeof(o.result #> '{state}'))='active'
            AND o.customer_member_result IS NULL AND o.member_result IS NULL AND o.invoice_result IS NULL
            AND o.settlement_result IS NULL AND o.party_result IS NULL AND o.account_result IS NULL
            AND o.qualification_result IS NULL AND o.reporting_result IS NULL AND o.billing_result IS NULL AND o.benefits_result IS NULL
          ORDER BY o.operation_id LIMIT 21`)
        : await tx.$queryRaw<Source[]>(sql`SELECT o.operation_id AS op
          FROM "multimodal_parties" p JOIN "multimodal_customer_members" m
            ON m.tenant_id=p.tenant_id AND m.enterprise_id=p.enterprise_id AND m.party_id=p.id
          JOIN "multimodal_operations" o ON o.tenant_id=m.tenant_id AND o.enterprise_id=m.enterprise_id
            AND COALESCE(o.customer_member_result #>> '{partyId}', jsonb_typeof(o.customer_member_result #> '{partyId}'))=m.party_id
            AND COALESCE(o.customer_member_result #>> '{userId}', jsonb_typeof(o.customer_member_result #> '{userId}'))=m.user_id
            AND (o.customer_member_result #> '{revision}')=to_jsonb(m.revision)
          WHERE p.tenant_id=${tenant} AND p.kind='customer' AND p.state='active' AND p.legal_name=${data.entityName}
            AND (${code}::text IS NULL OR p.registration_code=${code})
            AND COALESCE(p.body #>> '{contactName}', jsonb_typeof(p.body #> '{contactName}'))=${data.contactName}
            AND COALESCE(p.body #>> '{contactPhone}', jsonb_typeof(p.body #> '{contactPhone}'))=${data.phone}
            AND o.operation_id>${cursor}
          ORDER BY o.operation_id LIMIT 21`);
      return rows.map(r=>r.op);
    },
    async version(id,revision) {
      const [row]=await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_portal_account_requests"
        WHERE tenant_id=${tenant} AND id=${id} AND revision=${revision}`);
      return row && decode(row);
    },
    async current(id) {
      const [row] = await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_portal_account_requests"
        WHERE tenant_id=${tenant} AND id=${id} ORDER BY revision DESC LIMIT 1`);
      return row && decode(row);
    },
    async existing(userId,visitorRef,kind,code,except) {
      // 原租户写锁内只匹配每单末版。不能先排除驳回再取末版，否则旧待审记录会永久挡住重办。
      const [row]=await tx.$queryRaw<Row[]>(sql`SELECT r.* FROM "multimodal_portal_account_requests" r
        WHERE r.tenant_id=${tenant} AND r.applicant_id IS NOT DISTINCT FROM ${userId} AND r.kind=${kind}
          AND COALESCE(r.body #>> '{visitorRef}', jsonb_typeof(r.body #> '{visitorRef}'))=${visitorRef}
          AND r.id<>${except??""} AND r.state IN ('submitted','returned','approved','bound')
          AND (${kind}='individual' OR COALESCE(r.body #>> '{submitted,registrationCode}', jsonb_typeof(r.body #> '{submitted,registrationCode}'))=${code})
          AND NOT EXISTS (SELECT 1 FROM "multimodal_portal_account_requests" n
            WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.revision>r.revision)
        ORDER BY r.updated_at DESC,r.id LIMIT 1`);
      return row?withSubmission(row):undefined;
    },
    async mine(userId,visitorRef,after) {
      const rows=await tx.$queryRaw<Row[]>(sql`SELECT r.* FROM "multimodal_portal_account_requests" r
        WHERE r.tenant_id=${tenant} AND r.applicant_id IS NOT DISTINCT FROM ${userId} AND r.id>${after??""}
        AND COALESCE(r.body #>> '{visitorRef}', jsonb_typeof(r.body #> '{visitorRef}'))=${visitorRef}
        AND NOT EXISTS (SELECT 1 FROM "multimodal_portal_account_requests" n
          WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.revision>r.revision)
        ORDER BY r.id LIMIT 21`);
      const results=[];
      for(const row of rows)results.push(await withSubmission(row));
      return results;
    },
    async original(op,actor,fp,submission=false) {
      const [row] = await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_portal_account_requests"
        WHERE tenant_id=${tenant} AND operation_id=${op}`);
      if (actor !== null) {
        const index = await findMultimodalOperationIndex(tx,tenant,op);
        if (index && (String(index.storageKind)!=="portal_application" || index.actorId!==actor || index.fingerprint!==row?.source_sha256)) throw bad();
        if (!index && row) throw bad();
      }
      if (!row) return;
      const v=decode(row);
      if ((submission ? v.state!=="submitted" || (v.applicantId??null)!==actor : v.reviewer===null || v.reviewer!==actor)
        || fp && fp!==row.source_sha256) throw new MultimodalError("operation_conflict","请核对申请原号与原内容");
      return v;
    },
    async page({kind,state,offset,limit}) {
      const carrier = kind==="carrier", status=state??null;
      const [count]=await tx.$queryRaw<{n:bigint}[]>(sql`SELECT COUNT(*) AS n FROM "multimodal_portal_account_requests" r
        WHERE r.tenant_id=${tenant} AND (r.kind='carrier')=${carrier} AND (${status}::text IS NULL OR r.state=${status})
        AND NOT EXISTS (SELECT 1 FROM "multimodal_portal_account_requests" n WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.revision>r.revision)`);
      const rows=await tx.$queryRaw<Row[]>(sql`SELECT r.* FROM "multimodal_portal_account_requests" r
        WHERE r.tenant_id=${tenant} AND (r.kind='carrier')=${carrier} AND (${status}::text IS NULL OR r.state=${status})
        AND NOT EXISTS (SELECT 1 FROM "multimodal_portal_account_requests" n WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.revision>r.revision)
        ORDER BY r.updated_at DESC,r.id LIMIT ${limit} OFFSET ${offset}`);
      return {total:Number(count.n),rows:rows.map(decode)};
    },
    async append(v,fp) {
      AccountRecord.parse(v);
      if (v.tenantId!==tenant) throw bad();
      const actorId=v.reviewer??v.applicantId;
      if (actorId!==undefined) {
        const kind=MultimodalOperationStorage.safeParse("portal_application");
        if (!kind.success) throw bad();
        await saveMultimodalOperationIndex(tx,tenant,kind.data,{actorId,enterprise:null,enterpriseId:null,
          operationId:v.operationId,fingerprint:fp});
      }
      const n=await tx.$executeRaw(sql`INSERT INTO "multimodal_portal_account_requests"
        (tenant_id,id,revision,operation_id,kind,state,source_sha256,updated_at,body,applicant_id)
        VALUES (${tenant},${v.applicationNo},${v.revision},${v.operationId},${v.submitted.applicantType},${v.state},${fp},${new Date(v.updatedAt)},CAST(${JSON.stringify(v)} AS JSONB),${v.applicantId??null})`);
      if(n!==1) throw bad();
      await audit(v,fp);
    }
  };
}

/** 在原租户写锁内读写申请，不另开事务。队列必须先选每单末版，再筛状态。 */
import type { z } from "zod";
import { MultimodalError } from "../contracts";
import type { Enterprise } from "../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalInstantSql as sql } from "../postgres-sql";
import { findMultimodalOperationIndex, MultimodalOperationStorage, saveMultimodalOperationIndex } from "../operation-index";
import { StaffRequest, type StaffQuery } from "./contracts";

export interface StaffRepository {
  firstInProgress(enterpriseId:string):Promise<StaffRequest|undefined>;
  hasOpen(enterprise: string, email: string, phone: string): Promise<boolean>;
  current(id: string): Promise<StaffRequest | undefined>;
  history(enterpriseId:string,id:string,revision:number,offset:number):Promise<StaffRequest[]>;
  operation(id: string, actor: string, fingerprint?: string): Promise<StaffRequest | undefined>;
  page(enterprise: string | null, query: z.infer<typeof StaffQuery>): Promise<{rows: StaffRequest[];total: number}>;
  append(value: StaffRequest, enterprise: Enterprise, fingerprint: string): Promise<void>;
}
type Row = { id: string; revision: number | bigint; enterprise_id: string; operation_id: string; state: string; body: unknown };
export function staffRepository(tx: MultimodalSqlTransaction, tenant: string, audit: (value: StaffRequest, hash: string) => Promise<void>): StaffRepository {
  function decode(row: Row) {
    const v = StaffRequest.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (v.tenantId !== tenant || v.id !== row.id || v.revision !== Number(row.revision) || v.enterpriseId !== row.enterprise_id
      || v.operationId !== row.operation_id || v.state !== row.state) throw new MultimodalError("state_conflict", "员工申请与原记录不一致");
    return v;
  }
  return {
    async firstInProgress(id) {
      // 按企业互斥。更换联系邮箱不能并发发出第二份首位管理员邀请。
      const rows=await tx.$queryRaw<Row[]>(sql`SELECT r.* FROM "multimodal_staff_requests" r
        WHERE r.tenant_id=${tenant} AND r.enterprise_id=${id} AND r.state IN ('inviting','assigning')
        AND COALESCE(r.body #>> '{firstAdministrator}', jsonb_typeof(r.body #> '{firstAdministrator}'))='true'
        AND NOT EXISTS (SELECT 1 FROM "multimodal_staff_requests" n WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.revision>r.revision)
        LIMIT 2`);
      if(rows.length>1)throw new MultimodalError("state_conflict","请先核对首位管理员的在办记录");
      return rows[0] && decode(rows[0]);
    },
    async hasOpen(enterprise, email, phone) {
      const [row] = await tx.$queryRaw<{id:string}[]>(sql`SELECT r.id FROM "multimodal_staff_requests" r
        WHERE r.tenant_id=${tenant} AND r.enterprise_id=${enterprise} AND r.state IN ('pending','inviting','assigning')
        AND (COALESCE(r.body #>> '{email}', jsonb_typeof(r.body #> '{email}'))=${email} OR COALESCE(r.body #>> '{phone}', jsonb_typeof(r.body #> '{phone}'))=${phone})
        AND NOT EXISTS (SELECT 1 FROM "multimodal_staff_requests" n WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.revision>r.revision) LIMIT 1`);
      return Boolean(row);
    },
    async current(id) {
      const [row] = await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_staff_requests" WHERE tenant_id=${tenant} AND id=${id} ORDER BY revision DESC LIMIT 1`);
      return row && decode(row);
    },
    async history(enterpriseId,id,revision,offset) {
      const rows=await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_staff_requests" WHERE tenant_id=${tenant}
        AND enterprise_id=${enterpriseId} AND id=${id} AND revision<=${revision-offset} ORDER BY revision DESC LIMIT 10`);
      return rows.map(decode);
    },
    async operation(id, actor, fingerprint) {
      const index = await findMultimodalOperationIndex(tx, tenant, id);
      if (!index) return;
      if (String(index.storageKind) !== "staff_request" || index.actorId !== actor || fingerprint && fingerprint !== index.fingerprint)
        throw new MultimodalError("operation_conflict", "请核对原操作号和办理人");
      const [row] = await tx.$queryRaw<Row[]>(sql`SELECT * FROM "multimodal_staff_requests" WHERE tenant_id=${tenant} AND operation_id=${id}`);
      if (!row) throw new MultimodalError("state_conflict", "缺少原员工申请收据");
      const value = decode(row);
      if (value.actorId !== actor || value.enterpriseId !== index.enterpriseId || value.operationId !== id)
        throw new MultimodalError("denied", "员工申请原收据不一致");
      return value;
    },
    async page(enterprise, {offset,limit,state}) {
      const status = state ?? null;
      const [count] = await tx.$queryRaw<{n: bigint}[]>(sql`SELECT COUNT(*) AS n FROM "multimodal_staff_requests" r
        WHERE r.tenant_id=${tenant} AND (${enterprise}::text IS NULL OR enterprise_id=${enterprise}) AND (${status}::text IS NULL OR state=${status})
        AND (${enterprise}::text IS NULL OR NOT (r.body ? 'firstAdministrator'))
        AND NOT EXISTS (SELECT 1 FROM "multimodal_staff_requests" n WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.revision>r.revision)`);
      const rows = await tx.$queryRaw<Row[]>(sql`SELECT r.* FROM "multimodal_staff_requests" r
        WHERE r.tenant_id=${tenant} AND (${enterprise}::text IS NULL OR enterprise_id=${enterprise}) AND (${status}::text IS NULL OR state=${status})
        AND (${enterprise}::text IS NULL OR NOT (r.body ? 'firstAdministrator'))
        AND NOT EXISTS (SELECT 1 FROM "multimodal_staff_requests" n WHERE n.tenant_id=r.tenant_id AND n.id=r.id AND n.revision>r.revision)
        ORDER BY r.updated_at DESC,r.id LIMIT ${limit} OFFSET ${offset}`);
      return { rows: rows.map(decode), total: Number(count.n) };
    },
    async append(value, enterprise, fingerprint) {
      const v = StaffRequest.parse(value), kind = MultimodalOperationStorage.safeParse("staff_request");
      if (!kind.success || v.tenantId !== tenant || enterprise.tenantId !== tenant || v.enterpriseId !== enterprise.id)
        throw new MultimodalError("state_conflict", "员工开户收据未登记或企业不一致");
      await saveMultimodalOperationIndex(tx, tenant, kind.data, {operationId:v.operationId, actorId:v.actorId, enterpriseId:v.enterpriseId, enterprise, fingerprint});
      const inserted = await tx.$executeRaw(sql`INSERT INTO "multimodal_staff_requests"
        (tenant_id,enterprise_id,id,revision,operation_id,state,updated_at,body)
        VALUES (${tenant},${v.enterpriseId},${v.id},${v.revision},${v.operationId},${v.state},${new Date(v.updatedAt)},CAST(${JSON.stringify(v)} AS JSONB))`);
      if (inserted !== 1) throw new MultimodalError("state_conflict", "员工申请未完整保存");
      await audit(v, fingerprint);
    }
  };
}

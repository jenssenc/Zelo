/** 旧客户标识只用于定位。映射须与不可变合并账一致；读写资格始终由调用方在最终客户重新核定。 */
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CrmError, CrmIdSchema } from "./contracts";
import { CrmContactPointSchema } from "./contact-point-contracts";

const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
const MAX_DEPTH = 32, MAX_ORIGINS = 500;
type MarkerRow = { id: string; value: unknown };
function marker(row: MarkerRow, tenantId: string) {
  const value = json(row.value);
  if (!value || typeof value !== "object" || value.id !== row.id || value.tenantId !== tenantId)
    throw new CrmError("state_conflict", "客户定位与原记录不一致");
  const target = value.mergedIntoId;
  if (target === undefined) return undefined;
  if (typeof value.mergedAt !== "string" || !Number.isFinite(Date.parse(value.mergedAt)))
    throw new CrmError("state_conflict", "客户合并标记缺少原提交时间");
  return { targetId: CrmIdSchema.parse(target), at: value.mergedAt };
}
async function verify(tx: CoreHostSqlTransaction, tenantId: string, id: string, target: { targetId: string; at: string }) {
  // 只有确有新标记才查询新表；早期数据版本仍沿原 JSON 读取，无新表依赖。
  const [row] = await tx.$queryRaw<Array<{ targetId: string; at: Date }>>`SELECT "target_id" AS "targetId","created_at" AS at
    FROM "crm_customer_merge_results" WHERE "tenant_id"=${tenantId} AND "source_id"=${id}`;
  if (!row || row.targetId !== target.targetId || !(row.at instanceof Date) || row.at.toISOString() !== target.at)
    throw new CrmError("state_conflict", "旧客户标识与原合并映射不一致");
}
export async function resolveCrmCustomerId(tx: CoreHostSqlTransaction, tenantId: string, inputId: string): Promise<string | undefined> {
  CrmIdSchema.parse(tenantId); let id = CrmIdSchema.parse(inputId); const visited = new Set<string>();
  for (let depth = 0; depth <= MAX_DEPTH; depth++) {
    if (visited.has(id)) throw new CrmError("state_conflict", "客户合并映射存在循环"); visited.add(id);
    const [row] = await tx.$queryRaw<MarkerRow[]>`SELECT id,value FROM "crm_customers" WHERE "tenant_id"=${tenantId} AND id=${id}`;
    if (!row) return undefined;
    const next = marker(row, tenantId); if (!next) return id;
    await verify(tx, tenantId, id, next); id = next.targetId;
  }
  throw new CrmError("state_conflict", "客户合并映射超过可核定深度");
}
export async function isCrmCustomerOrigin(tx: CoreHostSqlTransaction, tenantId: string, originalId: string, currentId: string) {
  return originalId === currentId || await resolveCrmCustomerId(tx, tenantId, originalId) === currentId;
}
/** 仅为原联系点收据定位；随后须在当前客户/联系人关系核点读权，不能凭旧点建立触达资格。 */
export async function resolveCrmMergedPointId(tx: CoreHostSqlTransaction, tenantId: string, inputId: string): Promise<string | undefined> {
  let id = CrmIdSchema.parse(inputId); const visited = new Set<string>();
  for (let depth = 0; depth <= MAX_DEPTH; depth++) {
    if (visited.has(id)) throw new CrmError("state_conflict", "联系点合并映射存在循环"); visited.add(id);
    const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_contact_points" WHERE "tenant_id"=${tenantId} AND id=${id}`;
    if (!row) return undefined;
    const point = CrmContactPointSchema.parse(json(row.value));
    if (point.id !== id) throw new CrmError("state_conflict", "原联系点标识不一致");
    if (!point.mergedIntoId) return id;
    const [proof] = await tx.$queryRaw<Array<{ targetId: string; mergeId: string }>>`SELECT "target_point_id" AS "targetId","merge_id" AS "mergeId"
      FROM "crm_customer_merge_point_mappings" WHERE "tenant_id"=${tenantId} AND "source_point_id"=${id}`;
    if (!proof || proof.targetId !== point.mergedIntoId || proof.mergeId !== point.customerMerge?.mergeId || !point.retiredAt)
      throw new CrmError("state_conflict", "原联系点与不可变合并证明不一致");
    id = proof.targetId;
  }
  throw new CrmError("state_conflict", "联系点合并映射超过可核定深度");
}
/** 已获最终客户资格后才能调用；只供原冻结历史/文件查询，不向客户端暴露完整旧标识集合。 */
export async function crmCustomerOriginIds(tx: CoreHostSqlTransaction, tenantId: string, currentId: string, asOf?: string): Promise<string[]> {
  CrmIdSchema.parse(currentId);
  const rows = await tx.$queryRaw<Array<MarkerRow & { depth: number | bigint }>>`WITH RECURSIVE origins AS (
    SELECT id,value,0 AS depth FROM "crm_customers" WHERE "tenant_id"=${tenantId} AND id=${currentId}
    UNION ALL SELECT c.id,c.value,o.depth+1 FROM "crm_customers" c JOIN origins o
      ON (c.value #>> '{mergedIntoId}')=o.id
      WHERE c."tenant_id"=${tenantId} AND o.depth<${MAX_DEPTH}
  ) SELECT id,value,depth FROM origins ORDER BY depth,id LIMIT ${MAX_ORIGINS + 1}`;
  if (!rows.length || rows.length > MAX_ORIGINS || rows.some(row => Number(row.depth) >= MAX_DEPTH)
    || new Set(rows.map(row => row.id)).size !== rows.length)
    throw new CrmError("state_conflict", "原客户标识集合超过完整核定范围或存在循环");
  const targets = rows.map(row => ({ row, target: marker(row, tenantId) }));
  if (targets[0].row.id !== currentId || targets[0].target) throw new CrmError("state_conflict", "历史读取必须以最终客户为主关联");
  if (rows.length > 1) {
    const proofs = await tx.$queryRaw<Array<{ sourceId: string; targetId: string; at: Date }>>(sql`SELECT "source_id" AS "sourceId","target_id" AS "targetId","created_at" AS at
      FROM "crm_customer_merge_results" WHERE "tenant_id"=${tenantId} AND "source_id" IN (${join(rows.slice(1).map(row => row.id))})`);
    for (const { row, target } of targets.slice(1)) {
      const proof = proofs.find(proof => proof.sourceId === row.id);
      if (!target || !proof || proof.targetId !== target.targetId || !rows.some(row => row.id === proof.targetId)
        || !(proof.at instanceof Date) || proof.at.toISOString() !== target.at)
        throw new CrmError("state_conflict", "原客户标识集合与合并证明不一致");
    }
  }
  if (!asOf) return rows.map(row => row.id);
  const allowed = new Set([currentId]);
  for (const { row, target } of targets.slice(1)) if (target && allowed.has(target.targetId) && target.at <= asOf) allowed.add(row.id);
  return [...allowed];
}

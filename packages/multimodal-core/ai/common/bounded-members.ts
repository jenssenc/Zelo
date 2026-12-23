/** 给原MM02成员读取加SQL行上限；只替换读取仓储，业务可见性/岗位判断仍由原服务执行。 */
import { EnterpriseMemberSchema, MultimodalError, type EnterpriseMember } from "../../src/contracts";
import { CustomerMemberSchema } from "../../src/directory-contracts";
import type { MultimodalRepository } from "../../src/service";
import type { MultimodalSqlTransaction } from "../../src/postgres";
const denied = (): never => { throw new MultimodalError("denied", "当前成员资料无法作为有限工具来源，请到原成员页面办理"); };
/** 只能在withCommonCoreSourcesIn核定的原Native内使用。超限拒绝，不用截断集合判定最后一名管理员。 */
export function boundedMemberReadsIn(store: MultimodalRepository, native: MultimodalSqlTransaction, tenantId: string, maxRows: number): MultimodalRepository {
  if (!Number.isSafeInteger(maxRows) || maxRows < 1 || maxRows > 50) return denied();
  const limit = maxRows + 1;
  const members: MultimodalRepository["members"] = async enterpriseId => {
    const rows = await native.$queryRaw<Array<Omit<EnterpriseMember, "active" | "revision" | "updatedAt"> & {
      active: boolean | number; revision: number | bigint; updatedAt: Date | null }>>`
      SELECT "enterprise_id" AS "enterpriseId", "user_id" AS "userId", "role", "active", "evidence", "revision", "updated_at" AS "updatedAt"
      FROM "multimodal_enterprise_members" WHERE "tenant_id"=${tenantId} AND "enterprise_id"=${enterpriseId} ORDER BY "user_id" LIMIT ${limit}`;
    if (rows.length > maxRows) return denied();
    return rows.map(row => {
      if (row.enterpriseId !== enterpriseId || ![true, false, 0, 1].includes(row.active)) return denied();
      return EnterpriseMemberSchema.parse({ ...row, active: row.active === true || row.active === 1,
        revision: Number(row.revision), updatedAt: row.updatedAt?.toISOString() ?? null });
    });
  };
  const customerMembers: MultimodalRepository["directory"]["customerMembers"] = async (enterpriseId, partyId) => {
    const rows = await native.$queryRaw<Array<{ userId: string; revision: number | bigint; body: unknown }>>`
      SELECT "user_id" AS "userId", "revision", "body" FROM "multimodal_customer_members"
      WHERE "tenant_id"=${tenantId} AND "enterprise_id"=${enterpriseId} AND "party_id"=${partyId} ORDER BY "user_id" LIMIT ${limit}`;
    if (rows.length > maxRows) return denied();
    return rows.map(row => {
      const value = CustomerMemberSchema.parse(row.body);
      if (value.enterpriseId !== enterpriseId || value.partyId !== partyId || value.userId !== row.userId || value.revision !== Number(row.revision)) return denied();
      return value;
    });
  };
  const directory = new Proxy(store.directory, { get(target, key) {
    if (key === "customerMembers") return customerMembers;
    const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value;
  } });
  return new Proxy(store, { get(target, key) {
    if (key === "members") return members;
    if (key === "directory") return directory;
    const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value;
  } });
}

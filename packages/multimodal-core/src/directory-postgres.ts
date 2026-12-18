/** 主体目录仓储仅访问本Core固定表；JSON保存经过合同校验的完整版本，索引列须与原对象一致。 */
import { empty, type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "./postgres-sql";
import { z } from "zod";
import { MultimodalError } from "./contracts";
import { PartySchema, QualificationSchema, AccountSchema, CustomerMemberSchema, type Party, type PartyQuery,
  type Qualification, type SettlementAccount, type CustomerMember } from "./directory-contracts";
import type { DirectoryRepository } from "./directory";
import type { MultimodalSqlTransaction } from "./postgres";
type Indexed = { id: string; revision: bigint | number; body: unknown };
const tables = { qualification: sql`"multimodal_qualifications"`, account: sql`"multimodal_settlement_accounts"` };
export class PostgresDirectoryRepository implements DirectoryRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能写入该主体范围"); }
  private decode<T extends { tenantId: string; enterpriseId: string; id: string; revision: number }>(schema: z.ZodType<T>, row: Indexed, enterpriseId: string) {
    const value = schema.parse(row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.id !== row.id || value.revision !== Number(row.revision))
      throw new Error("主体资料索引与原对象不一致");
    return value;
  }
  async page(enterpriseId: string, query: PartyQuery) {
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`
      WITH visible AS (SELECT id,revision,body FROM "multimodal_parties" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId}
        AND kind=${query.kind} AND state<>'deleted' ${query.state ? sql`AND state=${query.state}` : empty}
        ${query.search ? sql`AND (strpos(legal_name, ${query.search})>0 OR strpos(registration_code, ${query.search})>0)` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY id LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.id`);
    if (!rows.length) throw new Error("主体分页缺少总数观察");
    return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(PartySchema, row, enterpriseId)) };
  }
  async party(enterpriseId: string, id: string) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT id,revision,body FROM "multimodal_parties" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    return rows[0] && this.decode(PartySchema, rows[0], enterpriseId);
  }
  async partiesByCode(enterpriseId: string, kind: Party["kind"], code: string) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT id,revision,body FROM "multimodal_parties" WHERE tenant_id=${this.tenantId}
      AND enterprise_id=${enterpriseId} AND kind=${kind} AND registration_code=${code} AND state<>'deleted'`);
    return rows.map(row => this.decode(PartySchema, row, enterpriseId));
  }
  async saveParty(value: Party, expectedRevision: number) {
    this.write(value.tenantId); PartySchema.parse(value);
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_parties" (tenant_id,enterprise_id,id,kind,legal_name,registration_code,state,revision,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.kind},${value.legalName},${value.registrationCode},${value.state},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_parties" SET legal_name=${value.legalName},registration_code=${value.registrationCode},
        state=${value.state},revision=${value.revision},body=CAST(${JSON.stringify(value)} AS JSONB) WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId}
        AND id=${value.id} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "主体档案已变化");
    }
  }
  async hasReferences(enterpriseId: string, partyId: string) {
    const rows = await this.tx.$queryRaw<Array<{ present: bigint | number }>>(sql`SELECT (
      EXISTS(SELECT 1 FROM "multimodal_qualifications" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND party_id=${partyId}) OR
      EXISTS(SELECT 1 FROM "multimodal_settlement_accounts" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND party_id=${partyId}) OR
      EXISTS(SELECT 1 FROM "multimodal_customer_members" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND party_id=${partyId})
      ) AS present`);
    return rows.length !== 1 || Number(rows[0].present) !== 0;
  }
  private async subjectRows<T extends Qualification | SettlementAccount>(table: Sql, schema: z.ZodType<T>, enterpriseId: string, partyId: string | null) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT id,revision,body FROM ${table} WHERE tenant_id=${this.tenantId}
      AND enterprise_id=${enterpriseId} AND ${partyId === null ? sql`party_id IS NULL` : sql`party_id=${partyId}`} ORDER BY id`);
    return rows.map(row => this.decode(schema, row, enterpriseId));
  }
  private async subjectRow<T extends Qualification | SettlementAccount>(table: Sql, schema: z.ZodType<T>, enterpriseId: string, id: string) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT id,revision,body FROM ${table} WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    return rows[0] && this.decode(schema, rows[0], enterpriseId);
  }
  private async saveSubject(table: Sql, value: Qualification | SettlementAccount, expectedRevision: number) {
    this.write(value.tenantId);
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO ${table} (tenant_id,enterprise_id,id,party_id,state,revision,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.partyId},${value.state},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE ${table} SET state=${value.state},revision=${value.revision},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "资格或账户资料已变化");
    }
  }
  qualifications(enterpriseId: string, partyId: string | null) { return this.subjectRows(tables.qualification, QualificationSchema, enterpriseId, partyId); }
  qualification(enterpriseId: string, id: string) { return this.subjectRow(tables.qualification, QualificationSchema, enterpriseId, id); }
  saveQualification(value: Qualification, revision: number) { return this.saveSubject(tables.qualification, QualificationSchema.parse(value), revision); }
  accounts(enterpriseId: string, partyId: string | null) { return this.subjectRows(tables.account, AccountSchema, enterpriseId, partyId); }
  account(enterpriseId: string, id: string) { return this.subjectRow(tables.account, AccountSchema, enterpriseId, id); }
  saveAccount(value: SettlementAccount, revision: number) { return this.saveSubject(tables.account, AccountSchema.parse(value), revision); }
  async customerMembers(enterpriseId: string, partyId: string) {
    const rows = await this.tx.$queryRaw<Array<{ userId: string; revision: number | bigint; body: unknown }>>(sql`SELECT user_id AS "userId",revision,body
      FROM "multimodal_customer_members" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND party_id=${partyId} ORDER BY user_id`);
    return rows.map(row => {
      const value = CustomerMemberSchema.parse(row.body);
      if (value.enterpriseId !== enterpriseId || value.partyId !== partyId || value.userId !== row.userId || value.revision !== Number(row.revision))
        throw new Error("客户成员索引与关系不一致");
      return value;
    });
  }
  async saveCustomerMember(value: CustomerMember, expectedRevision: number) {
    this.write(); CustomerMemberSchema.parse(value);
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_customer_members" (tenant_id,enterprise_id,party_id,user_id,revision,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.partyId},${value.userId},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_customer_members" SET revision=${value.revision},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND party_id=${value.partyId} AND user_id=${value.userId} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "客户成员关系已变化");
    }
  }
}

/** 仅用caller Native；地址/默认/版本与唯一multimodal_operations一并提交，未接原审计时拒绝成功。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { Address, AddressBook, AddressBookReference, ProfileReceipt, type AddressQuery } from "./contracts";
import type { CustomerProfileRepository, StoredProfileReceipt } from "./ports";
import { bookId } from "./rules";
type Row = { id: string; revision: number | bigint; body: unknown };
type AddressRow = Row & { purpose: string; state: string };
type ReceiptRow = { actorId: string; fingerprint: string; enterpriseId: string | null; result: unknown; profileResult: unknown };
export function decodeProfileReceipt(tenantId: string, operationId: string, row: ReceiptRow): StoredProfileReceipt | undefined {
  if (row.profileResult === null) return;
  const value = ProfileReceipt.parse(row.profileResult);
  if (value.tenantId !== tenantId || value.operationId !== operationId || value.enterpriseId !== row.enterpriseId
    || !row.actorId || !/^[a-f0-9]{64}$/u.test(row.fingerprint)) throw new Error("原资料结果与操作索引不符");
  if (value.profile.kind === "address") {
    const book = value.profile.book;
    if (!book || value.profile.bookRevision === null || value.enterpriseId !== (book.kind === "customer" ? book.enterpriseId : null)) throw new Error("地址结果范围不完整");
  } else if (value.profile.book !== null || value.enterpriseId !== null || value.profile.id !== row.actorId || value.profile.actorAudience !== "client") throw new Error("账户结果归属不符");
  if (value.enterpriseId === null) { if (row.result !== null) throw new Error("个人资料不能带企业快照"); }
  else { const enterprise = EnterpriseSchema.parse(row.result); if (enterprise.tenantId !== tenantId || enterprise.id !== value.enterpriseId) throw new Error("资料原企业快照不符"); }
  return { ...value, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresCustomerProfileRepository implements CustomerProfileRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(receipt: StoredProfileReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能修改资料"); }
  private decodeBook(row: Row) {
    const value = AddressBook.parse(row.body);
    if (value.id !== row.id || value.tenantId !== this.tenantId || value.revision !== Number(row.revision) || value.id !== bookId(this.tenantId, value.owner)) throw new Error("地址簿索引与主体不符");
    return value;
  }
  private decodeAddress(row: AddressRow, owner: string) {
    const value = Address.parse(row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.bookId !== owner || value.revision !== Number(row.revision)
      || value.purpose !== row.purpose || value.state !== row.state) throw new Error("地址索引或归属不符");
    return value;
  }
  async book(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM "multimodal_address_books" WHERE tenant_id=${this.tenantId} AND id=${id}`);
    return rows[0] && this.decodeBook(rows[0]);
  }
  async saveBook(input: AddressBook, expectedRevision: number) {
    const value = AddressBook.parse(input); this.write(value.tenantId);
    if (value.id !== bookId(this.tenantId, value.owner) || value.revision !== expectedRevision + 1) throw new Error("地址簿修订或归属不符");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_address_books" (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_address_books" SET revision=${value.revision},body=CAST(${JSON.stringify(value)} AS JSONB) WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "地址簿默认选择已变化");
    }
  }
  async address(book: string, id: string) {
    const rows = await this.tx.$queryRaw<AddressRow[]>(sql`SELECT id,purpose,state,revision,body FROM "multimodal_addresses" WHERE tenant_id=${this.tenantId} AND book_id=${book} AND id=${id}`);
    return rows[0] && this.decodeAddress(rows[0], book);
  }
  async page(book: string, query: AddressQuery) {
    const where = sql`tenant_id=${this.tenantId} AND book_id=${book} AND state='active' ${query.purpose ? sql`AND purpose=${query.purpose}` : empty}`;
    const counts = await this.tx.$queryRaw<Array<{ total: bigint | number }>>(sql`SELECT COUNT(*)::int AS total FROM "multimodal_addresses" WHERE ${where}`);
    const rows = await this.tx.$queryRaw<AddressRow[]>(sql`SELECT id,purpose,state,revision,body FROM "multimodal_addresses" WHERE ${where} ORDER BY updated_at DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}`);
    return { rows: rows.map(row => this.decodeAddress(row, book)), total: Number(counts[0].total) };
  }
  async saveAddress(input: Address, expectedRevision: number) {
    const value = Address.parse(input); this.write(value.tenantId); if (value.revision !== expectedRevision + 1) throw new Error("地址版本不连续");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_addresses" (tenant_id,book_id,id,purpose,state,revision,updated_at,body)
      VALUES (${this.tenantId},${value.bookId},${value.id},${value.purpose},${value.state},${value.revision},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_addresses" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND book_id=${value.bookId} AND id=${value.id} AND purpose=${value.purpose} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "地址已变化");
    }
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_address_versions" (tenant_id,book_id,id,revision,body) VALUES (${this.tenantId},${value.bookId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  async customerBookCandidates(userId: string, audience: "client" | "operator", supervisor: boolean) {
    const membership = audience === "client" ? sql`EXISTS (SELECT 1 FROM "multimodal_customer_members" m WHERE m.tenant_id=p.tenant_id AND m.enterprise_id=p.enterprise_id
      AND m.party_id=p.id AND m.user_id=${userId} AND (m.body #> '{active}') = 'true'::jsonb)` : supervisor ? sql`TRUE`
      : sql`EXISTS (SELECT 1 FROM "multimodal_enterprise_members" m WHERE m.tenant_id=p.tenant_id AND m.enterprise_id=p.enterprise_id AND m.user_id=${userId} AND m.active=TRUE)`;
    const rows = await this.tx.$queryRaw<Array<{ enterpriseId: string; customerId: string }>>(sql`SELECT p.enterprise_id AS "enterpriseId",p.id AS "customerId" FROM "multimodal_parties" p
      WHERE p.tenant_id=${this.tenantId} AND p.kind='customer' AND p.state<>'deleted' AND COALESCE((p.body #>> '{entityKind}'), jsonb_typeof((p.body #> '{entityKind}')))='organization'
      AND ${membership} ORDER BY p.enterprise_id,p.id LIMIT 500`);
    if (rows.length >= 500) throw new MultimodalError("state_conflict", "客户组织候选超出单次范围，请从指定组织业务入口读取");
    return rows.map(row => AddressBookReference.options[1].parse({ kind: "customer", ...row }));
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<ReceiptRow[]>(sql`SELECT actor_id AS "actorId",fingerprint,enterprise_id AS "enterpriseId",result,customer_profile_result AS "profileResult"
      FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
    if (!rows[0]) {
      if (await hasIndependentMultimodalOperation(this.tx, this.tenantId, operationId)) return { status: "other" as const };
      return { status: "absent" as const };
    }
    await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, rows[0]);
    const receipt = decodeProfileReceipt(this.tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded" as const, receipt } : { status: "other" as const };
  }
  async saveReceipt(value: StoredProfileReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value; ProfileReceipt.parse(receipt);
    const enterprise = value.enterpriseId ? await this.original.enterprise(value.enterpriseId) : null;
    if (value.enterpriseId && (!enterprise || enterprise.tenantId !== this.tenantId || enterprise.id !== value.enterpriseId)) throw new Error("原资料企业快照不可用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, "legacy", { operationId: value.operationId,
      actorId, fingerprint, enterpriseId: value.enterpriseId, enterprise: enterprise ?? null });
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_operations" (tenant_id,operation_id,actor_id,fingerprint,enterprise_id,result,customer_profile_result)
      VALUES (${this.tenantId},${value.operationId},${actorId},${fingerprint},${value.enterpriseId},CAST(${enterprise ? JSON.stringify(enterprise) : null} AS JSONB),CAST(${JSON.stringify(receipt)} AS JSONB))`);
    await this.original.audit(value);
  }
}

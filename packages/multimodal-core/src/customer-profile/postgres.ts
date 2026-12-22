/** 仅用caller Native；地址/默认/版本与唯一multimodal_operations一并提交，未接原审计时拒绝成功。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { assertLegacyMultimodalOperation, hasIndependentMultimodalOperation, saveMultimodalOperationIndex } from "../operation-index";
import { Address, AddressBook, AddressBookReference, ContactVersion, ProfileReceipt, TransferVersion, type AddressQuery, type BookDirectoryQuery, type TransferTarget } from "./contracts";
import type { CustomerProfileRepository, ProfileAccess, StoredProfileReceipt } from "./ports";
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
  private async assertReference(v: TransferVersion) {
    const r = await this.operation(v.operationId);
    if (r.status !== "recorded" || r.receipt.actorId !== v.userId || r.receipt.profile.id !== v.userId
      || r.receipt.profile.kind !== "account" || r.receipt.profile.revision !== String(v.revision)
      || r.receipt.profile.originalReference !== "transfer-reference:" + v.operationId)
      throw new MultimodalError("state_conflict", "请核对原账户引用操作");
  }
  async transferOperation(userId: string, op: string) {
    const [row] = await this.tx.$queryRaw<Row[]>(sql`SELECT operation_id AS id,revision,body FROM "multimodal_transfer_references"
      WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND operation_id=${op}`);
    if (!row) return;
    const v = TransferVersion.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (v.userId !== userId || v.tenantId !== this.tenantId || v.operationId !== op || op !== row.id || v.revision !== Number(row.revision))
      throw new MultimodalError("state_conflict", "原账户引用与当前主体不符");
    return v;
  }
  async transferReference(userId: string, s: TransferTarget) {
    const [row] = await this.tx.$queryRaw<Row[]>(sql`SELECT operation_id AS id,revision,body FROM "multimodal_transfer_references"
      WHERE tenant_id=${this.tenantId} AND user_id=${userId} AND enterprise_id=${s.enterpriseId}
        AND party_id=${s.partyId} AND account_id=${s.accountId} ORDER BY revision DESC LIMIT 1`);
    if (!row) return;
    const v = TransferVersion.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (v.tenantId !== this.tenantId || v.userId !== userId || v.enterpriseId !== s.enterpriseId || v.partyId !== s.partyId
      || v.accountId !== s.accountId || v.revision !== Number(row.revision) || v.operationId !== row.id)
      throw new MultimodalError("state_conflict", "账户引用与当前主体不符");
    await this.assertReference(v);
    return v;
  }
  async appendTransferReference(input: TransferVersion, revision: number) {
    const v = TransferVersion.parse(input);
    this.write(v.tenantId);
    await this.assertReference(v);
    if (v.revision !== revision + 1 || ((await this.transferReference(v.userId, v))?.revision ?? 0) !== revision)
      throw new MultimodalError("revision_conflict", "本人转账账户引用已更新");
    const n = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_transfer_references"
      (tenant_id,user_id,enterprise_id,party_id,account_id,revision,operation_id,body)
      VALUES (${this.tenantId},${v.userId},${v.enterpriseId},${v.partyId},${v.accountId},${v.revision},${v.operationId},CAST(${JSON.stringify(v)} AS JSONB))`);
    if (n !== 1) throw new MultimodalError("state_conflict", "转账账户引用未保存");
  }
  async businessContact(userId: string) {
    const [row] = await this.tx.$queryRaw<Row[]>(sql`SELECT operation_id AS id,revision,body FROM "multimodal_business_contacts"
      WHERE tenant_id=${this.tenantId} AND user_id=${userId} ORDER BY revision DESC LIMIT 1`);
    if (!row) return;
    const value = ContactVersion.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.userId !== userId || value.operationId !== row.id
      || value.revision !== Number(row.revision)) throw new MultimodalError("state_conflict", "原业务资料版本与本人不一致");
    await this.assertContactReceipt(value);
    return value;
  }
  private async assertContactReceipt(value: ContactVersion) {
    const original = await this.operation(value.operationId);
    if (original.status !== "recorded" || original.receipt.actorId !== value.userId
      || original.receipt.profile.kind !== "account" || original.receipt.profile.id !== value.userId
      || original.receipt.profile.originalReference !== "business-contact:" + value.operationId
      || original.receipt.profile.revision !== String(value.revision))
      throw new MultimodalError("state_conflict", "业务联系资料没有对应的本人原操作");
  }
  async appendContact(input: ContactVersion, expectedRevision: number) {
    const v = ContactVersion.parse(input);
    this.write(v.tenantId);
    await this.assertContactReceipt(v);
    if (v.revision !== expectedRevision + 1 || ((await this.businessContact(v.userId))?.revision ?? 0) !== expectedRevision)
      throw new MultimodalError("revision_conflict", "业务资料已更新，请重新核对");
    const n = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_business_contacts" (tenant_id,user_id,revision,operation_id,body)
      VALUES (${this.tenantId},${v.userId},${v.revision},${v.operationId},CAST(${JSON.stringify(v)} AS JSONB))`);
    if (n !== 1) throw new MultimodalError("state_conflict", "联系资料版本未完整保存");
  }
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
  async organizationKeys(userId: string, purpose: "members" | "transfers" | "relationships", after?: { enterpriseId: string; partyId: string }) {
    const role = purpose === "relationships" ? sql`COALESCE((p.body #>> '{entityKind}'), jsonb_typeof((p.body #> '{entityKind}'))) IN ('individual','organization')`
      : purpose === "members" ? sql`COALESCE((m.body #>> '{role}'), jsonb_typeof((m.body #> '{role}')))='administrator'`
      : sql`COALESCE((m.body #>> '{role}'), jsonb_typeof((m.body #> '{role}'))) IN ('administrator','finance')
        AND EXISTS(SELECT 1 FROM "multimodal_settlement_accounts" a WHERE a.tenant_id=m.tenant_id
          AND a.enterprise_id=m.enterprise_id AND a.party_id=m.party_id AND a.state<>'draft')`;
    return this.tx.$queryRaw<Array<{ enterpriseId: string; partyId: string }>>(sql`
      SELECT m.enterprise_id AS "enterpriseId",m.party_id AS "partyId" FROM "multimodal_customer_members" m
      JOIN "multimodal_parties" p ON p.tenant_id=m.tenant_id AND p.enterprise_id=m.enterprise_id AND p.id=m.party_id
      JOIN "multimodal_enterprises" e ON e.tenant_id=m.tenant_id AND e.id=m.enterprise_id
      WHERE m.tenant_id=${this.tenantId} AND m.user_id=${userId} AND (m.body #> '{active}')='true'::jsonb
        AND e.state IN ('active','suspended') AND p.kind='customer' AND p.state<>'deleted'
        ${purpose === "relationships" ? empty : sql`AND COALESCE((p.body #>> '{entityKind}'), jsonb_typeof((p.body #> '{entityKind}')))='organization'`} AND ${role}
        ${after ? sql`AND (m.enterprise_id,m.party_id)>(${after.enterpriseId},${after.partyId})` : empty}
      ORDER BY m.enterprise_id,m.party_id LIMIT 21`);
  }
  async bookDirectory(access: ProfileAccess, audience: "client" | "operator", q: BookDirectoryQuery) {
    if (access.tenantId !== this.tenantId || !access.profilePermissions.includes("addresses:read"))
      throw new MultimodalError("denied", "当前无权查询地址簿");
    const client = audience === "client", supervisor = !client && access.supervisionRead && access.dataScope === "all";
    const members = client ? sql`JOIN "multimodal_customer_members" m ON m.tenant_id=p.tenant_id AND m.enterprise_id=p.enterprise_id
      AND m.party_id=p.id AND m.user_id=${access.userId} AND (m.body #> '{active}')='true'::jsonb`
      : supervisor ? empty : sql`JOIN "multimodal_enterprise_members" m ON m.tenant_id=e.tenant_id AND m.enterprise_id=e.id
        AND m.user_id=${access.userId} AND m.active=TRUE`;
    const scope = client || supervisor || access.dataScope === "all" ? empty : access.dataScope === "own" ? sql`AND e.created_by=${access.userId}`
      : access.dataScope === "organization" && access.organizationId ? sql`AND e.organization_id=${access.organizationId}` : sql`AND FALSE`;
    const role = client ? sql`COALESCE((m.body #>> '{role}'), jsonb_typeof((m.body #> '{role}')))` : sql`m.role`;
    const editable = supervisor || !client && access.supervisionRead || !access.profilePermissions.includes("addresses:manage")
      ? sql`FALSE` : sql`e.state IN ('active','suspended') AND p.state='active' AND ${role} IN ('administrator','business')`;
    type DirRow = { enterpriseId: string | null; customerId: string | null; editable: number | bigint; total: bigint | number };
    const result = await this.tx.$queryRaw<DirRow[]>(sql`WITH visible AS (
      SELECT p.enterprise_id AS "enterpriseId",p.id AS "customerId",CASE WHEN ${editable} THEN 1 ELSE 0 END AS editable
      FROM "multimodal_parties" p JOIN "multimodal_enterprises" e ON e.tenant_id=p.tenant_id AND e.id=p.enterprise_id ${members}
      WHERE p.tenant_id=${this.tenantId} AND p.kind='customer' AND p.state<>'deleted'
      AND COALESCE((p.body #>> '{entityKind}'), jsonb_typeof((p.body #> '{entityKind}')))='organization' ${scope}
      ${q.enterpriseId ? sql`AND e.id=${q.enterpriseId}` : empty}
      ${q.search ? sql`AND (strpos(p.legal_name, ${q.search})>0 OR strpos(e.legal_name, ${q.search})>0)` : empty}),
      matched AS (SELECT * FROM visible ${q.access ? sql`WHERE editable=${q.access === "edit" ? 1 : 0}` : empty})
      SELECT page.*,n.total FROM (SELECT COUNT(*)::int AS total FROM matched) n
      LEFT JOIN (SELECT * FROM matched ORDER BY "enterpriseId","customerId" LIMIT ${q.limit} OFFSET ${q.offset}) page ON TRUE
      ORDER BY page."enterpriseId",page."customerId"`);
    if (!result.length) throw new MultimodalError("state_conflict", "缺少组织地址簿范围");
    return { total: Number(result[0].total), rows: result.flatMap(r => r.enterpriseId && r.customerId
      ? [{ enterpriseId: r.enterpriseId, customerId: r.customerId, canManage: Number(r.editable) === 1 }] : []) };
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

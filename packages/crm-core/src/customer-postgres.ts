import { crmPlatformData } from "./platform-data-port";
/** 客户自有持久化：当前授权、本人范围、Party/Customer、原操作和审计使用同一事务。 */
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import { z } from "zod";
import { CrmError, CrmIdSchema, CrmSourceSchema } from "./contracts";
import { CrmCustomerSchema, CrmPartySchema, CrmCustomerReceiptSchema,
  type CrmCustomer, type CrmParty, type CrmCustomerQuery, type CrmCustomerReceipt } from "./customer-contracts";
import type { CrmCustomerAccess, CrmCustomerExecution, CrmCustomerExecutionRequest,
  CrmCustomerProfileRead, CrmCustomerRepository, CrmStoredCustomerReceipt } from "./customer-ports";
import { resolveCrmCustomerId } from "./customer-merge-location";

export async function crmCustomerProfilePredicate(tx: CoreHostSqlTransaction, tenantId: string, userId: string, mode?: CrmCustomerProfileRead) {
  const current = sql`(c.value #> '{mergedIntoId}') IS NULL`;
  if (mode === "tenant") return current;
  if (mode !== "shared") return sql`${current} AND c."owner_id"=${userId}`;
  const rows = await crmPlatformData(tx).readCurrentCrmAssignment<Array<{ state: string; revision: number | bigint }>>([tenantId, userId]);
  if (rows.length !== 1 || rows[0].state !== "assigned") return sql`${current} AND c."owner_id"=${userId}`;
  const assignmentRevision = rows[0].revision;
  return sql`${current} AND (c."owner_id"=${userId} OR (c.archived=FALSE AND EXISTS (
    SELECT 1 FROM "crm_customer_shares" share
    WHERE share."tenant_id"=c."tenant_id" AND share."customer_id"=c.id AND share."owner_id"=c."owner_id"
      AND share."member_id"=${userId} AND share.enabled=TRUE AND share."assignment_revision"=${assignmentRevision}
  )))`;
}

const json = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;
export interface CrmCustomerPostgresAuthority<Tx extends CoreHostSqlTransaction> {
  readonly standaloneCustomers?: boolean;
  authorize(tx: Tx, request: CrmCustomerExecutionRequest): Promise<CrmCustomerAccess & { revalidate(): Promise<void> }>;
  audit(tx: Tx, receipt: CrmStoredCustomerReceipt): Promise<void>;
  created?(tx: Tx, customer: CrmCustomer, receipt: CrmStoredCustomerReceipt): Promise<void>;
}
export class PostgresCrmCustomerRepository<Tx extends CoreHostSqlTransaction> implements CrmCustomerRepository {
  constructor(readonly tx: Tx, readonly tenantId: string, private readonly audit: (receipt: CrmStoredCustomerReceipt) => Promise<void>,
    private readonly created?: CrmCustomerPostgresAuthority<Tx>["created"], private readonly sharedRead = false) {
    CrmIdSchema.parse(tenantId);
  }
  async list(query: CrmCustomerQuery, ownerId: string, profileRead?: CrmCustomerProfileRead) {
    const search = query.search ?? "", kind = query.kind ?? null, lifecycle = query.lifecycle ?? null;
    const authorized = await crmCustomerProfilePredicate(this.tx, this.tenantId, ownerId, profileRead);
    const criteria = sql`FROM "crm_customers" c WHERE c."tenant_id"=${this.tenantId} AND ${authorized} ${query.includeArchived ? empty : sql`AND c.archived=FALSE`}
        AND (CAST(${kind} AS TEXT) IS NULL OR kind=${kind}) AND (CAST(${lifecycle} AS TEXT) IS NULL OR lifecycle=${lifecycle})
        AND (${search}='' OR strpos(name, ${search})>0)`;
    const rows = await this.tx.$queryRaw<Array<{ value: unknown; ownerId: string }>>(sql`SELECT value,"owner_id" AS "ownerId"
      ${criteria} ORDER BY id LIMIT ${query.limit} OFFSET ${query.offset}`);
    const counts = await this.tx.$queryRaw<Array<{ count: bigint | number }>>(sql`SELECT COUNT(*)::int AS count ${criteria}`);
    return { rows: rows.map(row => this.customerValue(row.value, profileRead ? row.ownerId : ownerId)), total: Number(counts[0].count) };
  }
  private get customerLock() { return this.sharedRead ? sql`FOR SHARE` : sql`FOR UPDATE`; }
  async visibleCustomer(id: string, userId: string, profileRead: CrmCustomerProfileRead) {
    const rows = await this.tx.$queryRaw<Array<{ value: unknown; ownerId: string }>>(sql`SELECT value,"owner_id" AS "ownerId" FROM "crm_customers" c
      WHERE c."tenant_id"=${this.tenantId} AND c.id=${id} AND ${await crmCustomerProfilePredicate(this.tx, this.tenantId, userId, profileRead)} ${this.customerLock}`);
    return rows[0] ? this.customerValue(rows[0].value, rows[0].ownerId) : undefined;
  }
  async customer(id: string, ownerId: string): Promise<CrmCustomer | undefined> {
    const rows = await this.tx.$queryRaw<Array<{ value: unknown }>>(sql`SELECT value FROM "crm_customers"
      WHERE "tenant_id"=${this.tenantId} AND id=${id} AND "owner_id"=${ownerId} ${this.customerLock}`);
    const value = rows[0] ? this.customerValue(rows[0].value, ownerId) : undefined;
    return value?.mergedIntoId ? undefined : value;
  }
  resolveId(id: string) { return resolveCrmCustomerId(this.tx, this.tenantId, id); }
  async sourceChoices() {
    const rows = await this.tx.$queryRaw<Array<{ sources: unknown }>>`SELECT sources FROM "crm_settings" WHERE "tenant_id"=${this.tenantId}`;
    if (!rows[0]) throw new CrmError("not_initialized", "CRM 尚未完成配置");
    return z.array(CrmSourceSchema).min(1).max(100).parse(json(rows[0].sources)).filter(source => source.active)
      .map(({ id, name }) => ({ id, name }));
  }
  async sourceActive(id: string) { return (await this.sourceChoices()).some(source => source.id === id); }
  async create(party: CrmParty, customer: CrmCustomer) {
    const identity = CrmPartySchema.parse(party), value = this.customerValue(customer, customer.ownerId);
    if (identity.tenantId !== this.tenantId || identity.id !== value.partyId || identity.kind !== value.kind)
      throw new CrmError("denied", "客户与主体不属于同一租户及类型");
    await this.tx.$executeRaw`INSERT INTO "crm_parties" ("tenant_id",id,kind,value)
      VALUES (${this.tenantId},${identity.id},${identity.kind},CAST(${JSON.stringify(identity)} AS JSONB))`;
    await this.tx.$executeRaw`INSERT INTO "crm_customers" ("tenant_id",id,"party_id","owner_id",kind,name,lifecycle,archived,revision,value)
      VALUES (${this.tenantId},${value.id},${value.partyId},${value.ownerId},${value.kind},${value.name},${value.lifecycle},
        ${value.archived},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`;
  }
  async update(customer: CrmCustomer, expectedRevision: number) {
    const value = this.customerValue(customer, customer.ownerId);
    if (value.mergedIntoId) throw new CrmError("state_conflict", "已并入客户不能在旧标识上修改");
    const changed = await this.tx.$executeRaw`UPDATE "crm_customers" SET name=${value.name},lifecycle=${value.lifecycle},
      revision=${value.revision},value=CAST(${JSON.stringify(value)} AS JSONB) WHERE "tenant_id"=${this.tenantId} AND id=${value.id}
        AND "owner_id"=${value.ownerId} AND revision=${expectedRevision} AND archived=FALSE AND (value #> '{mergedIntoId}') IS NULL`;
    if (changed !== 1) throw new CrmError("revision_conflict", "客户归属或资料已经变化");
  }
  async receipt(operationId: string): Promise<CrmStoredCustomerReceipt | undefined> {
    const rows = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId",fingerprint,result FROM "crm_customer_operations"
      WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!rows[0]) return;
    return { ...CrmCustomerReceiptSchema.parse(json(rows[0].result)), tenantId: this.tenantId,
      actorId: rows[0].actorId, fingerprint: rows[0].fingerprint };
  }
  async saveReceipt(receipt: CrmStoredCustomerReceipt) {
    if (receipt.tenantId !== this.tenantId) throw new CrmError("denied", "客户原操作不属于当前租户");
    const result = CrmCustomerReceiptSchema.parse({ operationId: receipt.operationId, action: receipt.action,
      customerId: receipt.customerId, revision: receipt.revision });
    await this.tx.$executeRaw`INSERT INTO "crm_customer_operations" ("tenant_id","operation_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${receipt.operationId},${receipt.actorId},${receipt.fingerprint},CAST(${JSON.stringify(result)} AS JSONB))`;
    await this.audit(receipt);
  }
  async handoffCreated(customer: CrmCustomer, receipt: CrmCustomerReceipt) {
    if (!this.created) return;
    const original = await this.receipt(receipt.operationId);
    if (!original || original.action !== "created" || original.customerId !== customer.id || original.revision !== 1)
      throw new CrmError("state_conflict", "客户事件交接缺少同事务的原创建收据");
    await this.created(this.tx, customer, original);
  }
  private customerValue(input: unknown, ownerId: string): CrmCustomer {
    const value = CrmCustomerSchema.parse(json(input));
    if (value.tenantId !== this.tenantId || value.ownerId !== ownerId) throw new CrmError("denied", "客户当前归属不匹配");
    return value;
  }
}
export function createPostgresCrmCustomerExecution<Tx extends CoreHostSqlTransaction>(database: CoreHostSqlClient<Tx>,
  authority: CrmCustomerPostgresAuthority<Tx>): CrmCustomerExecution {
  return { run(request, work) { return database.$transaction(async tx => {
    const access = await authority.authorize(tx, request);
    if (access.tenantId !== request.principal.tenantId || access.userId !== request.principal.subjectId)
      throw new CrmError("denied", "客户事务主体不一致");
    const sharedRead = authority.standaloneCustomers === true && request.action === "read" && request.mutation === false;
    const result = await work(new PostgresCrmCustomerRepository(tx, access.tenantId,
      receipt => authority.audit(tx, receipt), authority.created, sharedRead), access);
    await access.revalidate();
    return result;
  }, { isolationLevel: "ReadCommitted" }); } };
}

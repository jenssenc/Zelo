/** 原报价议价仓储。当前记录与每次原操作快照沿同一 Native，租户和索引不得取自正文。 */
import { multimodalSql as sql } from "../postgres-sql";
import { MultimodalError } from "../contracts";
import { Id } from "../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { decodeMultimodalOperationIndex, findMultimodalOperationIndex, saveMultimodalOperationIndex, type MultimodalOperationIndexRow } from "../operation-index";
import { QuotationNegotiation, QuoteNegotiationReceipt, StoredQuoteNegotiationReceipt, type QuoteNegotiationQuery } from "./contracts";

export const QUOTE_NEGOTIATION_STORAGE = "quote_negotiation" as const;
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const json = (input: unknown): unknown => typeof input === "string" ? JSON.parse(input) : input;
type Scope = { enterpriseId: string; owner?: { quoteId: string; userId: string } };
interface RecordRow {
  id: string; tenantId: string; enterpriseId: string; quoteId: string; quoteRevision: number | bigint; customerUserId: string;
  revision: number | bigint; requestedAt: Date; body: unknown;
}
export interface QuoteNegotiationReceiptRow extends MultimodalOperationIndexRow {
  negotiationReceiptId: string | null; negotiationReceiptRecord: string | null; negotiationReceiptRevision: number | bigint | null;
  negotiationReceiptRecordedAt: Date | null; negotiationReceiptResult: unknown;
}
const columns = sql`tenant_id AS "tenantId", enterprise_id AS "enterpriseId", id, quote_id AS "quoteId", quote_revision AS "quoteRevision",
  customer_user_id AS "customerUserId", revision, requested_at AS "requestedAt", body`;
function checkRecord(input: unknown) {
  const value = QuotationNegotiation.parse(input);
  if ((value.revision === 1) !== (value.reply === null) || value.reply && (
    value.reply.recordedAt < value.requestedAt || value.reply.draft && (value.reply.draft.version <= value.quote.version || value.reply.draft.id === value.quote.id)))
    conflict("原议价的请求、答复和版本关系不一致");
  return value;
}
function canonicalReceipt(input: unknown) {
  const receipt = StoredQuoteNegotiationReceipt.parse(input), value = checkRecord(receipt.value);
  if (receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId || receipt.quoteId !== value.quote.id
    || receipt.negotiationId !== value.id || receipt.revision !== value.revision || receipt.enterprise.id !== value.enterpriseId
    || receipt.enterprise.tenantId !== value.tenantId || (receipt.action === "request" ? value.reply !== null
      || receipt.actorId !== value.customerUserId || receipt.recordedAt !== value.requestedAt
      : !value.reply || receipt.actorId !== value.reply.actorId || receipt.recordedAt !== value.reply.recordedAt))
    conflict("议价原收据与元数据不符");
  return receipt;
}
export function decodeQuoteNegotiationReceipt(tenantId: string, operationId: string, row: QuoteNegotiationReceiptRow) {
  const index = decodeMultimodalOperationIndex(tenantId, operationId, row);
  if (row.negotiationReceiptId === null) {
    if (index.storageKind === QUOTE_NEGOTIATION_STORAGE || [row.negotiationReceiptRecord, row.negotiationReceiptRevision,
      row.negotiationReceiptRecordedAt, row.negotiationReceiptResult].some(value => value !== null)) conflict("议价原索引没有对应收据");
    return;
  }
  const body = QuoteNegotiationReceipt.extend({ value: QuotationNegotiation }).strict().parse(json(row.negotiationReceiptResult));
  if (index.storageKind !== QUOTE_NEGOTIATION_STORAGE || index.enterpriseId !== body.enterpriseId || body.tenantId !== tenantId
    || body.operationId !== operationId || row.negotiationReceiptId !== operationId || row.negotiationReceiptRecord !== body.negotiationId
    || Number(row.negotiationReceiptRevision) !== body.revision || row.negotiationReceiptRecordedAt?.toISOString() !== body.recordedAt)
    conflict("议价独立收据与统一操作号不符");
  return canonicalReceipt({ ...body, actorId: index.actorId, fingerprint: index.fingerprint, enterprise: index.result });
}
export interface QuoteNegotiationRepository {
  page(scope: Scope, query: QuoteNegotiationQuery): Promise<{ rows: QuotationNegotiation[]; hasMore: boolean }>;
  get(enterpriseId: string, id: string): Promise<QuotationNegotiation | undefined>;
  save(value: QuotationNegotiation, expected: 0 | 1): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredQuoteNegotiationReceipt }>;
  saveReceipt(receipt: StoredQuoteNegotiationReceipt): Promise<void>;
}
export class PostgresQuoteNegotiationRepository implements QuoteNegotiationRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly audit: (receipt: StoredQuoteNegotiationReceipt) => Promise<void>) {
    if (!tx || "$transaction" in tx || typeof tx.$queryRaw !== "function" || typeof tx.$executeRaw !== "function")
      throw new MultimodalError("denied", "议价只能参加原 Native 事务");
  }
  private decode(row: RecordRow, scope: Scope) {
    const value = checkRecord(json(row.body));
    if (row.tenantId !== this.tenantId || row.enterpriseId !== scope.enterpriseId || value.tenantId !== row.tenantId
      || value.enterpriseId !== row.enterpriseId || value.id !== row.id || value.quote.id !== row.quoteId || value.quote.revision !== Number(row.quoteRevision)
      || value.customerUserId !== row.customerUserId || value.revision !== Number(row.revision) || row.requestedAt?.toISOString() !== value.requestedAt
      || scope.owner && (scope.owner.quoteId !== row.quoteId || scope.owner.userId !== row.customerUserId)) conflict("原议价存储索引不一致");
    return value;
  }
  async page(scope: Scope, query: QuoteNegotiationQuery) {
    const filter = scope.owner ? sql`AND quote_id=${scope.owner.quoteId} AND customer_user_id=${scope.owner.userId}` : sql``;
    const rows = await this.tx.$queryRaw<RecordRow[]>(sql`SELECT ${columns} FROM "multimodal_quote_negotiations"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${scope.enterpriseId} ${filter}
      ORDER BY requested_at DESC, id DESC LIMIT ${query.limit + 1} OFFSET ${query.offset}`);
    return { rows: rows.slice(0, query.limit).map(row => this.decode(row, scope)), hasMore: rows.length > query.limit };
  }
  async get(enterpriseId: string, id: string) {
    const rows = await this.tx.$queryRaw<RecordRow[]>(sql`SELECT ${columns} FROM "multimodal_quote_negotiations"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    if (rows.length > 1 || rows[0] && rows[0].id !== id) conflict("原议价编号不一致");
    return rows[0] ? this.decode(rows[0], { enterpriseId }) : undefined;
  }
  async save(input: QuotationNegotiation, expected: 0 | 1) {
    const value = checkRecord(input);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可写入该议价");
    if (value.revision !== expected + 1) conflict("原议价修订号不符");
    const body = JSON.stringify(value);
    const affected = expected === 0 ? await this.tx.$executeRaw(sql`INSERT INTO "multimodal_quote_negotiations"
      (tenant_id,enterprise_id,id,quote_id,quote_revision,customer_user_id,revision,requested_at,body)
      VALUES (${value.tenantId},${value.enterpriseId},${value.id},${value.quote.id},${value.quote.revision},${value.customerUserId},${value.revision},${new Date(value.requestedAt)},CAST(${body} AS JSONB))`)
      : await this.tx.$executeRaw(sql`UPDATE "multimodal_quote_negotiations" SET revision=${value.revision},body=CAST(${body} AS JSONB)
        WHERE tenant_id=${value.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expected}
          AND quote_id=${value.quote.id} AND quote_revision=${value.quote.revision} AND customer_user_id=${value.customerUserId}`);
    if (affected !== 1) throw new MultimodalError("revision_conflict", "议价已变化，请重新读取");
  }
  async operation(operationId: string) {
    Id.parse(operationId);
    const index = await findMultimodalOperationIndex(this.tx, this.tenantId, operationId);
    if (!index) return { status: "absent" } as const;
    if (index.storageKind !== QUOTE_NEGOTIATION_STORAGE) return { status: "other" } as const;
    const rows = await this.tx.$queryRaw<QuoteNegotiationReceiptRow[]>(sql`SELECT o.tenant_id AS "operationTenantId",o.operation_id AS "operationId",
      o.actor_id AS "actorId",o.request_sha256 AS fingerprint,o.enterprise_id AS "enterpriseId",o.enterprise_snapshot AS result,o.storage_kind AS "storageKind",
      r.operation_id AS "negotiationReceiptId",r.negotiation_id AS "negotiationReceiptRecord",r.revision AS "negotiationReceiptRevision",
      r.recorded_at AS "negotiationReceiptRecordedAt",r.result_json AS "negotiationReceiptResult"
      FROM "multimodal_operation_index" o JOIN "multimodal_quote_negotiation_receipts" r ON r.tenant_id=o.tenant_id AND r.operation_id=o.operation_id
      WHERE o.tenant_id=${this.tenantId} AND o.operation_id=${operationId}`);
    const receipt = rows.length === 1 ? decodeQuoteNegotiationReceipt(this.tenantId, operationId, rows[0]) : undefined;
    if (!receipt) return conflict("议价原操作号存在，收据缺失或不唯一");
    return { status: "recorded", receipt } as const;
  }
  async saveReceipt(input: StoredQuoteNegotiationReceipt) {
    const receipt = canonicalReceipt(input);
    if (!this.writable || receipt.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可写议价收据");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, QUOTE_NEGOTIATION_STORAGE, receipt);
    const { actorId: _actor, fingerprint: _fingerprint, enterprise: _enterprise, ...body } = receipt;
    const written = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_quote_negotiation_receipts"
      (tenant_id,enterprise_id,operation_id,negotiation_id,revision,recorded_at,result_json)
      VALUES (${receipt.tenantId},${receipt.enterpriseId},${receipt.operationId},${receipt.negotiationId},${receipt.revision},${new Date(receipt.recordedAt)},CAST(${JSON.stringify(body)} AS JSONB))`);
    if (written !== 1) conflict("议价原收据未完整保存");
    await this.audit(receipt);
  }
}

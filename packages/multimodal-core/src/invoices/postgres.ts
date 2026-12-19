/** 票据仓储只使用原租户事务；真实票据及匹配历史只追加，账簿活动版本与申请状态以CAS推进。 */
import { empty, join, type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql, multimodalInstantSql } from "../postgres-sql";
import type { z } from "zod";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { InvoiceAllocationSchema, InvoiceBookSchema, InvoiceCorrectionSchema, InvoiceDocumentSchema, InvoiceEventSchema, InvoiceMatchSchema, InvoiceObservationSchema, InvoiceRequestSchema, InvoiceTranscriptionSchema, VerifiedInvoiceBasisSchema,
  type InvoiceBook, type InvoiceBookQuery, type InvoiceCorrection, type InvoiceDocument, type InvoiceEvent, type InvoiceMatch, type InvoiceObservation, type InvoiceQuery, type InvoiceRequest, type InvoiceTranscription, type VerifiedInvoiceBasis } from "./contracts";
import type { InvoiceRepository } from "./ports";
import { SettlementResultSchema } from "../settlements/contracts";
import type { SettlementReadScope } from "../settlements/list-scope/contracts";
import { invoiceListPredicate } from "./list-scope";
import { assertInvoiceTranscriptionScope, invoiceBookDocument, originalInvoiceBookDocument } from "./documents";
import { assertVerifiedInvoiceBasis } from "./basis";
type Value = InvoiceRequest | InvoiceBook | InvoiceMatch | InvoiceEvent | InvoiceCorrection | InvoiceObservation | InvoiceTranscription | VerifiedInvoiceBasis;
type Row = { id: string; revision: number | bigint; body: unknown };
type Column = [Sql, string | number | Date | null | Sql];
const tables = { request: sql`"multimodal_invoice_requests"`, book: sql`"multimodal_invoice_books"`, match: sql`"multimodal_invoice_matches"`, event: sql`"multimodal_invoice_events"`,
  resolution: sql`"multimodal_invoice_event_resolutions"`, correction: sql`"multimodal_invoice_corrections"`, observation: sql`"multimodal_invoice_observations"`, transcription: sql`"multimodal_invoice_transcriptions"`, basis: sql`"multimodal_invoice_verified_bases"` };
type Kind = keyof typeof tables;
// 原始事件和核实结果保留各自的主键、操作时间及审计，查询按相同账簿和原件范围合并。
const eventHistory = sql`(
  SELECT tenant_id,enterprise_id,id,book_id,document_id,kind,outcome,occurred_at AT TIME ZONE 'UTC' AS occurred_at,
    created_at AT TIME ZONE 'UTC' AS created_at,revision,body FROM "multimodal_invoice_events"
  UNION ALL
  SELECT tenant_id,enterprise_id,id,book_id,document_id,kind,outcome,occurred_at,created_at,revision,body FROM "multimodal_invoice_event_resolutions"
)`;
export class PostgresInvoiceRepository implements InvoiceRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  async verifiedBases(enterpriseId: string, chargeId: string) {
    const values = await this.list("basis", VerifiedInvoiceBasisSchema, enterpriseId, sql`charge_id=${chargeId}`);
    for (const value of values) assertVerifiedInvoiceBasis(value, this.tenantId, enterpriseId, chargeId);
    return values.sort((a, b) => a.version - b.version);
  }
  async basisPayableRevision(enterpriseId: string, chargeId: string, revision: number) {
    const rows = await this.tx.$queryRaw<Array<{ result: unknown }>>(sql`
      SELECT settlement_result AS result FROM "multimodal_operations"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND settlement_result IS NOT NULL
        AND COALESCE((settlement_result #>> '{kind}'), jsonb_typeof((settlement_result #> '{kind}')))='charge'
        AND COALESCE((settlement_result #>> '{value,id}'), jsonb_typeof((settlement_result #> '{value,id}')))=(${chargeId})
        AND COALESCE((settlement_result #>> '{value,revision}'), jsonb_typeof((settlement_result #> '{value,revision}')))=(${String(revision)})
      ORDER BY operation_id LIMIT 1`);
    if (!rows.length) return;
    const result = SettlementResultSchema.parse(rows[0].result);
    if (result.kind !== "charge" || result.value.tenantId !== this.tenantId || result.value.enterpriseId !== enterpriseId
      || result.value.id !== chargeId || result.value.revision !== revision || result.value.direction !== "payable" || result.value.state !== "confirmed")
      throw new MultimodalError("state_conflict", "原采购费用修订与确认收据不符");
    return result.value;
  }
  async appendVerifiedBasis(input: VerifiedInvoiceBasis) {
    const value = VerifiedInvoiceBasisSchema.parse(input); this.assertWrite(value); assertVerifiedInvoiceBasis(value, this.tenantId, value.enterpriseId, value.chargeId);
    const previous = (await this.verifiedBases(value.enterpriseId, value.chargeId)).at(-1);
    if (value.version !== (previous?.version ?? 0) + 1 || value.replacesId !== (previous?.id ?? null)) throw new MultimodalError("revision_conflict", "开票依据版本不连续");
    await this.save("basis", value, 0, [[sql`charge_id`, value.chargeId], [sql`version`, value.version], [sql`replaces_id`, value.replacesId], [sql`source_fingerprint`, value.sourceFingerprint]]);
  }
  private decode<Result extends Value>(schema: z.ZodType<Result, z.ZodTypeDef, unknown>, row: Row, enterpriseId: string) {
    const value = schema.parse(row.body);
    if (value.id !== row.id || value.revision !== Number(row.revision) || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId) throw new Error("票据索引与正文范围或修订不符");
    return value;
  }
  private async list<Result extends Value>(kind: Kind, schema: z.ZodType<Result, z.ZodTypeDef, unknown>, enterpriseId: string, predicate: Sql) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM ${tables[kind]} WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND (${predicate}) ORDER BY created_at,id`);
    return rows.map(row => this.decode(schema, row, enterpriseId));
  }
  private async find<Result extends Value>(kind: Kind, schema: z.ZodType<Result, z.ZodTypeDef, unknown>, enterpriseId: string, predicate: Sql) {
    return (await this.list(kind, schema, enterpriseId, predicate))[0];
  }
  private assertWrite(value: { tenantId: string }) { if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能写入该票据范围"); }
  private async save(kind: Kind, value: Value, expectedRevision: number, columns: Column[]) {
    this.assertWrite(value);
    if (value.revision !== expectedRevision + 1) throw new MultimodalError("revision_conflict", "票据修订不连续");
    const fields: Column[] = [...columns, [sql`revision`, value.revision], [sql`updated_at`, new Date(value.updatedAt)], [sql`body`, sql`CAST(${JSON.stringify(value)} AS JSONB)`]];
    const insert = kind === "resolution" ? multimodalInstantSql : sql;
    if (!expectedRevision) await this.tx.$executeRaw(insert`INSERT INTO ${tables[kind]} (tenant_id,enterprise_id,id,created_at,${join(fields.map(([column]) => column))})
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${new Date(value.createdAt)},${join(fields.map(([, field]) => field))})`);
    else {
      const count = await this.tx.$executeRaw(sql`UPDATE ${tables[kind]} SET ${join(fields.map(([column, field]) => sql`${column}=${field}`))}
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expectedRevision}`);
      if (count !== 1) throw new MultimodalError("revision_conflict", "票据记录已变化");
    }
  }
  private immutable(previous: Value, value: Value, mutable: string[]) {
    const exclude = new Set(["revision", "updatedAt", "updatedBy", ...mutable]);
    const content = (record: Value) => JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key]) => !exclude.has(key))));
    if (content(previous) !== content(value)) throw new MultimodalError("state_conflict", "已确认原票据或外发依据不可覆盖");
  }
  private async page<Result extends InvoiceRequest | InvoiceBook | InvoiceObservation>(kind: "request" | "book" | "observation", schema: z.ZodType<Result, z.ZodTypeDef, unknown>, enterpriseId: string, query: InvoiceQuery, filter: Sql, scope?: SettlementReadScope) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT invoice_row.* FROM ${tables[kind]} invoice_row
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} ${filter}
      ${scope ? sql`AND ${invoiceListPredicate(kind, this.tenantId, enterpriseId, scope)}` : empty}
      ${query.counterpartyId ? sql`AND counterparty_id=${query.counterpartyId}` : empty} ${query.search ? sql`AND strpos(id, ${query.search})>0` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY created_at DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.created_at DESC,page.id DESC`);
    if (!rows.length) throw new Error("票据分页缺少同范围总数");
    return { rows: rows.filter(row => row.id).map(row => this.decode(schema, row, enterpriseId)), total: Number(rows[0].total) };
  }
  requests(enterpriseId: string, query: InvoiceQuery, scope?: SettlementReadScope) {
    return this.page("request", InvoiceRequestSchema, enterpriseId, query, sql`${query.direction === "incoming" ? sql`AND 1=0` : empty}
      ${query.chargeId ? sql`AND id IN (SELECT request_id FROM "multimodal_invoice_request_lines" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND charge_id=${query.chargeId})` : empty}`, scope);
  }
  request(enterpriseId: string, id: string) { return this.find("request", InvoiceRequestSchema, enterpriseId, sql`id=${id}`); }
  chargeRequests(enterpriseId: string, chargeId: string) {
    return this.list("request", InvoiceRequestSchema, enterpriseId, sql`id IN (SELECT request_id FROM "multimodal_invoice_request_lines" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND charge_id=${chargeId})`);
  }
  async saveRequest(value: InvoiceRequest, expectedRevision: number) {
    InvoiceRequestSchema.parse(value); let updateLines = !expectedRevision;
    if (!expectedRevision && value.state !== "draft") throw new MultimodalError("state_conflict", "新申请须先为草稿");
    if (expectedRevision) {
      const previous = await this.request(value.enterpriseId, value.id);
      if (!previous || previous.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "原申请修订已变化");
      if (["completed", "failed", "withdrawn"].includes(previous.state)) throw new MultimodalError("state_conflict", "原申请已终结，不能覆盖历史");
      updateLines = ["draft", "returned"].includes(previous.state) && value.state === "draft";
      if (JSON.stringify(previous.reissue) !== JSON.stringify(value.reissue)) throw new MultimodalError("state_conflict", "原蓝票重开的红冲来源不能改写");
      if (!updateLines) this.immutable(previous, value, ["state", "redConfirmation", "externalOperationId", "externalReference", "resultEvidence", "documentId"]);
      if (previous.externalOperationId && previous.externalOperationId !== value.externalOperationId) throw new MultimodalError("state_conflict", "外发操作号不能变更或清除");
    }
    await this.save("request", value, expectedRevision, [[sql`counterparty_id`, value.counterpartyId], [sql`colour`, value.colour], [sql`state`, value.state],
      [sql`external_operation_id`, value.externalOperationId], [sql`document_id`, value.documentId]]);
    if (updateLines) {
      if (expectedRevision) await this.tx.$executeRaw(sql`DELETE FROM "multimodal_invoice_request_lines" WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND request_id=${value.id}`);
      for (const [index, line] of value.lines.entries()) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_invoice_request_lines" (tenant_id,enterprise_id,request_id,line_number,charge_id,original_allocation_id,original_document_id)
        VALUES (${this.tenantId},${value.enterpriseId},${value.id},${index},${line.chargeId},${line.originalAllocationId},${line.rawOriginal?.documentId ?? null})`);
    }
  }
  private decodeDocument(row: { id: string; identity_key: string; body: unknown }) {
    const value = InvoiceDocumentSchema.parse(row.body);
    if (value.id !== row.id || value.tenantId !== this.tenantId || value.identityKey !== row.identity_key) throw new Error("真实票据索引与原文不符"); return value;
  }
  async document(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; identity_key: string; body: unknown }>>(sql`SELECT id,identity_key,body FROM "multimodal_invoice_documents" WHERE tenant_id=${this.tenantId} AND id=${id}`);
    return rows[0] ? this.decodeDocument(rows[0]) : undefined;
  }
  async documentByIdentity(identityKey: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; identity_key: string; body: unknown }>>(sql`SELECT id,identity_key,body FROM "multimodal_invoice_documents" WHERE tenant_id=${this.tenantId} AND identity_key=${identityKey}`);
    return rows[0] ? this.decodeDocument(rows[0]) : undefined;
  }
  async documentVoided(id: string, cutoff?: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT id FROM ${eventHistory} ev WHERE tenant_id=${this.tenantId}
      AND document_id=${id} AND kind='legal_void' AND outcome='confirmed'
      ${cutoff ? multimodalInstantSql`AND occurred_at<=${new Date(cutoff)} AND created_at<=${new Date(cutoff)}` : empty} LIMIT 1`);
    return Boolean(rows[0]);
  }
  async documentHasRed(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ document_id: string }>>(sql`SELECT document_id FROM "multimodal_invoice_document_lines"
      WHERE tenant_id=${this.tenantId} AND original_document_id=${id} AND colour='red' LIMIT 1`);
    return Boolean(rows[0]);
  }
  async documentRedIds(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ document_id: string }>>(sql`SELECT DISTINCT document_id FROM "multimodal_invoice_document_lines"
      WHERE tenant_id=${this.tenantId} AND original_document_id=${id} AND colour='red' ORDER BY document_id`);
    return rows.map(row => row.document_id);
  }
  async documentRedPending(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>(sql`SELECT r.id FROM "multimodal_invoice_requests" r
      INNER JOIN "multimodal_invoice_request_lines" line ON line.tenant_id=r.tenant_id AND line.enterprise_id=r.enterprise_id AND line.request_id=r.id
      LEFT JOIN "multimodal_invoice_allocations" a ON a.tenant_id=line.tenant_id AND a.enterprise_id=line.enterprise_id AND a.id=line.original_allocation_id
      WHERE r.tenant_id=${this.tenantId} AND r.colour='red' AND r.state IN ('approved','issuing','unknown')
      AND (line.original_document_id=${id} OR a.document_id=${id}) LIMIT 1`);
    return Boolean(rows[0]);
  }
  async appendDocument(value: InvoiceDocument) {
    InvoiceDocumentSchema.parse(value); this.assertWrite(value);
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_invoice_documents" (tenant_id,id,identity_key,fingerprint,created_at,body)
      VALUES (${this.tenantId},${value.id},${value.identityKey},${value.fingerprint},${new Date(value.registeredAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    for (const line of value.lines) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_invoice_document_lines" (tenant_id,document_id,line_id,colour,original_document_id,original_line_id)
      VALUES (${this.tenantId},${value.id},${line.lineId},${value.colour},${line.originalDocumentId},${line.originalLineId})`);
  }
  books(enterpriseId: string, query: InvoiceBookQuery, scope?: SettlementReadScope) {
    return this.page("book", InvoiceBookSchema, enterpriseId, query, sql`${query.direction ? sql`AND direction=${query.direction}` : empty}
      ${query.requestId ? sql`AND request_id=${query.requestId}` : empty}
      ${query.chargeId ? sql`AND id IN (SELECT book_id FROM "multimodal_invoice_book_charges" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND charge_id=${query.chargeId})` : empty}`, scope);
  }
  book(enterpriseId: string, id: string) { return this.find("book", InvoiceBookSchema, enterpriseId, sql`id=${id}`); }
  bookByDocument(enterpriseId: string, documentId: string) { return this.find("book", InvoiceBookSchema, enterpriseId, sql`document_id=${documentId}`); }
  bookByRequest(enterpriseId: string, requestId: string) { return this.find("book", InvoiceBookSchema, enterpriseId, sql`request_id=${requestId}`); }
  chargeBooks(enterpriseId: string, chargeId: string) {
    return this.list("book", InvoiceBookSchema, enterpriseId, sql`id IN (SELECT book_id FROM "multimodal_invoice_book_charges" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND charge_id=${chargeId})`);
  }
  async saveBook(value: InvoiceBook, expectedRevision: number) {
    InvoiceBookSchema.parse(value);
    const raw = await this.document(value.documentId);
    if (!raw || raw.tenantId !== this.tenantId) throw new MultimodalError("denied", "账簿原税票不属于当前租户");
    if (value.originalDocument) originalInvoiceBookDocument(value, raw);
    if (!expectedRevision && !value.originalDocument) throw new MultimodalError("state_conflict", "首次登记须保存本方原文来源");
    if (!expectedRevision && (value.state !== "quarantined" || value.activeMatchId !== null || value.activeTranscriptionId !== null)) throw new MultimodalError("state_conflict", "新真实票据须先保留为待核原文事实");
    if (expectedRevision) {
      const previous = await this.book(value.enterpriseId, value.id);
      if (!previous || previous.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "原账簿修订已变化");
      if (JSON.stringify(previous.originalDocument) !== JSON.stringify(value.originalDocument)) {
        if (previous.originalDocument || previous.activeTranscriptionId || !value.originalDocument
          || previous.activeMatchId && value.originalDocument.fingerprint !== raw.fingerprint
          || Date.parse(value.originalDocument.registeredAt) < Date.parse(previous.updatedAt)
          || (await this.documentObservations(value.enterpriseId, value.documentId)).some(item => item.state === "pending"))
          throw new MultimodalError("state_conflict", "本方首次来源不可覆盖；旧账簿补录须保留既有匹配和待核历史");
      }
      this.immutable(previous, value, ["state", "activeMatchId", "activeTranscriptionId", "affectedChargeIds", "differences", "evidence", "originalDocument"]);
      if (previous.activeTranscriptionId !== value.activeTranscriptionId) {
        const transcription = value.activeTranscriptionId ? await this.transcription(value.enterpriseId, value.activeTranscriptionId) : undefined;
        if (previous.state !== "quarantined" || value.state !== "quarantined" || previous.activeMatchId || value.activeMatchId || !transcription
          || transcription.bookId !== value.id || transcription.documentId !== value.documentId || transcription.previousId !== previous.activeTranscriptionId
          || (await this.matches(value.enterpriseId, value.id)).length)
          throw new MultimodalError("state_conflict", "账簿只能沿本企业原票追加录入更正，不能回退或替换已匹配历史");
      }
    }
    await this.save("book", value, expectedRevision, [[sql`document_id`, value.documentId], [sql`counterparty_id`, value.counterpartyId], [sql`direction`, value.direction],
      [sql`request_id`, value.requestId], [sql`state`, value.state], [sql`active_match_id`, value.activeMatchId], [sql`active_transcription_id`, value.activeTranscriptionId]]);
    if (expectedRevision) await this.tx.$executeRaw(sql`DELETE FROM "multimodal_invoice_book_charges" WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND book_id=${value.id}`);
    for (const chargeId of value.affectedChargeIds) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_invoice_book_charges" (tenant_id,enterprise_id,book_id,charge_id)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${chargeId})`);
  }
  matches(enterpriseId: string, bookId: string) { return this.list("match", InvoiceMatchSchema, enterpriseId, sql`book_id=${bookId}`); }
  async appendMatch(value: InvoiceMatch) {
    InvoiceMatchSchema.parse(value);
    await this.save("match", value, 0, [[sql`book_id`, value.bookId], [sql`document_id`, value.documentId], [sql`replaces_match_id`, value.replacesMatchId]]);
    for (const line of value.allocations) {
      if (line.tenantId !== this.tenantId || line.enterpriseId !== value.enterpriseId || line.bookId !== value.bookId || line.documentId !== value.documentId || line.matchId !== value.id)
        throw new MultimodalError("denied", "匹配分配不属于原票据范围");
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_invoice_allocations" (tenant_id,enterprise_id,id,book_id,match_id,document_id,charge_id,original_allocation_id,colour,body)
        VALUES (${this.tenantId},${value.enterpriseId},${line.id},${line.bookId},${value.id},${line.documentId},${line.chargeId},${line.originalAllocationId},${line.colour},CAST(${JSON.stringify(line)} AS JSONB))`);
    }
  }
  private async allocations(enterpriseId: string, filter: Sql) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; body: unknown }>>(sql`SELECT a.id,a.body FROM "multimodal_invoice_allocations" a INNER JOIN "multimodal_invoice_books" b
      ON b.tenant_id=a.tenant_id AND b.enterprise_id=a.enterprise_id AND b.id=a.book_id AND b.active_match_id=a.match_id
      WHERE a.tenant_id=${this.tenantId} AND a.enterprise_id=${enterpriseId} AND b.state='matched' AND (${filter})
      AND NOT EXISTS (SELECT 1 FROM ${eventHistory} ev WHERE ev.tenant_id=a.tenant_id AND ev.document_id=a.document_id AND ev.kind='legal_void' AND ev.outcome='confirmed') ORDER BY a.id`);
    return rows.map(row => {
      const value = InvoiceAllocationSchema.parse(row.body);
      if (value.id !== row.id || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId) throw new Error("票据分配索引范围不符"); return value;
    });
  }
  chargeAllocations(enterpriseId: string, chargeId: string) { return this.allocations(enterpriseId, sql`a.charge_id=${chargeId}`); }
  async allocation(enterpriseId: string, id: string) { return (await this.allocations(enterpriseId, sql`a.id=${id}`))[0]; }
  async events(enterpriseId: string, bookId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM ${eventHistory} ev
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND book_id=${bookId} ORDER BY created_at,id`);
    return rows.map(row => this.decode(InvoiceEventSchema, row, enterpriseId));
  }
  appendEvent(value: InvoiceEvent) {
    InvoiceEventSchema.parse(value);
    const columns: Column[] = [[sql`book_id`, value.bookId], [sql`document_id`, value.documentId], [sql`kind`, value.kind],
      [sql`outcome`, value.outcome], [sql`external_reference`, value.externalReference], [sql`occurred_at`, new Date(value.occurredAt)]];
    if (value.resolvesEventId) {
      columns.push([sql`original_id`, value.resolvesEventId]);
      return this.save("resolution", value, 0, columns);
    }
    return this.save("event", value, 0, columns);
  }
  corrections(enterpriseId: string, bookId: string) {
    return this.list("correction", InvoiceCorrectionSchema, enterpriseId, sql`blue_book_id=${bookId} OR red_book_id=${bookId}`);
  }
  appendCorrection(value: InvoiceCorrection) {
    InvoiceCorrectionSchema.parse(value);
    return this.save("correction", value, 0, [[sql`blue_book_id`, value.blueBookId], [sql`red_book_id`, value.redBookId],
      [sql`blue_document_id`, value.blueDocumentId], [sql`red_document_id`, value.redDocumentId]]);
  }
  rawRedRequests(enterpriseId: string, documentId: string) {
    return this.list("request", InvoiceRequestSchema, enterpriseId, sql`id IN (SELECT request_id FROM "multimodal_invoice_request_lines"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND original_document_id=${documentId})`);
  }
  observations(enterpriseId: string, query: InvoiceQuery, scope?: SettlementReadScope) {
    return this.page("observation", InvoiceObservationSchema, enterpriseId, query, sql`${query.direction ? sql`AND direction=${query.direction}` : empty}
      ${query.chargeId ? sql`AND id IN (SELECT observation_id FROM "multimodal_invoice_observation_charges" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND charge_id=${query.chargeId})` : empty}`, scope);
  }
  observation(enterpriseId: string, id: string) { return this.find("observation", InvoiceObservationSchema, enterpriseId, sql`id=${id}`); }
  observationByKey(enterpriseId: string, key: string) { return this.find("observation", InvoiceObservationSchema, enterpriseId, sql`observation_key=${key}`); }
  documentObservations(enterpriseId: string, documentId: string) { return this.list("observation", InvoiceObservationSchema, enterpriseId, sql`document_id=${documentId}`); }
  requestObservations(enterpriseId: string, requestId: string) { return this.list("observation", InvoiceObservationSchema, enterpriseId, sql`request_id=${requestId}`); }
  chargeObservations(enterpriseId: string, chargeId: string) {
    return this.list("observation", InvoiceObservationSchema, enterpriseId, sql`id IN (SELECT observation_id FROM "multimodal_invoice_observation_charges"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND charge_id=${chargeId})`);
  }
  async saveObservation(value: InvoiceObservation, expectedRevision: number) {
    InvoiceObservationSchema.parse(value);
    if (!expectedRevision && (value.state !== "pending" || value.resolution)) throw new MultimodalError("state_conflict", "同号差异须先保存待核事实");
    if (expectedRevision) {
      const previous = await this.observation(value.enterpriseId, value.id);
      if (!previous || previous.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "同号差异记录已变化");
      if (previous.state !== "pending" || value.state !== "resolved" || !value.resolution) throw new MultimodalError("state_conflict", "仅可核实原待核差异，不能覆盖原登记内容");
      this.immutable(previous, value, ["state", "resolution"]);
    }
    await this.save("observation", value, expectedRevision, [[sql`document_id`, value.documentId], [sql`counterparty_id`, value.counterpartyId],
      [sql`direction`, value.registration.direction], [sql`request_id`, value.registration.requestId], [sql`observation_key`, value.observationKey], [sql`state`, value.state]]);
    if (!expectedRevision) for (const chargeId of value.registration.affectedChargeIds) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_invoice_observation_charges"
      (tenant_id,enterprise_id,observation_id,charge_id) VALUES (${this.tenantId},${value.enterpriseId},${value.id},${chargeId})`);
  }
  transcriptions(enterpriseId: string, bookId: string) { return this.list("transcription", InvoiceTranscriptionSchema, enterpriseId, sql`book_id=${bookId}`); }
  transcription(enterpriseId: string, id: string) { return this.find("transcription", InvoiceTranscriptionSchema, enterpriseId, sql`id=${id}`); }
  async appendTranscription(value: InvoiceTranscription) {
    InvoiceTranscriptionSchema.parse(value);
    const book = await this.book(value.enterpriseId, value.bookId), raw = await this.document(value.documentId), observation = await this.observation(value.enterpriseId, value.observationId);
    if (!book || !raw || !observation || book.state !== "quarantined" || book.activeMatchId || book.activeTranscriptionId !== value.previousId
      || observation.documentId !== book.documentId || observation.state !== "pending" || observation.originalFingerprint !== value.previousFingerprint
      || observation.bookId !== null && observation.bookId !== book.id
      || observation.fingerprint !== value.document.fingerprint || observation.counterpartyId !== book.counterpartyId
      || observation.registration.direction !== book.direction || observation.registration.requestId !== book.requestId
      || (await this.matches(value.enterpriseId, value.bookId)).length)
      throw new MultimodalError("state_conflict", "录入更正须承接本企业原账簿及待核差异");
    assertInvoiceTranscriptionScope(value, book, raw);
    const previous = value.previousId ? await this.transcription(value.enterpriseId, value.previousId) : undefined,
      current = book.originalDocument || book.activeTranscriptionId ? await invoiceBookDocument(this, book) : raw;
    if (value.version !== (previous?.version ?? 0) + 1 || current.fingerprint !== value.previousFingerprint
      || previous && Date.parse(previous.createdAt) > Date.parse(value.createdAt)) throw new MultimodalError("revision_conflict", "录入更正未承接当前原文版本");
    return this.save("transcription", value, 0, [[sql`book_id`, value.bookId], [sql`document_id`, value.documentId], [sql`observation_id`, value.observationId],
      [sql`version`, value.version], [sql`previous_id`, value.previousId]]);
  }
}

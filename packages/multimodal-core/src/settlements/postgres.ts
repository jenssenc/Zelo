/** 原租户锁内的PostgreSQL实际账务仓储；正反流水只追加，修改只作CAS状态推进，原操作账由中心统一提交。 */
import { empty, join, type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql, multimodalInstantSql as instantSql } from "../postgres-sql";
import type { z } from "zod";
import { MultimodalError } from "../contracts";
import { isNewFixedTotalApproval } from "../billing/contract-line-pricing";
import type { MultimodalSqlTransaction } from "../postgres";
import { ChargeAdjustmentSchema, ChargeDueSchema, ChargeSchema, CloseoutSchema, CostAllocationSchema, MoneyMovementSchema, ReconciliationDraftSchema, RefundSchema,
  RevenueRecognitionSchema, SettlementAllocationSchema, StatementSchema, TradeLinkSchema,
  type BusinessReference, type Charge, type ChargeAdjustment, type ChargeDue, type Closeout, type CostAllocation, type FeeSourceReference,
  type MoneyMovement, type ReconciliationDraft, type Refund, type RevenueRecognition, type SettlementAllocation, type SettlementQuery, type Statement, type StatementRepositoryQuery, type TradeLink } from "./contracts";
import type { SettlementRepository } from "./ports";
import { assertRevenueRegions, isNoReceivableCharge, requireBalancedAmounts, requirePositiveAmount, settlementConflict } from "./ledger";
import { assertChargeDue } from "./charge-due";
import { validRetainedFixedTotals } from "./charge-quantity-changes";
import { PostgresPaymentOrderRepository } from "./payment-orders/postgres";
import type { SettlementReadScope } from "./list-scope/contracts";
import { settlementListPredicate, type SettlementListKind } from "./list-scope/postgres";
const tables = { charge: sql`"multimodal_charges"`, adjustment: sql`"multimodal_charge_adjustments"`, revenue: sql`"multimodal_revenue_recognitions"`,
  movement: sql`"multimodal_money_movements"`, allocation: sql`"multimodal_settlement_allocations"`, refund: sql`"multimodal_refunds"`,
  statement: sql`"multimodal_statements"`, cost: sql`"multimodal_cost_allocations"`, closeout: sql`"multimodal_closeouts"`, reconciliation: sql`"multimodal_reconciliation_drafts"` };
type Kind = keyof typeof tables;
type Value = Charge | ChargeAdjustment | RevenueRecognition | MoneyMovement | SettlementAllocation | Refund | Statement | CostAllocation | Closeout | ReconciliationDraft;
type Row = { id: string; revision: bigint | number; body: unknown };
type Column = [Sql, string | number | Date | null | Sql];
export class PostgresSettlementRepository implements SettlementRepository {
  readonly paymentOrders: PostgresPaymentOrderRepository;
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {
    this.paymentOrders = new PostgresPaymentOrderRepository(tx, tenantId, writable);
  }
  reconciliationDrafts(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope) {
    return this.page("reconciliation", ReconciliationDraftSchema, enterpriseId, query, sql`${query.counterpartyId ? sql`AND counterparty_id=${query.counterpartyId}` : empty}
      ${query.direction ? sql`AND direction=${query.direction}` : empty} ${query.businessId ? sql`AND id IN (SELECT draft_id FROM "multimodal_reconciliation_candidates"
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND business_id=${query.businessId})` : empty}`, scope);
  }
  reconciliationDraft(enterpriseId: string, id: string) { return this.find("reconciliation", ReconciliationDraftSchema, enterpriseId, sql`id=${id}`); }
  async appendReconciliationDraft(value: ReconciliationDraft) {
    ReconciliationDraftSchema.parse(value);
    await this.save("reconciliation", value, 0, [[sql`movement_id`, value.movementId], [sql`statement_id`, value.statementId], [sql`counterparty_id`, value.counterpartyId],
      [sql`direction`, value.direction], [sql`replaces_id`, value.replacesId]]);
    for (const candidate of value.candidates) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_reconciliation_candidates" (tenant_id,enterprise_id,draft_id,charge_id,business_kind,business_id)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${candidate.chargeId},${candidate.business.kind},${candidate.business.id})`);
  }
  private decode<Result extends Value>(schema: z.ZodType<Result, z.ZodTypeDef, unknown>, row: Row, enterpriseId: string) {
    const value = schema.parse(row.body);
    if (value.id !== row.id || value.revision !== Number(row.revision) || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId) throw new Error("账务索引与正文范围或修订不符");
    return value;
  }
  private async list<Result extends Value>(kind: Kind, schema: z.ZodType<Result, z.ZodTypeDef, unknown>, enterpriseId: string, predicate: Sql, suffix: Sql = sql`ORDER BY created_at,id`) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM ${tables[kind]} WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND (${predicate}) ${suffix}`);
    return rows.map(row => this.decode(schema, row, enterpriseId));
  }
  private async find<Result extends Value>(kind: Kind, schema: z.ZodType<Result, z.ZodTypeDef, unknown>, enterpriseId: string, predicate: Sql) {
    return (await this.list(kind, schema, enterpriseId, predicate, sql`LIMIT 1`))[0];
  }
  private visible(kind: SettlementListKind, enterpriseId: string, query: SettlementQuery, filter: Sql, scope?: SettlementReadScope) {
    return sql`tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} ${filter}
      ${scope ? sql`AND (${settlementListPredicate(kind, this.tenantId, enterpriseId, scope)})` : empty}
      ${query.from ? sql`AND created_at>=${new Date(query.from)}` : empty} ${query.until ? sql`AND created_at<${new Date(query.until)}` : empty}
      ${query.search ? sql`AND strpos(id, ${query.search})>0` : empty}`;
  }
  private async page<Result extends Value>(kind: SettlementListKind, schema: z.ZodType<Result, z.ZodTypeDef, unknown>, enterpriseId: string, query: SettlementQuery, filter: Sql, scope?: SettlementReadScope) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: bigint | number }>>(sql`WITH visible AS (
      SELECT * FROM ${tables[kind]} ledger WHERE ${this.visible(kind, enterpriseId, query, filter, scope)})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY created_at DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE
      ORDER BY page.created_at DESC,page.id DESC`);
    if (!rows.length) throw new Error("账务分页缺少同范围总数");
    return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(schema, row, enterpriseId)) };
  }
  private writableRecord(value: { tenantId: string }) { if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可写该账务范围"); }
  private async save(kind: Kind, value: Value, expectedRevision: number, columns: Column[]) {
    this.writableRecord(value);
    if (value.revision !== expectedRevision + 1) throw new MultimodalError("revision_conflict", "账务修订不连续");
    const fields: Column[] = [...columns, [sql`revision`, value.revision], [sql`updated_at`, new Date(value.updatedAt)], [sql`body`, sql`CAST(${JSON.stringify(value)} AS JSONB)`]];
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO ${tables[kind]} (tenant_id,enterprise_id,id,created_at,${join(fields.map(([column]) => column))})
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${new Date(value.createdAt)},${join(fields.map(([, field]) => field))})`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE ${tables[kind]} SET ${join(fields.map(([column, field]) => sql`${column}=${field}`))}
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "账务记录已变化");
    }
  }
  private unchanged(previous: Value, value: Value, mutable: string[]) {
    const excluded = new Set(["revision", "updatedAt", "updatedBy", ...mutable]);
    const content = (record: Value) => JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key]) => !excluded.has(key))));
    if (content(previous) !== content(value)) throw new MultimodalError("state_conflict", "原账金额、归属和历史依据不可覆盖");
  }
  private async previous<Result extends Value>(kind: Kind, schema: z.ZodType<Result, z.ZodTypeDef, unknown>, value: Result, expectedRevision: number) {
    const prior = await this.find(kind, schema, value.enterpriseId, sql`id=${value.id}`);
    if (!prior || prior.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "原账修订已变化"); return prior;
  }
  charges(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope) {
    return this.page("charge", ChargeSchema, enterpriseId, query, sql`${query.counterpartyId ? sql`AND counterparty_id=${query.counterpartyId}` : empty}
      ${query.direction ? sql`AND direction=${query.direction}` : empty} ${query.businessId ? sql`AND business_id=${query.businessId}` : empty}`, scope);
  }
  charge(enterpriseId: string, id: string) { return this.find("charge", ChargeSchema, enterpriseId, sql`id=${id}`); }
  async receivableRevision(enterpriseId: string, id: string, revision: number) {
    // 重新准备同一来源及追加差额都可能复用同一版费用。仅相同正文可合并。
    const rows = await this.tx.$queryRaw<Array<{ charge: unknown }>>(sql`
      SELECT DISTINCT "settlement_result" -> 'value' AS "charge" FROM "multimodal_operations"
      WHERE "tenant_id"=${this.tenantId} AND "enterprise_id"=${enterpriseId}
        AND "settlement_result" ->> 'kind' = 'charge'
        AND "settlement_result" #>> '{value,id}' = ${id}
        AND "settlement_result" #>> '{value,revision}' = ${String(revision)}
      LIMIT 2`);
    if (!rows.length) return;
    const charge = ChargeSchema.parse(rows[0].charge);
    if (rows.length !== 1 || charge.tenantId !== this.tenantId || charge.enterpriseId !== enterpriseId || charge.id !== id
      || charge.revision !== revision || charge.direction !== "receivable") return settlementConflict("应收费用与原修订收据不一致");
    return charge;
  }
  chargeBySource(enterpriseId: string, source: FeeSourceReference) { return this.find("charge", ChargeSchema, enterpriseId, sql`source_kind=${source.kind} AND source_id=${source.id} AND source_line=${source.lineId}`); }
  async saveCharge(value: Charge, expectedRevision: number) {
    ChargeSchema.parse(value); requireBalancedAmounts(value.amounts);
    if (value.noReceivable && !isNoReceivableCharge(value)) return settlementConflict("无应收核定只可保存准确的原非入账零额费用");
    if (!validRetainedFixedTotals(value)) return settlementConflict("维持总价须保留本费用连续的原核价记录");
    if (!expectedRevision && value.state !== "draft") throw new MultimodalError("state_conflict", "新费用须先保存待确认依据");
    if (expectedRevision) {
      const previous = await this.previous("charge", ChargeSchema, value, expectedRevision);
      if (previous.state === "confirmed") {
        if (value.state !== "confirmed") throw new MultimodalError("state_conflict", "已确认费用不能退回草稿");
        const history = previous.retainedFixedTotals ?? [], next = value.retainedFixedTotals ?? [];
        if (next.length === history.length + 1) {
          if (next.at(-1)?.chargeRevision !== value.revision || JSON.stringify(history) !== JSON.stringify(next.slice(0, -1)))
            return settlementConflict("维持总价须追加本次核定，不得覆盖原核价");
          this.unchanged(previous, value, ["retainedFixedTotals"]);
        } else this.unchanged(previous, value, ["deductibleTax", "taxEvidence"]);
      } else if (value.state === "draft") {
        const identity = (record: Charge) => JSON.stringify([record.id, record.tenantId, record.enterpriseId, record.source, record.createdAt, record.createdBy]);
        if (identity(previous) !== identity(value) || value.confirmedAt !== null || value.confirmedBy !== null || value.deductibleTax !== null || value.taxEvidence !== null)
          throw new MultimodalError("state_conflict", "刷新草稿不能更换原来源或携带财务确认");
        if (previous.noReceivable) {
          const before = previous.contractPricing?.kind === "fixed_total" ? previous.contractPricing.revisedTotal : undefined;
          const after = value.contractPricing?.kind === "fixed_total" ? value.contractPricing.revisedTotal : undefined;
          if (!isNoReceivableCharge(previous) || !before || !after || !isNewFixedTotalApproval(before, after))
            return settlementConflict("旧无应收核定不能按原依据覆盖");
        }
      } else {
        if (previous.state !== "draft") throw new MultimodalError("state_conflict", "作废记录须先重新核实为草稿");
        if (previous.noReceivable || value.retainedFixedTotals) return settlementConflict("待确认费用不能携带既有无应收或维持总价核定");
        this.unchanged(previous, value, ["state", "confirmedAt", "confirmedBy", ...(value.noReceivable ? ["noReceivable"] : [])]);
      }
    }
    await this.save("charge", value, expectedRevision, [[sql`trade_id`, value.tradeId], [sql`confirmed_trade_id`, value.state === "confirmed" ? value.tradeId : null], [sql`business_kind`, value.business.kind], [sql`business_id`, value.business.id],
      [sql`source_kind`, value.source.kind], [sql`source_id`, value.source.id], [sql`source_line`, value.source.lineId], [sql`counterparty_id`, value.counterpartyId],
      [sql`direction`, value.direction], [sql`state`, value.state], [sql`due_at`, value.dueAt === null ? null : new Date(value.dueAt)], [sql`occurred_at`, new Date(value.occurredAt)]]);
  }
  private async findChargeDue(enterpriseId: string, predicate: Sql) {
    const rows = await this.tx.$queryRaw<Array<Row & { charge_id: string; previous_id: string | null; source_reference: string; created_at: Date; due_at: Date }>>(sql`
      SELECT id,charge_id,revision,previous_id,source_reference,created_at,due_at,body FROM "multimodal_charge_due_versions"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND ${predicate}
      ORDER BY revision DESC LIMIT 1`);
    const row = rows[0]; if (!row) return;
    const value = ChargeDueSchema.parse(row.body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.id !== row.id || value.chargeId !== row.charge_id
      || value.revision !== Number(row.revision) || value.previousId !== row.previous_id || value.basis.reference !== row.source_reference
      || value.createdAt !== row.created_at.toISOString() || value.dueAt !== row.due_at.toISOString()) return settlementConflict("结算期限核准正文与原索引不一致");
    return value;
  }
  chargeDue(enterpriseId: string, chargeId: string, cutoff?: string) {
    return this.findChargeDue(enterpriseId, sql`charge_id=${chargeId} ${cutoff ? instantSql`AND created_at<=${new Date(cutoff)}` : empty}`);
  }
  chargeDueById(enterpriseId: string, id: string) { return this.findChargeDue(enterpriseId, sql`id=${id}`); }
  async appendChargeDue(input: ChargeDue) {
    const value = ChargeDueSchema.parse(input);
    this.writableRecord(value);
    const charge = await this.charge(value.enterpriseId, value.chargeId);
    if (!charge) return settlementConflict("结算期限核准缺少原费用");
    assertChargeDue(charge, value);
    const previous = await this.chargeDue(value.enterpriseId, value.chargeId);
    if (value.chargeRevision !== charge.revision || value.revision !== (previous?.revision ?? 0) + 1 || value.previousId !== (previous?.id ?? null)
      || previous && Date.parse(value.createdAt) < Date.parse(previous.createdAt)) return settlementConflict("结算期限或费用修订已变化，请重新读取");
    if (await this.findChargeDue(value.enterpriseId, sql`charge_id=${value.chargeId} AND source_reference=${value.basis.reference}`))
      return settlementConflict("同一原期限依据已核准，请读取原记录");
    const writes = await this.tx.$executeRaw(instantSql`INSERT INTO "multimodal_charge_due_versions"
      (tenant_id,enterprise_id,charge_id,id,revision,previous_id,source_reference,due_at,created_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.chargeId},${value.id},${value.revision},${value.previousId},${value.basis.reference},
        ${new Date(value.dueAt)},${new Date(value.createdAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    if (writes !== 1) return settlementConflict("原结算期限核准未完整保存");
  }
  async trade(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; body: unknown }>>(sql`SELECT id,body FROM "multimodal_trade_links" WHERE tenant_id=${this.tenantId} AND id=${id}`);
    if (!rows[0]) return;
    const value = TradeLinkSchema.parse(rows[0].body); if (value.id !== rows[0].id || value.tenantId !== this.tenantId) throw new Error("双方交易范围不符"); return value;
  }
  async saveTrade(value: TradeLink) {
    TradeLinkSchema.parse(value); this.writableRecord(value); requireBalancedAmounts(value.amounts);
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_trade_links" (tenant_id,id,fingerprint,created_at,body)
      VALUES (${this.tenantId},${value.id},${value.fingerprint},${new Date(value.createdAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  adjustments(enterpriseId: string, chargeId: string) { return this.list("adjustment", ChargeAdjustmentSchema, enterpriseId, sql`charge_id=${chargeId}`); }
  adjustmentBySource(enterpriseId: string, chargeId: string, sourceId: string) { return this.find("adjustment", ChargeAdjustmentSchema, enterpriseId, sql`charge_id=${chargeId} AND source_id=${sourceId}`); }
  appendAdjustment(value: ChargeAdjustment) {
    ChargeAdjustmentSchema.parse(value); requireBalancedAmounts(value.amounts);
    return this.save("adjustment", value, 0, [[sql`charge_id`, value.chargeId], [sql`source_id`, value.sourceId], [sql`kind`, value.kind]]);
  }
  revenues(enterpriseId: string, chargeId: string) { return this.list("revenue", RevenueRecognitionSchema, enterpriseId, sql`charge_id=${chargeId}`); }
  revenue(enterpriseId: string, id: string) { return this.find("revenue", RevenueRecognitionSchema, enterpriseId, sql`id=${id}`); }
  appendRevenue(value: RevenueRecognition) {
    RevenueRecognitionSchema.parse(value); requirePositiveAmount(value.amountNet);
    assertRevenueRegions(value);
    return this.save("revenue", value, 0, [[sql`charge_id`, value.chargeId], [sql`performance_id`, value.performanceId], [sql`original_id`, value.originalId], [sql`kind`, value.kind], [sql`recognized_at`, new Date(value.recognizedAt)]]);
  }
  movements(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope) {
    return this.page("movement", MoneyMovementSchema, enterpriseId, query, sql`${query.counterpartyId ? sql`AND counterparty_id=${query.counterpartyId}` : empty}
      ${query.direction ? sql`AND kind=${query.direction === "receivable" ? "receipt" : "payment"}` : empty} ${query.businessId ? sql`AND business_id=${query.businessId}` : empty}`, scope);
  }
  movement(enterpriseId: string, id: string) { return this.find("movement", MoneyMovementSchema, enterpriseId, sql`id=${id}`); }
  movementByBankReference(enterpriseId: string, accountId: string, kind: MoneyMovement["kind"], bankReference: string) {
    return this.find("movement", MoneyMovementSchema, enterpriseId, sql`account_id=${accountId} AND kind=${kind} AND bank_reference=${bankReference}`);
  }
  async saveMovement(value: MoneyMovement, expectedRevision: number) {
    MoneyMovementSchema.parse(value); requirePositiveAmount(value.amount);
    if (!expectedRevision && value.state !== "pending") throw new MultimodalError("state_conflict", "新资金凭证须先待核实");
    if (expectedRevision) {
      const previous = await this.previous("movement", MoneyMovementSchema, value, expectedRevision);
      if (!["pending", "unknown"].includes(previous.state)) throw new MultimodalError("state_conflict", "已核资金结果不可覆盖");
      if (previous.state === "unknown" || value.state !== "pending") this.unchanged(previous, value, ["state", "bankReference", "verificationEvidence", "verifiedAt", "verifiedBy"]);
    }
    await this.save("movement", value, expectedRevision, [[sql`counterparty_id`, value.counterpartyId], [sql`business_kind`, value.business?.kind ?? null],
      [sql`business_id`, value.business?.id ?? null], [sql`account_id`, value.accountId], [sql`kind`, value.kind], [sql`state`, value.state], [sql`amount`, sql`CAST(${value.amount} AS NUMERIC)`],
      [sql`bank_reference`, value.bankReference], [sql`occurred_at`, new Date(value.occurredAt)]]);
  }
  allocations(enterpriseId: string, filter: { movementId?: string; chargeId?: string }) {
    if (!filter.movementId && !filter.chargeId) throw new MultimodalError("denied", "核销查询须指定原款项或费用范围");
    return this.list("allocation", SettlementAllocationSchema, enterpriseId, sql`1=1 ${filter.movementId ? sql`AND movement_id=${filter.movementId}` : empty} ${filter.chargeId ? sql`AND charge_id=${filter.chargeId}` : empty}`);
  }
  allocation(enterpriseId: string, id: string) { return this.find("allocation", SettlementAllocationSchema, enterpriseId, sql`id=${id}`); }
  appendAllocation(value: SettlementAllocation) {
    SettlementAllocationSchema.parse(value); requirePositiveAmount(value.amount);
    if ((value.kind === "allocate") !== (value.originalId === null) || (value.kind === "refund") !== (value.refundId !== null)) throw new MultimodalError("state_conflict", "正反核销引用不符");
    return this.save("allocation", value, 0, [[sql`movement_id`, value.movementId], [sql`charge_id`, value.chargeId], [sql`original_id`, value.originalId],
      [sql`refund_id`, value.refundId], [sql`kind`, value.kind], [sql`amount`, sql`CAST(${value.amount} AS NUMERIC)`]]);
  }
  refunds(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope) {
    return this.page("refund", RefundSchema, enterpriseId, query, sql`${query.counterpartyId || query.direction || query.businessId ? sql`AND movement_id IN
      (SELECT id FROM "multimodal_money_movements" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId}
      ${query.counterpartyId ? sql`AND counterparty_id=${query.counterpartyId}` : empty} ${query.direction ? sql`AND kind=${query.direction === "receivable" ? "receipt" : "payment"}` : empty}
      ${query.businessId ? sql`AND business_id=${query.businessId}` : empty})` : empty}`, scope);
  }
  movementRefunds(enterpriseId: string, movementId: string) { return this.list("refund", RefundSchema, enterpriseId, sql`movement_id=${movementId}`); }
  refundsBySource(enterpriseId: string, sourceId: string) { return this.list("refund", RefundSchema, enterpriseId, sql`source_id=${sourceId}`); }
  refund(enterpriseId: string, id: string) { return this.find("refund", RefundSchema, enterpriseId, sql`id=${id}`); }
  refundByResult(enterpriseId: string, accountId: string, resultReference: string) { return this.find("refund", RefundSchema, enterpriseId, sql`account_id=${accountId} AND result_reference=${resultReference}`); }
  async saveRefund(value: Refund, expectedRevision: number) {
    RefundSchema.parse(value); requirePositiveAmount(value.amount);
    if (!expectedRevision && value.state !== "draft") throw new MultimodalError("state_conflict", "新退款先保存申请草稿");
    if (expectedRevision) {
      const previous = await this.previous("refund", RefundSchema, value, expectedRevision);
      if (["succeeded", "failed", "cancelled"].includes(previous.state)) throw new MultimodalError("state_conflict", "退款已终结，原结果不可覆盖");
      if (previous.state !== "draft" || value.state !== "draft") this.unchanged(previous, value, ["state", "reservedAt", "resultReference", "resultEvidence", "resultAt", "resultBy", "evidence"]);
    }
    await this.save("refund", value, expectedRevision, [[sql`movement_id`, value.movementId], [sql`account_id`, value.accountId], [sql`source_id`, value.changeSourceId],
      [sql`state`, value.state], [sql`amount`, sql`CAST(${value.amount} AS NUMERIC)`], [sql`result_reference`, value.resultReference]]);
  }
  private statementFilter(enterpriseId: string, query: StatementRepositoryQuery) {
    return sql`${query.counterpartyId ? sql`AND counterparty_id=${query.counterpartyId}` : empty}
      ${query.direction ? sql`AND direction=${query.direction}` : empty} ${query.statementState ? sql`AND state=${query.statementState}` : empty}
      ${query.counterpartySearch ? sql`AND strpos(CASE direction WHEN 'receivable'
        THEN COALESCE((body #>> '{buyer,legalName}'), jsonb_typeof((body #> '{buyer,legalName}')))
        ELSE COALESCE((body #>> '{seller,legalName}'), jsonb_typeof((body #> '{seller,legalName}'))) END, ${query.counterpartySearch})>0` : empty}
      ${query.businessId ? sql`AND id IN (SELECT statement_id FROM "multimodal_statement_items" si
        INNER JOIN "multimodal_charges" c ON c.tenant_id=si.tenant_id AND c.enterprise_id=si.enterprise_id AND c.id=si.charge_id
        WHERE si.tenant_id=${this.tenantId} AND si.enterprise_id=${enterpriseId} AND c.business_id=${query.businessId})` : empty}`;
  }
  statements(enterpriseId: string, query: StatementRepositoryQuery, scope?: SettlementReadScope) {
    return this.page("statement", StatementSchema, enterpriseId, query, this.statementFilter(enterpriseId, query), scope);
  }
  async statementPaymentCandidates(enterpriseId: string, query: StatementRepositoryQuery, scope: SettlementReadScope, after?: Pick<Statement, "createdAt" | "id">) {
    const rows = await this.tx.$queryRaw<Array<Row & { created_at: Date }>>(sql`SELECT id,revision,body,created_at FROM ${tables.statement} ledger
      WHERE ${this.visible("statement", enterpriseId, query, this.statementFilter(enterpriseId, query), scope)}
      AND state IN ('pending','disputed','confirmed')
      ${after ? sql`AND (created_at<${new Date(after.createdAt)} OR (created_at=${new Date(after.createdAt)} AND id<${after.id}))` : empty}
      ORDER BY created_at DESC,id DESC LIMIT ${query.limit}`);
    return rows.map(row => {
      const value = this.decode(StatementSchema, row, enterpriseId);
      if (Date.parse(value.createdAt) !== row.created_at.getTime()) throw new MultimodalError("state_conflict", "账单登记时间与原索引不一致");
      return value;
    });
  }
  statement(enterpriseId: string, id: string) { return this.find("statement", StatementSchema, enterpriseId, sql`id=${id}`); }
  async statementSubmissions(enterpriseId: string, ids: readonly string[]) {
    const operations = new Map<string, string>();
    if (!ids.length) return operations;
    // 提交后两方确认均为空。后续单方确认也可能是 pending，不能据此推迟出账时间。
    const rows = await this.tx.$queryRaw<Array<{ id: string; operationId: string }>>(sql`
      SELECT "settlement_result" #>> '{value,id}' AS "id", "operation_id" AS "operationId"
      FROM "multimodal_operations"
      WHERE "tenant_id"=${this.tenantId} AND "enterprise_id"=${enterpriseId}
        AND "settlement_result" ->> 'kind' = 'statement'
        AND "settlement_result" #>> '{value,id}' IN (${join([...ids])})
        AND "settlement_result" #>> '{value,state}' = 'pending'
        AND "settlement_result" #> '{value,ownerConfirmation}' = 'null'::jsonb
        AND "settlement_result" #> '{value,counterpartyConfirmation}' = 'null'::jsonb`);
    for (const row of rows) {
      if (operations.has(row.id)) settlementConflict("原账单存在多份提交收据");
      operations.set(row.id, row.operationId);
    }
    return operations;
  }
  statementsForCharge(enterpriseId: string, chargeId: string) {
    return this.list("statement", StatementSchema, enterpriseId, sql`id IN (SELECT statement_id FROM "multimodal_statement_items" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND charge_id=${chargeId})`);
  }
  async saveStatement(value: Statement, expectedRevision: number) {
    StatementSchema.parse(value); requirePositiveAmount(value.amount);
    let updateItems = !expectedRevision;
    if (expectedRevision) {
      const previous = await this.previous("statement", StatementSchema, value, expectedRevision); updateItems = previous.state === "draft";
      if (previous.state !== "draft") {
        const mutable = previous.state === "confirmed" || previous.state === "disputed" ? ["state"] : ["state", "ownerConfirmation", "counterpartyConfirmation", "dispute"];
        if (previous.state === "superseded" || ["confirmed", "disputed"].includes(previous.state) && value.state !== "superseded") throw new MultimodalError("state_conflict", "已确认或异议账单须建立替代记录");
        this.unchanged(previous, value, mutable);
      }
    }
    await this.save("statement", value, expectedRevision, [[sql`counterparty_id`, value.counterpartyId], [sql`direction`, value.direction], [sql`state`, value.state], [sql`replaces_id`, value.replacesId], [sql`amount`, sql`CAST(${value.amount} AS NUMERIC)`]]);
    if (updateItems) {
      if (expectedRevision) await this.tx.$executeRaw(sql`DELETE FROM "multimodal_statement_items" WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND statement_id=${value.id}`);
      for (const line of value.lines) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_statement_items" (tenant_id,enterprise_id,statement_id,charge_id,amount)
        VALUES (${this.tenantId},${value.enterpriseId},${value.id},${line.chargeId},CAST(${line.amount} AS NUMERIC))`);
    }
  }
  costs(enterpriseId: string, query: SettlementQuery, scope?: SettlementReadScope) {
    return this.page("cost", CostAllocationSchema, enterpriseId, query, sql`${query.businessId ? sql`AND id IN (SELECT cost_id FROM "multimodal_cost_items"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND business_id=${query.businessId})` : empty}`, scope);
  }
  costBySource(enterpriseId: string, sourceId: string) { return this.find("cost", CostAllocationSchema, enterpriseId, sql`source_id=${sourceId}`); }
  cost(enterpriseId: string, id: string) { return this.find("cost", CostAllocationSchema, enterpriseId, sql`id=${id}`); }
  costReplacement(enterpriseId: string, id: string) { return this.find("cost", CostAllocationSchema, enterpriseId, sql`replaces_id=${id}`); }
  async appendCost(value: CostAllocation) {
    CostAllocationSchema.parse(value);
    await this.save("cost", value, 0, [[sql`source_id`, value.sourceId], [sql`replaces_id`, value.replacesId], [sql`category`, value.category], [sql`amount`, sql`CAST(${value.amount} AS NUMERIC)`], [sql`occurred_at`, new Date(value.occurredAt)]]);
    for (const line of value.allocations) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_cost_items" (tenant_id,enterprise_id,cost_id,business_kind,business_id,amount)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${line.business.kind},${line.business.id},CAST(${line.amount} AS NUMERIC))`);
  }
  businessCharges(enterpriseId: string, business: BusinessReference) { return this.list("charge", ChargeSchema, enterpriseId, sql`business_kind=${business.kind} AND business_id=${business.id}`); }
  async scanCustomerReceivableIds(enterpriseId: string, customerId: string, after: string | undefined, limit: number) {
    const rows = await this.tx.$queryRaw<{ id: string }[]>(sql`SELECT id FROM "multimodal_charges" WHERE tenant_id=${this.tenantId}
      AND enterprise_id=${enterpriseId} AND counterparty_id=${customerId} AND direction='receivable' AND state='confirmed'
      ${after ? sql`AND id>${after}` : empty} ORDER BY id LIMIT ${limit}`);
    return rows.map(row => row.id);
  }
  businessMovements(enterpriseId: string, business: BusinessReference) {
    return this.list("movement", MoneyMovementSchema, enterpriseId, sql`(business_kind=${business.kind} AND business_id=${business.id}) OR id IN
      (SELECT a.movement_id FROM "multimodal_settlement_allocations" a INNER JOIN "multimodal_charges" c ON c.tenant_id=a.tenant_id AND c.enterprise_id=a.enterprise_id AND c.id=a.charge_id
      WHERE a.tenant_id=${this.tenantId} AND a.enterprise_id=${enterpriseId} AND c.business_kind=${business.kind} AND c.business_id=${business.id})`);
  }
  closeouts(enterpriseId: string, business: BusinessReference) { return this.list("closeout", CloseoutSchema, enterpriseId, sql`business_kind=${business.kind} AND business_id=${business.id}`, sql`ORDER BY version DESC`); }
  businessCosts(enterpriseId: string, business: BusinessReference) {
    return this.list("cost", CostAllocationSchema, enterpriseId, sql`id IN (SELECT cost_id FROM "multimodal_cost_items" WHERE tenant_id=${this.tenantId}
      AND enterprise_id=${enterpriseId} AND business_kind=${business.kind} AND business_id=${business.id}) AND NOT EXISTS
      (SELECT 1 FROM "multimodal_cost_allocations" later WHERE later.tenant_id=${this.tenantId} AND later.enterprise_id=${enterpriseId} AND later.replaces_id="multimodal_cost_allocations".id)`);
  }
  appendCloseout(value: Closeout) {
    CloseoutSchema.parse(value); return this.save("closeout", value, 0, [[sql`business_kind`, value.business.kind], [sql`business_id`, value.business.id], [sql`version`, value.version], [sql`financial_state`, value.financialState]]);
  }
}

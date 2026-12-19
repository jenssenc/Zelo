/** 退款申请索引/CAS沿原租户锁；原收据交同Native独立表，已有别种结果必须other。 */
import { empty } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { RefundApplication, RefundApplicationQuery } from "./contracts";
import type { RefundApplicationOperations, RefundApplicationRepository, StoredRefundApplicationReceipt } from "./ports";
import type { RefundClosureCandidate, RefundClosureScope } from "./closure";
import type { SettlementReadScope } from "../list-scope/contracts";
import { refundApplicationListPredicate } from "./list-scope";
type Row = { id: string; revision: number | bigint; body: unknown };
export function assertRefundApplication(value: RefundApplication) {
  if (value.refundId !== value.draft.id || value.refundRevision !== value.draft.revision || value.tenantId !== value.draft.tenantId || value.enterpriseId !== value.draft.enterpriseId
    || value.draft.state !== "draft" || value.draftHash !== requestFingerprint(value.draft) || (value.state === "handled") !== (value.handling !== null)
    || value.handling?.state === "draft") throw new MultimodalError("state_conflict", "原退款申请与草稿快照不一致");
}
export class PostgresRefundApplicationRepository implements RefundApplicationRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean, private readonly original: RefundApplicationOperations) {}
  private decode(row: Row, enterpriseId: string) {
    const value = RefundApplication.parse(row.body); assertRefundApplication(value);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.id !== row.id || value.revision !== Number(row.revision)) throw new Error("退款申请正文与索引不符"); return value;
  }
  async get(enterpriseId: string, id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM "multimodal_refund_applications" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    return rows[0] && this.decode(rows[0], enterpriseId);
  }
  async closureCandidates(scope: RefundClosureScope, offset: number, limit: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("退款关闭分页无效");
    const rows = await this.tx.$queryRaw<Array<{ kind: RefundClosureCandidate["kind"] | null; id: string | null; total: number | bigint }>>(sql`
      WITH business_movements AS (
        SELECT m.id FROM "multimodal_money_movements" m WHERE m.tenant_id=${this.tenantId} AND m.enterprise_id=${scope.enterpriseId}
          AND m.kind='receipt' AND m.counterparty_id=${scope.customerId} AND
          ((m.business_kind=${scope.business.kind} AND m.business_id=${scope.business.id}) OR EXISTS (
            SELECT 1 FROM "multimodal_settlement_allocations" a INNER JOIN "multimodal_charges" c
              ON c.tenant_id=a.tenant_id AND c.enterprise_id=a.enterprise_id AND c.id=a.charge_id
            WHERE a.tenant_id=m.tenant_id AND a.enterprise_id=m.enterprise_id AND a.movement_id=m.id
              AND c.business_kind=${scope.business.kind} AND c.business_id=${scope.business.id} AND c.direction='receivable' AND c.counterparty_id=${scope.customerId}))),
      refunds AS (SELECT r.id FROM "multimodal_refunds" r WHERE r.tenant_id=${this.tenantId} AND r.enterprise_id=${scope.enterpriseId}
        AND r.movement_id IN (SELECT id FROM business_movements)),
      candidates AS (SELECT 'refund' AS kind,id FROM refunds UNION ALL
        SELECT 'refund_application' AS kind,a.id FROM "multimodal_refund_applications" a WHERE a.tenant_id=${this.tenantId} AND a.enterprise_id=${scope.enterpriseId}
          AND (a.customer_id IS NULL OR a.customer_id=${scope.customerId}) AND (a.refund_id IN (SELECT id FROM refunds)
            OR COALESCE((a.body #>> '{draft,movementId}'), jsonb_typeof((a.body #> '{draft,movementId}'))) IN (SELECT id FROM business_movements)))
      SELECT totals.total,page.kind,page.id FROM (SELECT COUNT(*)::int AS total FROM candidates) totals
        LEFT JOIN (SELECT kind,id FROM candidates ORDER BY kind,id LIMIT ${limit} OFFSET ${offset}) page ON TRUE ORDER BY page.kind,page.id`);
    if (!rows.length) throw new Error("退款关闭缺少原来源计数");
    const total = Number(rows[0].total); if (!Number.isSafeInteger(total) || total < 0) throw new Error("退款关闭计数超出精度");
    return { total, rows: rows.filter(row => row.id !== null).map(row => {
      if (!row.id || row.kind !== "refund" && row.kind !== "refund_application") throw new Error("退款关闭来源类型不符");
      return { kind: row.kind, id: row.id };
    }) };
  }
  async forDraft(enterpriseId: string, refundId: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM "multimodal_refund_applications" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND refund_id=${refundId} AND refund_revision=${revision}`);
    return rows[0] && this.decode(rows[0], enterpriseId);
  }
  async page(enterpriseId: string, input: unknown, customerId?: string, scope?: SettlementReadScope) {
    const q = RefundApplicationQuery.parse(input), predicate = sql`application_row.tenant_id=${this.tenantId} AND application_row.enterprise_id=${enterpriseId}
      ${customerId ? sql`AND application_row.customer_id=${customerId}` : empty} ${q.refundId ? sql`AND application_row.refund_id=${q.refundId}` : empty}
      ${q.state ? sql`AND application_row.state=${q.state}` : empty} ${scope ? sql`AND ${refundApplicationListPredicate(this.tenantId, enterpriseId, scope)}` : empty}`;
    const rows = await this.tx.$queryRaw<Array<{ total: bigint | number } & (Row | { id: null })>>(sql`WITH visible AS (SELECT id,revision,body,submitted_at FROM "multimodal_refund_applications" application_row WHERE ${predicate})
      SELECT counted.total,page.id,page.revision,page.body FROM (SELECT COUNT(*)::int AS total FROM visible) counted LEFT JOIN
      (SELECT * FROM visible ORDER BY submitted_at DESC,id DESC LIMIT ${q.limit} OFFSET ${q.offset}) page ON TRUE ORDER BY page.submitted_at DESC,page.id DESC`);
    if (!rows.length) throw new Error("退款申请列表缺少原范围计数");
    const total = Number(rows[0].total); if (!Number.isSafeInteger(total) || total < 0) throw new Error("退款申请计数超出精度");
    const page = rows.filter((row): row is Row & { total: bigint | number } => row.id !== null);
    if (rows.some(row => Number(row.total) !== total) || page.length !== Math.min(q.limit, Math.max(0, total - q.offset))
      || rows.some(row => row.id === null) && (rows.length !== 1 || q.offset < total)) throw new Error("退款申请原范围计数或分页不一致");
    return { rows: page.map(row => this.decode(row, enterpriseId)), total };
  }
  async save(value: RefundApplication, expectedRevision: number) {
    RefundApplication.parse(value); assertRefundApplication(value);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可写退款申请");
    if (value.revision !== expectedRevision + 1) throw new MultimodalError("revision_conflict", "退款申请版本不连续");
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_refund_applications" (tenant_id,enterprise_id,id,customer_id,refund_id,refund_revision,draft_hash,state,revision,submitted_at,updated_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.customerId},${value.refundId},${value.refundRevision},${value.draftHash},${value.state},${value.revision},${new Date(value.submittedAt)},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const previous = await this.get(value.enterpriseId, value.id);
      if (!previous || requestFingerprint({ ...previous, revision: value.revision, state: value.state, updatedBy: value.updatedBy, updatedAt: value.updatedAt,
        reviewEvidence: value.reviewEvidence, handling: value.handling }) !== requestFingerprint(value)) throw new MultimodalError("state_conflict", "原提交申请和草稿快照不能覆盖");
      const n = await this.tx.$executeRaw(sql`UPDATE "multimodal_refund_applications" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expectedRevision}`);
      if (n !== 1) throw new MultimodalError("revision_conflict", "退款申请已变化");
    }
  }
  operation(id: string) { return this.original.operation(id); }
  saveReceipt(value: StoredRefundApplicationReceipt) {
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不可写退款申请收据");
    assertRefundApplication(value.settlement.value); return this.original.saveReceipt(value);
  }
}

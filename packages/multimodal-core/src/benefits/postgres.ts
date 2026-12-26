/** 原企业租户锁内的权益持久化；发行预算和积分只使用各自精度，所有变化由原事务提交。 */
import { empty, join, type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import type { z } from "zod";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { BenefitReservationSchema, BenefitReturnSchema, BenefitRuleSchema, CouponIssueSchema, PointsGrantSchema, PointsLedgerSchema, SuggestionRewardSchema,
  type BenefitReservation, type BenefitReturn, type BenefitRule, type BenefitsQuery, type CouponIssue, type PointsGrant, type PointsLedger,
  type RewardCandidate, type RewardCandidateQuery, type SuggestionReward } from "./contracts";
import type { BenefitsRepository } from "./ports";

const tables = { rule: sql`"multimodal_benefit_rules"`, coupon: sql`"multimodal_coupon_issues"`, reservation: sql`"multimodal_benefit_reservations"`,
  refund: sql`"multimodal_benefit_returns"`, grant: sql`"multimodal_points_grants"`, ledger: sql`"multimodal_points_ledger"`, reward: sql`"multimodal_suggestion_rewards"` };
type JsonValue = BenefitRule | CouponIssue | BenefitReservation | BenefitReturn | PointsGrant | SuggestionReward;
type Row = { id: string; revision: bigint | number; body: unknown };
type ColumnValue = [Sql, string | number | Date | null | Sql];
export class PostgresBenefitsRepository implements BenefitsRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode<Value extends { id: string; tenantId: string; enterpriseId: string }>(schema: z.ZodType<Value>, row: Row, enterpriseId: string) {
    const value = schema.parse(row.body);
    if (value.id !== row.id || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || "revision" in value && value.revision !== Number(row.revision))
      throw new Error("权益索引与持久对象不一致");
    return value;
  }
  private async find<Value extends JsonValue>(kind: keyof typeof tables, schema: z.ZodType<Value>, enterpriseId: string, predicate: Sql, order: Sql = empty) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM ${tables[kind]} WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND ${predicate} ${order} LIMIT 1`);
    return rows[0] && this.decode(schema, rows[0], enterpriseId);
  }
  private async all<Value extends JsonValue>(kind: keyof typeof tables, schema: z.ZodType<Value>, enterpriseId: string, predicate: Sql, suffix: Sql = empty) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,revision,body FROM ${tables[kind]} WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND ${predicate} ${suffix}`);
    return rows.map(row => this.decode(schema, row, enterpriseId));
  }
  private async page<Value extends JsonValue | PointsLedger>(kind: keyof typeof tables, schema: z.ZodType<Value>, enterpriseId: string, query: BenefitsQuery, filter: Sql) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (
      SELECT * FROM ${tables[kind]} WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} ${filter})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY created_at DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE
      ORDER BY page.created_at DESC,page.id DESC`);
    if (!rows.length) throw new Error("权益分页缺少同范围总数");
    return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(schema, row, enterpriseId)) };
  }
  private unchanged(previous: JsonValue, value: JsonValue, mutable: string[]) {
    const excluded = new Set(["revision", "updatedAt", "updatedBy", ...mutable]);
    const content = (record: JsonValue) => JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key]) => !excluded.has(key))));
    if (content(previous) !== content(value)) throw new MultimodalError("state_conflict", "原权益来源、归属或规则快照不可覆盖");
  }
  private async save(kind: keyof typeof tables, value: JsonValue, expectedRevision: number, columns: ColumnValue[]) {
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能写入权益范围");
    if (value.revision !== expectedRevision + 1) throw new MultimodalError("revision_conflict", "权益修订不连续");
    const indexed: ColumnValue[] = [...columns, [sql`revision`, value.revision], [sql`updated_at`, new Date(value.updatedAt)], [sql`body`, sql`CAST(${JSON.stringify(value)} AS JSONB)`]];
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO ${tables[kind]} (tenant_id,enterprise_id,id,created_at,${join(indexed.map(([column]) => column))})
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${new Date(value.createdAt)},${join(indexed.map(([, field]) => field))})`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE ${tables[kind]} SET ${join(indexed.map(([column, field]) => sql`${column}=${field}`))}
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expectedRevision}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "权益资料已变化");
    }
  }
  private async previous<Value extends JsonValue>(kind: keyof typeof tables, schema: z.ZodType<Value>, value: Value, expectedRevision: number) {
    const previous = await this.find(kind, schema, value.enterpriseId, sql`id=${value.id}`);
    if (!previous || previous.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "权益资料修订已变化"); return previous;
  }
  rules(enterpriseId: string, query: BenefitsQuery) {
    return this.page("rule", BenefitRuleSchema, enterpriseId, query, sql`AND state<>'deleted' ${query.kind ? sql`AND kind=${query.kind}` : empty}
      ${query.search ? sql`AND (strpos(name, ${query.search})>0 OR strpos(code, ${query.search})>0)` : empty}`);
  }
  publishedRules(enterpriseId: string) { return this.all("rule", BenefitRuleSchema, enterpriseId, sql`state='published'`, sql`ORDER BY created_at DESC,id DESC`); }
  rule(enterpriseId: string, id: string) { return this.find("rule", BenefitRuleSchema, enterpriseId, sql`id=${id}`); }
  async latestRule(enterpriseId: string, code: string, releasedOnly = false, releasedAt?: Date) {
    const predicate = sql`code=${code} ${releasedOnly ? sql`AND state IN ('published','retired')` : empty}`;
    if (!releasedAt) return this.find("rule", BenefitRuleSchema, enterpriseId, predicate, sql`ORDER BY version DESC`);
    const at = releasedAt.getTime();
    if (!releasedOnly || !Number.isFinite(at)) throw new MultimodalError("state_conflict", "发行版本须按明确办理时点读取已发布依据");
    // 有效期保存在原JSON；完整读取同编码发布历史后按原日期选择，不以发布时间提前替代，也不改旧期间。
    const versions = await this.all("rule", BenefitRuleSchema, enterpriseId, predicate, sql`ORDER BY version DESC`);
    return versions.find(value => Date.parse(value.validFrom) <= at);
  }
  async saveRule(value: BenefitRule, expectedRevision: number) {
    BenefitRuleSchema.parse(value);
    if (!expectedRevision && value.state !== "draft") throw new MultimodalError("state_conflict", "新权益规则须为草稿");
    if (expectedRevision) {
      const previous = await this.previous("rule", BenefitRuleSchema, value, expectedRevision);
      if (previous.code !== value.code || previous.kind !== value.kind || previous.version !== value.version) throw new MultimodalError("state_conflict", "权益版本身份不可修改");
      if (previous.state !== "draft") {
        if (previous.state !== "published" || value.state !== "retired") throw new MultimodalError("state_conflict", "已发布规则只可停止新发行");
        this.unchanged(previous, value, ["state"]);
      }
    }
    await this.save("rule", value, expectedRevision, [[sql`code`, value.code], [sql`name`, value.name], [sql`kind`, value.kind], [sql`version`, value.version], [sql`state`, value.state]]);
  }
  coupons(enterpriseId: string, query: BenefitsQuery, recipientId?: string) {
    return this.page("coupon", CouponIssueSchema, enterpriseId, query, sql`${query.customerId ? sql`AND customer_id=${query.customerId}` : empty}
      ${recipientId ? sql`AND (recipient_id IS NULL OR recipient_id=${recipientId})` : empty} ${query.search ? sql`AND strpos(rule_code, ${query.search})>0` : empty}`);
  }
  coupon(enterpriseId: string, id: string) { return this.find("coupon", CouponIssueSchema, enterpriseId, sql`id=${id}`); }
  async saveCoupon(value: CouponIssue, expectedRevision: number) {
    CouponIssueSchema.parse(value);
    if (value.pointsExchange && value.source !== "exchange" || !expectedRevision && value.source === "exchange" && !value.pointsExchange)
      throw new MultimodalError("state_conflict", "积分兑换原来源或扣分快照不完整");
    if (expectedRevision) this.unchanged(await this.previous("coupon", CouponIssueSchema, value, expectedRevision), value, ["state", "reservationId", "budgetAmount", "returnBlocked", "evidence"]);
    await this.save("coupon", value, expectedRevision, [[sql`rule_id`, value.ruleId], [sql`rule_code`, value.ruleCode], [sql`customer_id`, value.customerId],
      [sql`recipient_id`, value.recipientId], [sql`state`, value.state], [sql`valid_until`, new Date(value.validUntil)], [sql`budget_amount`, sql`CAST(${value.budgetAmount} AS NUMERIC)`],
      [sql`reservation_id`, value.reservationId], [sql`source`, value.source], [sql`source_id`, value.sourceId]]);
  }
  async couponUsage(enterpriseId: string, ruleCode: string, customerId: string | null, at: string) {
    const rows = await this.tx.$queryRaw<Array<{ count: bigint | number; budget: string }>>(sql`SELECT COUNT(*)::int AS count,
      CAST(COALESCE(SUM(CASE WHEN state='consumed' OR state IN ('available','reserved') AND valid_until>${new Date(at)} THEN budget_amount ELSE 0 END),0) AS TEXT) AS budget
      FROM "multimodal_coupon_issues" WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND rule_code=${ruleCode}
      ${customerId ? sql`AND customer_id=${customerId}` : empty}`);
    if (rows.length !== 1) throw new Error("未取得发行预算观察"); return { count: Number(rows[0].count), budget: rows[0].budget.includes(".") ? rows[0].budget : `${rows[0].budget}.00` };
  }
  reservation(enterpriseId: string, id: string) { return this.find("reservation", BenefitReservationSchema, enterpriseId, sql`id=${id}`); }
  quoteReservation(enterpriseId: string, quoteId: string) { return this.find("reservation", BenefitReservationSchema, enterpriseId, sql`quote_id=${quoteId}`); }
  async saveReservation(value: BenefitReservation, expectedRevision: number) {
    BenefitReservationSchema.parse(value);
    if (expectedRevision) this.unchanged(await this.previous("reservation", BenefitReservationSchema, value, expectedRevision), value, ["state", "orderId", "orderKind", "evidence"]);
    await this.save("reservation", value, expectedRevision, [[sql`quote_id`, value.quoteId], [sql`customer_id`, value.customerId], [sql`state`, value.state],
      [sql`valid_until`, new Date(value.validUntil)], [sql`order_id`, value.orderId]]);
  }
  returns(enterpriseId: string, reservationId: string) { return this.all("refund", BenefitReturnSchema, enterpriseId, sql`reservation_id=${reservationId}`, sql`ORDER BY created_at,id`); }
  saveReturn(value: BenefitReturn) {
    BenefitReturnSchema.parse(value);
    return this.save("refund", value, 0, [[sql`reservation_id`, value.reservationId], [sql`order_id`, value.orderId], [sql`source_id`, value.sourceId]]);
  }
  grants(enterpriseId: string, customerId: string, userId: string) { return this.all("grant", PointsGrantSchema, enterpriseId, sql`customer_id=${customerId} AND user_id=${userId}`, sql`ORDER BY created_at,id`); }
  grant(enterpriseId: string, id: string) { return this.find("grant", PointsGrantSchema, enterpriseId, sql`id=${id}`); }
  async saveGrant(value: PointsGrant, expectedRevision: number) {
    PointsGrantSchema.parse(value);
    if (BigInt(value.available) + BigInt(value.spent) + BigInt(value.expired) + BigInt(value.revoked) !== BigInt(value.granted)
      || BigInt(value.recoverable) > BigInt(value.spent)) throw new MultimodalError("state_conflict", "积分流水守恒不符");
    if (expectedRevision) this.unchanged(await this.previous("grant", PointsGrantSchema, value, expectedRevision), value, ["available", "spent", "expired", "revoked", "recoverable", "state"]);
    await this.save("grant", value, expectedRevision, [[sql`rule_id`, value.ruleId], [sql`rule_code`, value.ruleCode], [sql`customer_id`, value.customerId],
      [sql`user_id`, value.userId], [sql`suggestion_id`, value.suggestionId], [sql`granted`, sql`CAST(${value.granted} AS NUMERIC)`], [sql`state`, value.state],
      [sql`valid_until`, value.validUntil ? new Date(value.validUntil) : null]]);
  }
  async awardedPoints(enterpriseId: string, ruleCode: string) {
    const rows = await this.tx.$queryRaw<Array<{ total: string }>>(sql`SELECT CAST(COALESCE(SUM(granted),0) AS TEXT) AS total FROM "multimodal_points_grants"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND rule_code=${ruleCode}`);
    if (rows.length !== 1) throw new Error("未取得积分发行观察"); return rows[0].total;
  }
  async appendPoints(value: PointsLedger) {
    PointsLedgerSchema.parse(value);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能写入积分流水");
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_points_ledger" (tenant_id,enterprise_id,id,customer_id,user_id,grant_id,operation_id,kind,created_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.customerId},${value.userId},${value.grantId},${value.operationId},${value.kind},${new Date(value.createdAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  ledger(enterpriseId: string, query: BenefitsQuery, userId?: string) {
    return this.page("ledger", PointsLedgerSchema, enterpriseId, query, sql`${query.customerId ? sql`AND customer_id=${query.customerId}` : empty}
      ${userId ? sql`AND user_id=${userId}` : empty}`);
  }
  reward(enterpriseId: string, id: string) { return this.find("reward", SuggestionRewardSchema, enterpriseId, sql`id=${id}`); }
  suggestionReward(enterpriseId: string, suggestionId: string, kind: SuggestionReward["kind"]) { return this.find("reward", SuggestionRewardSchema, enterpriseId, sql`suggestion_id=${suggestionId} AND kind=${kind}`); }
  async rewardCandidates(enterpriseId: string, query: RewardCandidateQuery) {
    // 同类奖励的唯一约束也覆盖已撤回记录。先核成员和发行记录再分页，避免空页或错误总数。
    const search = query.search?.toLowerCase();
    const rows = await this.tx.$queryRaw<Array<(RewardCandidate & { total: number }) | { suggestionId: null; total: number }>>(sql`
      WITH eligible AS (
        SELECT s."id" AS "suggestionId", s."revision", s."updated_at", p."id" AS "customerId", s."body" ->> 'createdAt' AS "createdAt"
        FROM "multimodal_support_cases" s
        JOIN "multimodal_parties" p ON p."tenant_id" = s."tenant_id" AND p."enterprise_id" = s."enterprise_id"
          AND p."id" = s."body" ->> 'customerId' AND p."kind" = 'customer' AND p."state" = 'active'
        JOIN "multimodal_customer_members" m ON m."tenant_id" = p."tenant_id" AND m."enterprise_id" = p."enterprise_id"
          AND m."party_id" = p."id" AND m."user_id" = s."requester_user_id" AND m."body" -> 'active' = 'true'::jsonb
        WHERE s."tenant_id" = ${this.tenantId} AND s."enterprise_id" = ${enterpriseId}
          AND s."category" = 'suggestion' AND s."requester_audience" = 'client'
          AND s."body" ->> 'suggestionDecision' = 'approved' AND length(trim(s."body" ->> 'decisionEvidence')) > 0
          AND NOT EXISTS (SELECT 1 FROM "multimodal_suggestion_rewards" r
            WHERE r."tenant_id" = s."tenant_id" AND r."enterprise_id" = s."enterprise_id"
              AND r."suggestion_id" = s."id" AND r."kind" = ${query.kind})
          ${search ? sql`AND (strpos(lower(s."id"), ${search}) > 0 OR strpos(lower(p."id"), ${search}) > 0)` : empty}
      )
      SELECT page."suggestionId", page."revision", page."customerId", page."createdAt", totals.total
      FROM (SELECT COUNT(*)::int AS total FROM eligible) totals
      LEFT JOIN (SELECT * FROM eligible ORDER BY "updated_at" DESC, "suggestionId" DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE
      ORDER BY page."updated_at" DESC, page."suggestionId" DESC`);
    return { total: rows[0].total, rows: rows.flatMap(row => row.suggestionId === null ? [] : [{ suggestionId: row.suggestionId,
      customerId: row.customerId, revision: Number(row.revision), createdAt: row.createdAt }]) };
  }
  rewards(enterpriseId: string, query: BenefitsQuery) {
    const search = query.search?.toLowerCase();
    return this.page("reward", SuggestionRewardSchema, enterpriseId, query, sql`
      ${query.customerId ? sql`AND "customer_id"=${query.customerId}` : empty}
      ${query.kind ? sql`AND "kind"=${query.kind}` : empty}
      ${search ? sql`AND (strpos(lower("suggestion_id"), ${search}) > 0 OR strpos(lower("customer_id"), ${search}) > 0
        OR strpos(lower("body" ->> 'assetId'), ${search}) > 0)` : empty}`);
  }
  async saveReward(value: SuggestionReward, expectedRevision: number) {
    SuggestionRewardSchema.parse(value);
    if (expectedRevision) this.unchanged(await this.previous("reward", SuggestionRewardSchema, value, expectedRevision), value, ["state", "recoverablePoints", "recoverableAmount", "evidence"]);
    await this.save("reward", value, expectedRevision, [[sql`suggestion_id`, value.suggestionId], [sql`customer_id`, value.customerId], [sql`user_id`, value.userId],
      [sql`kind`, value.kind], [sql`rule_id`, value.ruleId], [sql`state`, value.state]]);
  }
  expiredCoupons(enterpriseId: string, at: string, limit: number) {
    return this.all("coupon", CouponIssueSchema, enterpriseId, sql`state IN ('available','reserved') AND valid_until<=${new Date(at)}`, sql`ORDER BY valid_until,id LIMIT ${limit}`);
  }
  expiredGrants(enterpriseId: string, at: string, limit: number) {
    return this.all("grant", PointsGrantSchema, enterpriseId, sql`state='active' AND valid_until<=${new Date(at)}`, sql`ORDER BY valid_until,id LIMIT ${limit}`);
  }
  expiredReservations(enterpriseId: string, at: string, limit: number) {
    return this.all("reservation", BenefitReservationSchema, enterpriseId, sql`state='reserved' AND valid_until<=${new Date(at)}`, sql`ORDER BY valid_until,id LIMIT ${limit}`);
  }
}

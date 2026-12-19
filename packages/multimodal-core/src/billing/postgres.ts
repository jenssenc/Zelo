/** 计费仓储参加原企业SQL事务及租户锁；仅访问固定表，原操作收据由中心仓储在同一提交保存。 */
import { empty, type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../postgres-sql";
import { z } from "zod";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { ChargeDefinitionSchema, PricingRuleSchema, TaxProfileSchema, type BillingQuery, type ChargeDefinition, type PricingRule, type TaxProfile } from "./contracts";
import type { BillingRepository } from "./ports";
import { assertScheduledRuleRetirement, pricingEffectiveUntil } from "./retirement";

type Indexed = { id: string; revision: number | bigint; body: unknown };
type RecordValue = ChargeDefinition | TaxProfile | PricingRule;
const tables = { charge: sql`"multimodal_charge_definitions"`, tax: sql`"multimodal_tax_profiles"`, rule: sql`"multimodal_pricing_rules"` };
export class PostgresBillingRepository implements BillingRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode<Value extends RecordValue>(schema: z.ZodType<Value>, row: Indexed, enterpriseId: string) {
    const value = schema.parse(row.body);
    if (value.id !== row.id || value.revision !== Number(row.revision) || value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId)
      throw new Error("计费索引与持久对象不一致");
    return value;
  }
  private write(value: RecordValue, expectedRevision: number) {
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能写入该计费范围");
    if (value.revision !== expectedRevision + 1) throw new MultimodalError("revision_conflict", "计费修订不连续");
  }
  private async page<Value extends RecordValue>(kind: keyof typeof tables, schema: z.ZodType<Value>, enterpriseId: string, query: BillingQuery) {
    const table = tables[kind], order = query.sort === "code_asc" ? sql`code ASC,revision DESC,id ASC`
      : query.sort === "version_desc" && kind !== "charge" ? sql`version DESC,id ASC` : sql`updated_at DESC,id DESC`;
    const rows = await this.tx.$queryRaw<Array<Indexed & { total: number | bigint }>>(sql`
      WITH visible AS (SELECT * FROM ${table} WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND state<>'deleted'
        ${query.state ? sql`AND state=${query.state}` : empty} ${query.code ? sql`AND code=${query.code}` : empty}
        ${query.search ? sql`AND (strpos(code, ${query.search})>0 OR strpos(name, ${query.search})>0)` : empty}
        ${kind === "charge" && query.category ? sql`AND category=${query.category}` : empty}
        ${kind === "rule" && query.direction ? sql`AND direction=${query.direction}` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals
      LEFT JOIN (SELECT * FROM visible ORDER BY ${order} LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY ${order}`);
    if (!rows.length) throw new Error("计费分页缺少同范围总数");
    return { total: Number(rows[0].total), rows: rows.filter(row => row.id).map(row => this.decode(schema, row, enterpriseId)) };
  }
  private async find<Value extends RecordValue>(table: Sql, schema: z.ZodType<Value>, enterpriseId: string, id: string) {
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT id,revision,body FROM ${table} WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND id=${id}`);
    return rows[0] && this.decode(schema, rows[0], enterpriseId);
  }
  private async latest<Value extends RecordValue>(kind: keyof typeof tables, schema: z.ZodType<Value>, enterpriseId: string, code: string) {
    const order = kind === "charge" ? sql`revision DESC` : sql`version DESC`;
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT id,revision,body FROM ${tables[kind]} WHERE tenant_id=${this.tenantId}
      AND enterprise_id=${enterpriseId} AND code=${code} ORDER BY ${order} LIMIT 1`);
    return rows[0] && this.decode(schema, rows[0], enterpriseId);
  }
  charges(enterpriseId: string, query: BillingQuery) { return this.page("charge", ChargeDefinitionSchema, enterpriseId, query); }
  charge(enterpriseId: string, id: string) { return this.find(tables.charge, ChargeDefinitionSchema, enterpriseId, id); }
  chargeByCode(enterpriseId: string, code: string) { return this.latest("charge", ChargeDefinitionSchema, enterpriseId, code); }
  async saveCharge(value: ChargeDefinition, expectedRevision: number) {
    ChargeDefinitionSchema.parse(value); this.write(value, expectedRevision);
    if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_charge_definitions" (tenant_id,enterprise_id,id,code,name,category,state,revision,updated_at,body)
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.code},${value.name},${value.category},${value.state},${value.revision},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_charge_definitions" SET name=${value.name},category=${value.category},state=${value.state},revision=${value.revision},
        updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB) WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId}
        AND id=${value.id} AND code=${value.code} AND revision=${expectedRevision} AND state<>'deleted'`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "收费项已变化");
    }
  }
  private async referenced(enterpriseId: string, id: string, column: Sql) {
    const rows = await this.tx.$queryRaw<Array<{ present: number | bigint }>>(sql`SELECT EXISTS(SELECT 1 FROM "multimodal_pricing_rules"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND ${column}=${id}) AS present`);
    return rows.length !== 1 || Number(rows[0].present) !== 0;
  }
  chargeReferenced(enterpriseId: string, id: string) { return this.referenced(enterpriseId, id, sql`charge_definition_id`); }
  taxReferenced(enterpriseId: string, id: string) { return this.referenced(enterpriseId, id, sql`tax_profile_id`); }
  taxes(enterpriseId: string, query: BillingQuery) { return this.page("tax", TaxProfileSchema, enterpriseId, query); }
  tax(enterpriseId: string, id: string) { return this.find(tables.tax, TaxProfileSchema, enterpriseId, id); }
  latestTax(enterpriseId: string, code: string) { return this.latest("tax", TaxProfileSchema, enterpriseId, code); }
  rules(enterpriseId: string, query: BillingQuery) { return this.page("rule", PricingRuleSchema, enterpriseId, query); }
  rule(enterpriseId: string, id: string) { return this.find(tables.rule, PricingRuleSchema, enterpriseId, id); }
  latestRule(enterpriseId: string, code: string) { return this.latest("rule", PricingRuleSchema, enterpriseId, code); }
  private immutable(previous: TaxProfile | PricingRule, value: TaxProfile | PricingRule) {
    const lifecycle = new Set(["state", "revision", "updatedAt", "updatedBy", "retireAt"]);
    const body = (record: TaxProfile | PricingRule) => JSON.stringify(Object.fromEntries(Object.entries(record).filter(([key]) => !lifecycle.has(key))));
    if (previous.state !== "draft") {
      if (previous.state !== "published" || body(previous) !== body(value))
        throw new MultimodalError("state_conflict", "发布版本内容不可修改，停用须保留原快照");
      if (value.state === "published" && "snapshot" in previous && "snapshot" in value) {
        if (previous.retireAt === value.retireAt || value.retireAt === undefined)
          throw new MultimodalError("state_conflict", "原发布版本只能修改明确的未生效停用计划");
        assertScheduledRuleRetirement(previous, value.retireAt, value.updatedAt);
      } else if (value.state !== "retired" || "snapshot" in previous && "snapshot" in value && previous.retireAt !== value.retireAt)
        throw new MultimodalError("state_conflict", "停用须保留原版本及原排定记录");
    }
    if (previous.code !== value.code || previous.version !== value.version) throw new MultimodalError("state_conflict", "版本身份不可修改");
  }
  private async publication(value: PricingRule) {
    if (value.state !== "published") return;
    if (!value.snapshot) throw new MultimodalError("state_conflict", "发布计费版本缺少原计费快照");
    // 原租户写锁覆盖查询和CAS；不按版本号悄悄赋予新规则优先级，也不修改旧规则有效期。
    const rows = await this.tx.$queryRaw<Indexed[]>(sql`SELECT id,revision,body FROM "multimodal_pricing_rules"
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND state='published' AND id<>${value.id}
      AND (code=${value.code} OR (direction=${value.direction} AND charge_definition_id=${value.chargeDefinitionId}))`);
    const start = Date.parse(value.validFrom), end = pricingEffectiveUntil(value);
    if (start >= end) return;
    for (const row of rows) {
      const other = this.decode(PricingRuleSchema, row, value.enterpriseId);
      if (!other.snapshot) throw new MultimodalError("state_conflict", "原已发布规则缺少适用依据，须先核对原版本");
      const sameScope = other.code === value.code || other.direction === value.direction && other.chargeDefinitionId === value.chargeDefinitionId
        && other.currency === value.currency && other.unit === value.unit && other.snapshot.seller.kind === value.snapshot.seller.kind
        && other.snapshot.seller.id === value.snapshot.seller.id;
      if (sameScope && Date.parse(other.validFrom) < pricingEffectiveUntil(other)
        && start < pricingEffectiveUntil(other) && Date.parse(other.validFrom) < end)
        throw new MultimodalError("state_conflict", "同一适用范围已有生效期重叠的计费版本；请停用原版本或调整未发布版本的期间");
    }
  }
  async saveTax(value: TaxProfile, expectedRevision: number, previousState?: TaxProfile["state"]) {
    TaxProfileSchema.parse(value); this.write(value, expectedRevision);
    if (!expectedRevision) {
      if (value.state !== "draft") throw new MultimodalError("state_conflict", "新税务版本须为草稿");
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_tax_profiles" (tenant_id,enterprise_id,id,code,name,version,state,revision,updated_at,body)
        VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.code},${value.name},${value.version},${value.state},${value.revision},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    } else {
      const previous = await this.tax(value.enterpriseId, value.id);
      if (!previous || previous.revision !== expectedRevision || previous.state !== previousState) throw new MultimodalError("revision_conflict", "税务版本已变化");
      this.immutable(previous, value);
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_tax_profiles" SET name=${value.name},state=${value.state},revision=${value.revision},
        updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB) WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId}
        AND id=${value.id} AND revision=${expectedRevision} AND state=${previousState}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "税务版本已变化");
    }
  }
  async saveRule(value: PricingRule, expectedRevision: number, previousState?: PricingRule["state"]) {
    PricingRuleSchema.parse(value); this.write(value, expectedRevision);
    if (!expectedRevision) {
      if (value.state !== "draft") throw new MultimodalError("state_conflict", "新计费版本须为草稿");
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_pricing_rules" (tenant_id,enterprise_id,id,code,name,version,direction,charge_definition_id,tax_profile_id,state,revision,updated_at,body)
        VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.code},${value.name},${value.version},${value.direction},${value.chargeDefinitionId},${value.taxProfileId},${value.state},${value.revision},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
    } else {
      const previous = await this.rule(value.enterpriseId, value.id);
      if (!previous || previous.revision !== expectedRevision || previous.state !== previousState) throw new MultimodalError("revision_conflict", "计费版本已变化");
      this.immutable(previous, value);
      await this.publication(value);
      const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_pricing_rules" SET name=${value.name},direction=${value.direction},charge_definition_id=${value.chargeDefinitionId},
        tax_profile_id=${value.taxProfileId},state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expectedRevision} AND state=${previousState}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "计费版本已变化");
    }
  }
}

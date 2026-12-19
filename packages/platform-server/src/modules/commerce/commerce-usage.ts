/** 周期用量及即时占用的原事务参加者。只接受宿主静态登记的来源并现场核实原事实；
 * 没有HTTP任意报数入口，不把模型/前端字段当计量依据，也不修改AI/行业资金账。 */
import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CommerceUsageView } from "@rental-os/platform-contracts/commerce";
import { readCommerceSubscriptionTerm } from "../subscription/subscription-commerce-reader";
import { commerceCount, commerceUsagePeriod } from "./commerce-policy";
import { readCommercePlan, type CommerceSql } from "./commerce-store";

export interface CommerceUsageFact {
  tenantId: string; meterCode: string; sourceId: string; quantity: string; occurredAt: Date;
  /** 正负调整只来自原事实的明确修正；不是覆盖已结账周期。 */
  adjustment?: { sourceId: string; expectedQuantity: string; reason: string };
}
export interface CommerceUsageAuthority {
  readonly meterCode: string;
  readonly unit: "count" | "byte";
  readonly kind: "occupancy" | "period_total";
  /** 声明只观察原业务发生量，由商业账统一叠加该期分录。旧来源默认继续提供完整调整后用量。 */
  readonly periodObservation?: "raw_occurrences";
  confirm(transaction: CommerceSql, fact: Readonly<CommerceUsageFact>): Promise<void>;
  /** 即时占用读当前原事实；raw_occurrences 仅返回发生在[start,end)的原用量。null表示缺依据。 */
  observe(transaction: CommerceSql, input: { tenantId: string; start: Date; end: Date }): Promise<string | null>;
}
export interface CommerceServiceIdentityAuthority {
  readonly source: string;
  confirm(transaction: CommerceSql, input: { tenantId: string; subjectId: string; active: boolean }): Promise<void>;
}

export class CommerceUsage {
  private readonly authorities: ReadonlyMap<string, CommerceUsageAuthority>;
  private readonly services: ReadonlyMap<string, CommerceServiceIdentityAuthority>;
  constructor(authorities: readonly CommerceUsageAuthority[] = [],
    services: readonly CommerceServiceIdentityAuthority[] = []) {
    if (new Set(authorities.map(x => x.meterCode)).size !== authorities.length || authorities.length > 32
      || authorities.some(x => !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){1,3}$/u.test(x.meterCode) || typeof x.confirm !== "function" || typeof x.observe !== "function"
        || (x.periodObservation !== undefined && (x.kind !== "period_total" || x.periodObservation !== "raw_occurrences")))
      || new Set(services.map(x => x.source)).size !== services.length || services.length > 16
      || services.some(x => !/^[a-z][a-z0-9.-]{0,63}$/u.test(x.source) || typeof x.confirm !== "function")) throw new Error("commerce_source_registration_invalid");
    this.authorities = new Map(authorities.map(x => [x.meterCode, x])); this.services = new Map(services.map(x => [x.source, x]));
  }
  private async context(tx: CommerceSql, tenantId: string, at?: Date) {
    if (!tx || "$transaction" in tx) throw new Error("commerce_requires_original_transaction");
    await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
    const now = at ?? new Date(), current = await readCommerceSubscriptionTerm(tx, tenantId, now);
    if (!current?.commercePlanVersionId || current.plan !== "STANDARD" || !current.billingAnniversary)
      throw new ServiceUnavailableException("原商业订阅或账期锚点不可用");
    const plan = await readCommercePlan(tx, current.commercePlanVersionId);
    if (!plan) throw new ServiceUnavailableException("原目录版本不可用");
    return { current, plan, now };
  }
  private async observedTotal(tx: CommerceSql, authority: CommerceUsageAuthority, tenantId: string,
    period: { start: Date; end: Date }, pendingDelta = 0n): Promise<bigint | null> {
    const raw = await authority.observe(tx, { tenantId, ...period });
    if (raw === null) return null;
    let total = commerceCount(raw, "observed");
    if (authority.periodObservation === "raw_occurrences") {
      const entries = await tx.$queryRaw<Array<{ amount: bigint | null }>>`SELECT CAST(SUM("appliedQuantity") AS BIGINT) AS amount FROM commerce_usage_entries
        WHERE "tenantId" = ${tenantId} AND "meterCode" = ${authority.meterCode} AND "periodStart" = ${period.start}
          AND ("adjustmentOf" IS NOT NULL OR "occurredAt" < ${period.start} OR "occurredAt" >= ${period.end})`;
      if (entries.length !== 1) throw new ServiceUnavailableException("原周期调整无法核对");
      total += BigInt(String(entries[0].amount ?? 0)) + pendingDelta;
    }
    if (total < 0n || total > 9_007_199_254_740_991n) throw new ConflictException("调整后原用量超出有效范围");
    return total;
  }
  async record(transaction: CommerceSql, input: CommerceUsageFact) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,190}$/u.test(input.sourceId)) throw new Error("commerce_usage_source_invalid");
    const authority = this.authorities.get(input.meterCode);
    if (!authority) throw new ServiceUnavailableException("宿主没有登记该计量来源权威");
    const { current, plan, now } = await this.context(transaction, input.tenantId);
    const definition = plan.policy.usage.find(row => row.code === input.meterCode);
    if (!definition || definition.kind !== authority.kind || definition.unit !== authority.unit) throw new ConflictException("原套餐未配置相同口径的计量");
    const quantity = commerceCount(input.quantity, "quantity");
    if (!(input.occurredAt instanceof Date) || !Number.isFinite(input.occurredAt.getTime()) || input.occurredAt > now) throw new Error("commerce_usage_time_invalid");
    const fingerprint = requestFingerprint({ ...input, occurredAt: input.occurredAt.toISOString() });
    await authority.confirm(transaction, input);
    const prior = await transaction.$queryRaw<Array<{ fingerprint: string }>>`SELECT "fingerprint" FROM commerce_usage_entries
      WHERE "tenantId" = ${input.tenantId} AND "meterCode" = ${input.meterCode} AND "sourceId" = ${input.sourceId}`;
    if (prior.length) {
      if (prior[0].fingerprint !== fingerprint) throw new ConflictException("原计量来源不能重记不同数量");
      await authority.confirm(transaction, input);
      return { duplicate: true };
    }
    const period = definition.kind === "period_total" ? commerceUsagePeriod(current.billingAnniversary!, input.adjustment ? now : input.occurredAt)
      : { start: new Date("2000-01-01T00:00:00Z"), end: new Date("9999-12-31T00:00:00Z") };
    let delta = quantity, applied = quantity, overlay = 0n, reason: string | null = null;
    if (input.adjustment) {
      if (!input.adjustment.reason.trim() || input.adjustment.reason.length > 512 || input.adjustment.sourceId === input.sourceId)
        throw new Error("commerce_usage_adjustment_invalid");
      const original = await transaction.$queryRaw<Array<{ quantity: bigint; periodStart: Date; adjustmentOf: string | null }>>`SELECT "quantity", "periodStart", "adjustmentOf" FROM commerce_usage_entries
        WHERE "tenantId" = ${input.tenantId} AND "meterCode" = ${input.meterCode} AND "sourceId" = ${input.adjustment.sourceId}`;
      if (original.length !== 1 || original[0].adjustmentOf) throw new ConflictException("调整须引用最初原事实，不能对调整再次套调整");
      const changes = await transaction.$queryRaw<Array<{ amount: bigint | null }>>`SELECT CAST(SUM("quantity") AS BIGINT) AS amount FROM commerce_usage_entries
        WHERE "tenantId" = ${input.tenantId} AND "meterCode" = ${input.meterCode} AND "adjustmentOf" = ${input.adjustment.sourceId}`;
      const previous = original[0].quantity + BigInt(String(changes[0]?.amount ?? 0));
      if (previous !== commerceCount(input.adjustment.expectedQuantity, "adjustment.expectedQuantity"))
        throw new ConflictException("原计量已修正，不能用另一操作键重复减计");
      delta = quantity - previous; applied = delta; reason = input.adjustment.reason;
      // 迟到修正有账但不倒改已结周期；负修正不制造当前周期的新消费额度。
      if (definition.kind === "period_total") {
        if (original[0].periodStart.getTime() !== period.start.getTime() && delta < 0n) applied = 0n;
        overlay = applied;
      }
    } else if (period.end <= now) {
      Object.assign(period, commerceUsagePeriod(current.billingAnniversary!, now));
      reason = "late_original_from_closed_period";
      overlay = applied;
    }
    const rows = await transaction.$queryRaw<Array<{ closedAt: Date | null }>>`SELECT "closedAt" FROM commerce_usage_periods
      WHERE "tenantId" = ${input.tenantId} AND "meterCode" = ${input.meterCode} AND "periodStart" = ${period.start} FOR UPDATE`;
    if (rows[0]?.closedAt || period.end <= now) throw new ConflictException("原周期已结束，迟到事实须使用有来源的跨周期调整，不追改已结周期");
    const total = await this.observedTotal(transaction, authority, input.tenantId, period, overlay);
    if (total === null) throw new ServiceUnavailableException("缺少原业务完整用量，不能从缺行推导可用额度");
    if (applied > 0n && (total > BigInt(definition.limit) || !current.startAt || !current.endAt || current.startAt > now || current.endAt <= now))
      throw new ConflictException("当前订阅已受限或用量将超额，保留历史用量和原结果");
    await authority.confirm(transaction, input);
    await transaction.$executeRaw`INSERT INTO commerce_usage_periods ("tenantId", "meterCode", "periodStart", "periodEnd", "planVersionId", "used")
      VALUES (${input.tenantId}, ${input.meterCode}, ${period.start}, ${period.end}, ${plan.id}, ${total})
      ON CONFLICT ("tenantId", "meterCode", "periodStart") DO UPDATE SET "used" = EXCLUDED."used"`;
    await transaction.$executeRaw`INSERT INTO commerce_usage_entries ("tenantId", "meterCode", "sourceId", "fingerprint", "quantity", "appliedQuantity", "planVersionId", "reason", "occurredAt", "periodStart", "adjustmentOf", "recordedAt")
      VALUES (${input.tenantId}, ${input.meterCode}, ${input.sourceId}, ${fingerprint}, ${delta}, ${applied}, ${plan.id}, ${reason}, ${input.occurredAt}, ${period.start}, ${input.adjustment?.sourceId ?? null}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
    return { duplicate: false };
  }

  async read(transaction: CommerceSql, tenantId: string, at?: Date): Promise<CommerceUsageView[]> {
    const { current, plan, now } = await this.context(transaction, tenantId, at);
    const result: CommerceUsageView[] = [];
    for (const definition of plan.policy.usage) {
      const period = definition.kind === "period_total" ? commerceUsagePeriod(current.billingAnniversary!, now < current.billingAnniversary! ? current.billingAnniversary! : now)
        : { start: new Date("2000-01-01T00:00:00Z"), end: new Date("9999-12-31T00:00:00Z") };
      const rows = await transaction.$queryRaw<Array<{ closedAt: Date | null; planVersionId: string }>>`SELECT "closedAt", "planVersionId" FROM commerce_usage_periods
        WHERE "tenantId" = ${tenantId} AND "meterCode" = ${definition.code} AND "periodStart" = ${period.start}`;
      const authority = this.authorities.get(definition.code);
      const value = authority?.kind === definition.kind && authority.unit === definition.unit
        ? await this.observedTotal(transaction, authority, tenantId, period) : null;
      result.push({ ...definition, periodStart: definition.kind === "period_total" ? period.start.toISOString() : null,
        periodEnd: definition.kind === "period_total" ? period.end.toISOString() : null, used: value?.toString() ?? null,
        recordedPlanVersionId: rows[0]?.planVersionId ?? null, limitPlanVersionId: plan.id,
        availability: value === null ? "unavailable" : "observed", closed: !!rows[0]?.closedAt || period.end <= now });
    }
    return result;
  }

  async serviceIdentity(transaction: CommerceSql, input: { tenantId: string; source: string; subjectId: string; active: boolean }) {
    const authority = this.services.get(input.source);
    if (!transaction || "$transaction" in transaction || !authority || !input.tenantId || !input.subjectId || input.subjectId.length > 191
      || typeof input.active !== "boolean") throw new ServiceUnavailableException("缺少同Native或已登记服务身份权威");
    await transaction.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${input.tenantId} FOR UPDATE`;
    const current = await readCommerceSubscriptionTerm(transaction, input.tenantId), managed = !!current?.commercePlanVersionId;
    await authority.confirm(transaction, input);
    const prior = (await transaction.$queryRaw<Array<{ active: boolean | number }>>`SELECT "active" FROM commerce_service_occupancies
      WHERE "tenantId" = ${input.tenantId} AND "source" = ${input.source} AND "subjectId" = ${input.subjectId}`)[0];
    const wasActive = prior?.active === true || prior?.active === 1;
    if (input.active && !wasActive && managed) {
      const plan = await readCommercePlan(transaction, current!.commercePlanVersionId!);
      if (!plan || current!.plan !== "STANDARD") throw new ServiceUnavailableException("原服务身份配额版本不可用");
      const count = await transaction.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS count FROM commerce_service_occupancies WHERE "tenantId" = ${input.tenantId} AND "active" = TRUE`;
      if (count.length !== 1 || !Number.isSafeInteger(Number(count[0].count)) || Number(count[0].count) < 0)
        throw new ServiceUnavailableException("原服务身份占用无法核对");
      const now = new Date();
      if (Number(count[0].count) >= plan.policy.serviceIdentities || !current!.startAt || !current!.endAt || current!.startAt > now || current!.endAt <= now)
        throw new ConflictException("服务身份配额已满或订阅受限，不自动转成人类席位");
    }
    await authority.confirm(transaction, input);
    if (wasActive === input.active) return { changed: false, managed, occupied: wasActive };
    await transaction.$executeRaw`INSERT INTO commerce_service_occupancies ("tenantId", "source", "subjectId", "active", "acquiredAt", "releasedAt")
      VALUES (${input.tenantId}, ${input.source}, ${input.subjectId}, ${input.active}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), ${input.active ? null : new Date()})
      ON CONFLICT ("tenantId", "source", "subjectId") DO UPDATE SET
        "active" = EXCLUDED."active",
        "acquiredAt" = CASE WHEN EXCLUDED."active" THEN (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') ELSE commerce_service_occupancies."acquiredAt" END,
        "releasedAt" = EXCLUDED."releasedAt"`;
    return { changed: true, managed, occupied: input.active };
  }
}

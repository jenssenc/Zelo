/** 经营账单/人工核款与原订阅的同事务交接。原账单冻结期间与金额，到账与权益分开记录；
 * 迟到付款保留paid_pending_review，不覆盖已变化订阅，也不让返回页确认付款。 */
import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CommerceChangePreview, CommerceInvoiceView, CommercePaymentResult, CommerceScheduledTermView, CommerceTenantView, CommerceRefundView,
  ConfirmCommerceManualPaymentRequest, CreateCommerceInvoiceRequest, PreviewCommerceChangeRequest, ResolveCommerceInvoiceRequest } from "@rental-os/platform-contracts/commerce";
import type { SubscriptionService } from "../subscription/subscription.service";
import type { StoredSubscriptionEvent, StoredSubscriptionSegment } from "../subscription/subscription-store";
import { CommerceAccess, commerceUnknown } from "./commerce-access";
import { commerceMoney, commerceOperationKey, quoteCommerceChange, type CommerceOriginalTerm } from "./commerce-policy";
import { CommerceSeats } from "./commerce-seats";
import { commerceJson, invoiceQuote, readCommercePlan, type CommerceTransaction, type StoredCommerceInvoice } from "./commerce-store";
import type { CommerceUsage } from "./commerce-usage";
import type { CommerceEvents } from "./commerce-events";

export interface StoredCommercePayment {
  id: string; tenantId: string; invoiceId: string; operationKey: string; requestHash: string; method: "manual" | "stripe_test";
  configId: string | null; providerObjectId: string | null; providerChargeId: string | null; externalReference: string | null;
  amountMinor: bigint; currency: string; state: CommercePaymentResult["status"]; checkoutUrl: string | null;
  reason: string | null; createdBy: string; createdAt: Date; dispatchedAt: Date | null; confirmedAt: Date | null;
}
export function paymentResult(row: StoredCommercePayment): CommercePaymentResult {
  if (row.currency !== "USD") throw new ServiceUnavailableException("原付款币种不受当前合同支持");
  return { id: row.id, invoiceId: row.invoiceId, method: row.method, status: row.state,
    amount: commerceMoney({ currency: "USD", minorUnit: 2, amountMinor: String(row.amountMinor) }, "payment", true),
    providerObjectId: row.providerObjectId, confirmedAt: row.confirmedAt?.toISOString() ?? null,
    nextAction: row.state === "prepared" ? "dispatch_original" : ["unknown", "dispatching", "pending"].includes(row.state) ? row.state === "pending" && row.checkoutUrl ? "open_checkout" : "query_original" : "none",
    ...(row.state === "pending" && row.checkoutUrl ? { checkoutUrl: row.checkoutUrl } : {}) };
}
export interface StoredCommerceRefund {
  id: string; tenantId: string; paymentId: string; operationKey: string; requestHash: string; providerObjectId: string | null;
  manualReference: string | null; amountMinor: bigint; currency: string; state: CommerceRefundView["status"]; reason: string;
  policyVersion: string; createdBy: string; createdAt: Date; dispatchedAt: Date | null; confirmedAt: Date | null;
}
export function refundResult(row: StoredCommerceRefund, method: StoredCommercePayment["method"]): CommerceRefundView {
  if (row.currency !== "USD") throw new ServiceUnavailableException("原退款币种无法核对");
  return { id: row.id, paymentId: row.paymentId, amount: commerceMoney({ currency: "USD", minorUnit: 2, amountMinor: String(row.amountMinor) }),
    status: row.state, entitlementEffect: "unchanged", originalResultRequired: ["unknown", "dispatching", "pending"].includes(row.state),
    nextAction: row.state === "prepared" ? method === "manual" ? "confirm_manual" : "dispatch_original"
      : ["unknown", "dispatching", "pending"].includes(row.state) ? "query_original" : "none" };
}
const scope = (operator: boolean, write = false) => operator ? "operator" as const : write ? "tenant_manage" as const : "tenant_read" as const;

export class CommerceBillingService {
  constructor(readonly access: CommerceAccess, private readonly subscriptions: SubscriptionService,
    private readonly seats: CommerceSeats, private readonly usage: CommerceUsage, readonly events?: CommerceEvents) {}

  async lockedInvoice(tx: CommerceTransaction, tenantId: string, id: string) {
    const row = (await tx.$queryRaw<StoredCommerceInvoice[]>`SELECT * FROM commerce_invoices WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`)[0];
    if (!row) throw new NotFoundException("原账单不存在或不属于受权租户");
    return row;
  }

  private async confirmedSchedule(tx: CommerceTransaction, tenantId: string, next: StoredSubscriptionSegment) {
    const reference = /^commerce:([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/u.exec(next.reason ?? "")?.[1];
    if (!reference || next.plan !== "STANDARD" || !next.commercePlanVersionId || !next.startAt || !next.endAt || !next.billingAnniversary) return null;
    const row = (await tx.$queryRaw<StoredCommerceInvoice[]>`SELECT * FROM commerce_invoices
      WHERE "tenantId" = ${tenantId} AND "id" = ${reference} AND "state" = 'applied'`)[0];
    if (!row?.appliedAt || !row.paidAt || !row.subscriptionEventId || row.amountMinor <= 0n) return null;
    const original = invoiceQuote(row), resolution = row.resolution ? commerceJson<CommerceInvoiceView["resolution"]>(row.resolution) : null;
    const applied = resolution ? resolution.kind === "apply" ? resolution.quote : null : original;
    if (!applied || !["renew", "downgrade"].includes(applied.kind) || applied.targetPlanVersionId !== next.commercePlanVersionId
      || applied.periodStart !== next.startAt.toISOString() || applied.periodEnd !== next.endAt.toISOString()
      || applied.billingAnchor !== next.billingAnniversary.toISOString()) return null;
    const plan = await readCommercePlan(tx, next.commercePlanVersionId);
    return plan && { plan, invoiceId: row.id, startAt: next.startAt, endAt: next.endAt, billingAnchor: next.billingAnniversary,
      cancelAtPeriodEnd: next.cancelAtPeriodEnd ?? false, id: next.id };
  }

  private async appliedPeriod(tx: CommerceTransaction, row: StoredCommerceInvoice): Promise<CommerceInvoiceView["appliedPeriod"]> {
    if (!row.appliedAt || !row.subscriptionEventId) return null;
    const event = (await tx.$queryRaw<Array<Pick<StoredSubscriptionEvent, "afterJson">>>`SELECT "afterJson" FROM subscription_events
      WHERE "tenantId" = ${row.tenantId} AND "id" = ${row.subscriptionEventId}`)[0];
    if (!event?.afterJson) return null;
    const state = commerceJson<{ commerceOperationId?: string; startAt?: string; endAt?: string }>(event.afterJson);
    return state.commerceOperationId === row.id && typeof state.startAt === "string" && typeof state.endAt === "string"
      && Number.isFinite(Date.parse(state.startAt)) && Date.parse(state.endAt) > Date.parse(state.startAt)
      ? { startAt: state.startAt, endAt: state.endAt } : null;
  }

  private async previewIn(tx: CommerceTransaction, tenantId: string, input: PreviewCommerceChangeRequest, quotedAt?: Date) {
    const tenant = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS "status" FROM "Tenant" WHERE "id" = ${tenantId}`;
    if (tenant.length !== 1 || tenant[0].status.toLowerCase() !== "active")
      throw new ConflictException("冻结或停用租户保留核账入口，不能新办理套餐权益");
    const observedAt = new Date();
    const { current, next } = await this.subscriptions.readCommerceStateInTransaction(tx, tenantId, observedAt);
    if (current && !current.commercePlanVersionId) throw new ConflictException("该租户沿原年费合同办理，不能自动转入通用月度目录");
    const source = current?.commercePlanVersionId ? await readCommercePlan(tx, current.commercePlanVersionId) : null,
      target = input.targetPlanVersionId ? await readCommercePlan(tx, input.targetPlanVersionId) : null;
    const occupancy = target ? await this.seats.observe(tx, tenantId, observedAt) : null;
    const scheduled = next && input.kind === "cancel" ? await this.confirmedSchedule(tx, tenantId, next) : null;
    const term: CommerceOriginalTerm | null = current ? {
      revision: current.revision, planVersionId: current.commercePlanVersionId!,
      startAt: current.startAt!, endAt: current.endAt!, billingAnchor: current.billingAnniversary!, trial: current.source === "PILOT",
      cancelAtPeriodEnd: current.cancelAtPeriodEnd ?? false, scheduledTerm: next ? scheduled ?? "unavailable" : null
    } : null;
    if (current && (!term?.startAt || !term.endAt || !term.billingAnchor || current.plan !== "STANDARD"))
      throw new ServiceUnavailableException("原商业订阅期限/映射不完整，不能猜测可用权益");
    let humans = occupancy ? occupancy.activeMembers + occupancy.reservedInvitations : 0;
    if (target && !occupancy) {
      const count = await tx.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS count FROM "User" WHERE "tenantId" = ${tenantId} AND "isActive" = TRUE AND "isSaasAdmin" = FALSE`;
      humans = Number(count[0]?.count);
    }
    const usage = target && current?.commercePlanVersionId ? (await this.usage.read(tx, tenantId, observedAt)).filter(row => row.used !== null
      && target.policy.usage.some(meter => meter.code === row.code && meter.kind === row.kind && meter.unit === row.unit)) : [];
    return quoteCommerceChange({ kind: input.kind, current: term, source, target, expectedRevision: input.expectedRevision, at: quotedAt ?? observedAt,
      occupancy: { humans, services: occupancy?.serviceIdentities ?? 0, usage: Object.fromEntries(usage.map(row => [row.code, row.used!])) } });
  }

  async tenant(tenantId: string, operator = false): Promise<CommerceTenantView> {
    const result = await this.access.run(scope(operator), tenantId, async tx => {
      const at = new Date();
      const { current, next } = await this.subscriptions.readCommerceStateInTransaction(tx, tenantId, at);
      const plan = current?.commercePlanVersionId ? await readCommercePlan(tx, current.commercePlanVersionId) : null;
      const scheduled = next && plan ? await this.confirmedSchedule(tx, tenantId, next) : null;
      const scheduledTerm: CommerceScheduledTermView | null = scheduled ? { status: "confirmed", plan: scheduled.plan,
        invoiceId: scheduled.invoiceId, startAt: scheduled.startAt.toISOString(), endAt: scheduled.endAt.toISOString(),
        cancelAtPeriodEnd: scheduled.cancelAtPeriodEnd } : next && plan ? { status: "unavailable" } : null;
      const expired = !!current?.endAt && current.endAt <= at;
      const status: CommerceTenantView["status"] = !current ? "unconfigured" : !current.commercePlanVersionId ? "legacy"
        : !plan || !current.startAt || !current.endAt ? "unavailable" : expired ? current.cancelAtPeriodEnd ? "cancelled" : "expired"
        : current.startAt > at ? "pending" : current.source === "PILOT" ? "trial" : "active";
      return { tenantId, revision: current?.revision ?? 0, status, plan, startAt: current?.startAt?.toISOString() ?? null,
        endAt: current?.endAt?.toISOString() ?? null, cancelAtPeriodEnd: current?.cancelAtPeriodEnd ?? false,
        scheduledTerm, occupancy: await this.seats.observe(tx, tenantId, at), usage: plan ? await this.usage.read(tx, tenantId, at) : [],
        allowedActions: ["read_original", "manage_billing", ...(["active", "trial"].includes(status) ? ["add_occupancy" as const] : [])] as CommerceTenantView["allowedActions"] };
    });
    await this.access.check(scope(operator), tenantId);
    return result;
  }

  preview(tenantId: string, input: PreviewCommerceChangeRequest, operator = false) {
    return this.access.run(scope(operator, true), tenantId, tx => this.previewIn(tx, tenantId, input));
  }

  async createInvoice(tenantId: string, input: CreateCommerceInvoiceRequest, operator = false) {
    commerceOperationKey(input.operationKey);
    const fingerprint = requestFingerprint(input);
    let wrote = false;
    try {
      const id = await this.access.run(scope(operator, true), tenantId, async (tx, actor, revalidate) => {
        const existing = (await tx.$queryRaw<StoredCommerceInvoice[]>`SELECT * FROM commerce_invoices
          WHERE "tenantId" = ${tenantId} AND "operationKey" = ${input.operationKey}`)[0];
        if (existing) {
          if (existing.requestHash !== fingerprint) throw new ConflictException("同一账单操作键不能对应另一份请求");
          return existing.id;
        }
        const at = new Date(input.expectedPreview.quotedAt), now = new Date();
        if (!Number.isFinite(at.getTime()) || at > now || new Date(input.expectedPreview.expiresAt) <= now)
          throw new ConflictException("套餐预览已失效，请重新预览后明确确认");
        const quote = await this.previewIn(tx, tenantId, input, at);
        if (quote.digest !== input.expectedPreview.digest || requestFingerprint(quote) !== requestFingerprint(input.expectedPreview))
          throw new ConflictException("原订阅、目录或影响已变化，请重新预览");
        const pending = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM commerce_invoices
          WHERE "tenantId" = ${tenantId} AND "state" IN ('open', 'paid', 'paid_pending_review') ORDER BY "createdAt" LIMIT 1`;
        if (pending.length) throw new ConflictException("已有未完成账单，请先核对或作废原账单");
        await revalidate();
        const id = randomUUID(); wrote = true;
        await tx.$executeRaw`INSERT INTO commerce_invoices ("id", "tenantId", "operationKey", "requestHash", "planVersionId", "quote",
          "amountMinor", "currency", "state", "createdBy", "createdAt") VALUES (${id}, ${tenantId}, ${input.operationKey}, ${fingerprint},
          ${quote.targetPlanVersionId}, CAST(${JSON.stringify(quote)} AS JSONB), ${BigInt(quote.price.amountMinor)}, ${quote.price.currency}, 'open', ${actor.id}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
        if (quote.price.amountMinor === "0") {
          const plan = quote.targetPlanVersionId ? await readCommercePlan(tx, quote.targetPlanVersionId) : null;
          const eventId = await this.subscriptions.applyCommerceInTransaction(tx, tenantId, { quote, plan, originalId: id, operator: actor.id });
          await tx.$executeRaw`UPDATE commerce_invoices SET "state" = 'applied', "appliedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), "subscriptionEventId" = ${eventId} WHERE "id" = ${id}`;
          await this.events?.append(tx, tenantId, "commerce.subscription.changed", eventId);
        }
        await tx.operationLog.create({ data: { tenantId, userId: actor.id, action: "commerce.invoice.created", detail: { invoiceId: id, quoteDigest: quote.digest } } });
        await this.events?.append(tx, tenantId, "commerce.invoice.created", id);
        return id;
      });
      return await this.invoice(tenantId, id, operator);
    } catch (error) {
      if (wrote && !(error instanceof ConflictException || error instanceof BadRequestException)) throw commerceUnknown();
      throw error;
    }
  }

  async invoice(tenantId: string, id: string, operator = false): Promise<CommerceInvoiceView> {
    const result = await this.access.run(scope(operator), tenantId, async tx => {
      const row = await this.lockedInvoice(tx, tenantId, id), quote = invoiceQuote(row);
      const payments = await tx.$queryRaw<StoredCommercePayment[]>`SELECT * FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "invoiceId" = ${id} ORDER BY "createdAt", "id"`;
      const refunds = await tx.$queryRaw<Array<{ amount: bigint | null }>>`SELECT CAST(SUM(r."amountMinor") AS BIGINT) AS amount FROM commerce_refunds r
        INNER JOIN commerce_payments p ON p."tenantId" = r."tenantId" AND p."id" = r."paymentId"
        WHERE p."tenantId" = ${tenantId} AND p."invoiceId" = ${id} AND r."state" = 'succeeded'`;
      const refundRows = await tx.$queryRaw<Array<StoredCommerceRefund & { method: StoredCommercePayment["method"] }>>`SELECT r.*, p."method" FROM commerce_refunds r
        INNER JOIN commerce_payments p ON p."tenantId" = r."tenantId" AND p."id" = r."paymentId"
        WHERE p."tenantId" = ${tenantId} AND p."invoiceId" = ${id} ORDER BY r."createdAt", r."id"`;
      if (!["open", "paid", "paid_pending_review", "applied", "void", "refunded"].includes(row.state)) throw new ServiceUnavailableException("原账单状态无法核对");
      return { id: row.id, tenantId, status: row.state as CommerceInvoiceView["status"], quote,
        plan: row.planVersionId ? await readCommercePlan(tx, row.planVersionId) : null,
        createdAt: row.createdAt.toISOString(), paidAt: row.paidAt?.toISOString() ?? null, appliedAt: row.appliedAt?.toISOString() ?? null,
        appliedPeriod: await this.appliedPeriod(tx, row),
        payments: payments.map(paymentResult), refunded: { currency: "USD" as const, minorUnit: 2 as const,
          amountMinor: String(refunds[0]?.amount ?? 0) }, refunds: refundRows.map(row => refundResult(row, row.method)),
        resolution: row.resolution ? (() => { const r = commerceJson<NonNullable<CommerceInvoiceView["resolution"]>>(row.resolution);
          return { kind: r.kind, reason: r.reason, resolvedAt: r.resolvedAt, quote: r.quote }; })() : null,
        documentType: "commercial_statement" as const };
    });
    await this.access.check(scope(operator), tenantId);
    return result;
  }

  async original(tenantId: string, key: string, operator = false) {
    commerceOperationKey(key);
    const id = await this.access.run(scope(operator), tenantId, async tx => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM commerce_invoices WHERE "tenantId" = ${tenantId} AND "operationKey" = ${key}`;
      if (!rows[0]) throw new NotFoundException("尚未读到原账单，不证明操作未提交；保留原键核对");
      return rows[0].id;
    });
    return this.invoice(tenantId, id, operator);
  }

  list(tenantId: string, operator = false) {
    return this.access.run(scope(operator), tenantId, async tx => {
      const rows = await tx.$queryRaw<StoredCommerceInvoice[]>`SELECT * FROM commerce_invoices WHERE "tenantId" = ${tenantId} ORDER BY "createdAt" DESC, "id" DESC LIMIT 100`;
      return rows.map(row => ({ id: row.id, status: row.state, quote: invoiceQuote(row), createdAt: row.createdAt.toISOString(), paidAt: row.paidAt?.toISOString() ?? null }));
    });
  }

  async void(tenantId: string, id: string, reason: string, operator = false) {
    if (!reason.trim() || reason.length > 512) throw new BadRequestException("作废须提供明确原因");
    await this.access.run(scope(operator, true), tenantId, async (tx, actor, revalidate) => {
      const invoice = await this.lockedInvoice(tx, tenantId, id);
      if (invoice.state === "void") return;
      if (invoice.state !== "open") throw new ConflictException("已付款或已生效账单不能作废，请使用原退款或套餐调整");
      const payments = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "invoiceId" = ${id} AND "state" <> 'failed' LIMIT 1`;
      if (payments.length) throw new ConflictException("原付款尚未明确失败，不能作废并另建付款");
      await revalidate();
      await tx.$executeRaw`UPDATE commerce_invoices SET "state" = 'void' WHERE "id" = ${id} AND "state" = 'open'`;
      await tx.operationLog.create({ data: { tenantId, userId: actor.id, action: "commerce.invoice.void", detail: { invoiceId: id, reason } } });
    });
    return this.invoice(tenantId, id, operator);
  }

  /** 原付款成功后进入同一Tenant/账单锁；异步结果已发生，依据变化时保留到账事实待人工处理。 */
  async applyPaidInTransaction(tx: CommerceTransaction, row: StoredCommerceInvoice, operator: string, currentAuthority = true) {
    if (row.appliedAt || row.state === "applied") return;
    const now = new Date(), quote = invoiceQuote(row), state = await this.subscriptions.readCommerceStateInTransaction(tx, row.tenantId, now);
    const plan = row.planVersionId ? await readCommercePlan(tx, row.planVersionId) : null;
    const tenant = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS "status" FROM "Tenant" WHERE "id" = ${row.tenantId}`;
    const matching = currentAuthority && tenant.length === 1 && tenant[0].status.toLowerCase() === "active"
      && !state.next && (state.current?.revision ?? 0) === quote.expectedRevision
      && (state.current?.commercePlanVersionId ?? null) === quote.sourcePlanVersionId && !!plan && !plan.retiredAt
      && new Date(quote.expiresAt) > now && new Date(quote.periodEnd) > now
      && this.scheduledPaymentStillTimely(quote, now);
    if (!matching) {
      await tx.$executeRaw`UPDATE commerce_invoices SET "state" = 'paid_pending_review', "paidAt" = COALESCE("paidAt", (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')) WHERE "id" = ${row.id}`;
      return;
    }
    const event = await this.subscriptions.applyCommerceInTransaction(tx, row.tenantId, { quote, plan, originalId: row.id, operator });
    await tx.$executeRaw`UPDATE commerce_invoices SET "state" = 'applied', "paidAt" = COALESCE("paidAt", (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')), "appliedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), "subscriptionEventId" = ${event} WHERE "id" = ${row.id}`;
    await this.events?.append(tx, row.tenantId, "commerce.subscription.changed", event);
  }

  private scheduledPaymentStillTimely(quote: CommerceChangePreview, now: Date) {
    return quote.startsOnConfirmation === true || (quote.kind !== "renew" && quote.kind !== "downgrade")
      || quote.periodStart === quote.quotedAt || new Date(quote.periodStart) > now;
  }

  /** 已到账但原依据失效的款项，只经新的明确预览应用；旧报价及付款不重写、不重复入账。 */
  async resolvePaid(tenantId: string, id: string, input: ResolveCommerceInvoiceRequest) {
    commerceOperationKey(input.operationKey);
    if (!input.reason.trim() || input.reason.length > 512) throw new BadRequestException("处理待核账单须填写依据");
    const requestHash = requestFingerprint(input); let wrote = false;
    try {
      await this.access.run("operator", tenantId, async (tx, actor, revalidate) => {
        const invoice = await this.lockedInvoice(tx, tenantId, id);
        if (invoice.resolution) {
          const prior = commerceJson<{ operationKey: string; requestHash: string }>(invoice.resolution);
          if (prior.operationKey !== input.operationKey || prior.requestHash !== requestHash) throw new ConflictException("该原账单已由另一明确决定处理");
          return;
        }
        if (invoice.state !== "paid_pending_review") throw new ConflictException("只有已到账待核账单使用此入口，已生效权益须走新调整");
        const payments = await tx.$queryRaw<StoredCommercePayment[]>`SELECT * FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "invoiceId" = ${id}`;
        if (payments.some(row => !["failed", "succeeded"].includes(row.state))) throw new ConflictException("原付款仍有待核结果");
        const refunds = await tx.$queryRaw<StoredCommerceRefund[]>`SELECT r.* FROM commerce_refunds r
          INNER JOIN commerce_payments p ON p."tenantId" = r."tenantId" AND p."id" = r."paymentId" WHERE p."tenantId" = ${tenantId} AND p."invoiceId" = ${id}`;
        if (refunds.some(row => !["failed", "succeeded"].includes(row.state))) throw new ConflictException("原退款仍未结清，不能重用在途金额");
        const balance = payments.filter(row => row.state === "succeeded").reduce((n, row) => n + row.amountMinor, 0n)
          - refunds.filter(row => row.state === "succeeded").reduce((n, row) => n + row.amountMinor, 0n);
        let quote: CommerceChangePreview | null = null, event: string | null = null;
        if (input.kind === "apply") {
          if (!input.preview || balance <= 0n || String(balance) !== input.preview.price.amountMinor)
            throw new ConflictException("新预览金额必须等于原已确认净到账；差额先明确退款或独立办理，不能猜测抵扣");
          const at = new Date(input.preview.quotedAt), now = new Date();
          if (!Number.isFinite(at.getTime()) || at > now || new Date(input.preview.expiresAt) <= now) throw new ConflictException("新处理预览已失效");
          quote = await this.previewIn(tx, tenantId, { kind: input.preview.kind, expectedRevision: input.preview.expectedRevision,
            ...(input.preview.targetPlanVersionId ? { targetPlanVersionId: input.preview.targetPlanVersionId } : {}) }, at);
          if (requestFingerprint(quote) !== requestFingerprint(input.preview) || !this.scheduledPaymentStillTimely(quote, now))
            throw new ConflictException("订阅或新处理预览已变化");
          const tenant = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS "status" FROM "Tenant" WHERE "id" = ${tenantId}`;
          if (tenant[0]?.status.toLowerCase() !== "active") throw new ConflictException("冻结或停用租户只能核账，不能新开权益");
        } else if (input.kind !== "close_refunded" || balance !== 0n || input.preview) throw new ConflictException("关闭待核账单须已全额原路或人工核实退款，不修改任何原权益");
        await revalidate(); wrote = true;
        if (quote) event = await this.subscriptions.applyCommerceInTransaction(tx, tenantId, { quote,
          plan: quote.targetPlanVersionId ? await readCommercePlan(tx, quote.targetPlanVersionId) : null, originalId: id, operator: actor.id });
        const resolution = { operationKey: input.operationKey, requestHash, kind: input.kind, reason: input.reason,
          resolvedAt: new Date().toISOString(), quote };
        await tx.$executeRaw`UPDATE commerce_invoices SET "state" = ${quote ? "applied" : "refunded"}, "resolution" = CAST(${JSON.stringify(resolution)} AS JSONB),
          "appliedAt" = ${quote ? new Date() : null}, "subscriptionEventId" = ${event} WHERE "id" = ${id} AND "tenantId" = ${tenantId}`;
        await tx.operationLog.create({ data: { tenantId, userId: actor.id, action: "commerce.invoice.resolved",
          detail: { invoiceId: id, kind: input.kind, reason: input.reason, quoteDigest: quote?.digest ?? null } } });
        if (event) await this.events?.append(tx, tenantId, "commerce.subscription.changed", event);
      });
      return await this.invoice(tenantId, id, true);
    } catch (error) { if (wrote && !(error instanceof BadRequestException || error instanceof ConflictException)) throw commerceUnknown(); throw error; }
  }

  async confirmManual(tenantId: string, invoiceId: string, input: ConfirmCommerceManualPaymentRequest) {
    commerceOperationKey(input.operationKey); commerceMoney(input.amount);
    if (!input.reason.trim() || input.reason.length > 512 || !/^[A-Za-z0-9._:/-]{8,191}$/u.test(input.externalReference))
      throw new BadRequestException("人工核款须提供唯一外部凭据编号和明确依据");
    const fingerprint = requestFingerprint({ invoiceId, ...input }); let wrote = false;
    try {
      await this.access.run("operator", tenantId, async (tx, actor, revalidate) => {
        const row = await this.lockedInvoice(tx, tenantId, invoiceId);
        const prior = (await tx.$queryRaw<StoredCommercePayment[]>`SELECT * FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "operationKey" = ${input.operationKey}`)[0];
        if (prior) {
          if (prior.requestHash !== fingerprint || prior.method !== "manual") throw new ConflictException("人工付款原操作键内容不一致");
          return;
        }
        if (row.state !== "open" || String(row.amountMinor) !== input.amount.amountMinor || row.currency !== input.amount.currency)
          throw new ConflictException("原账单状态、币种或精确金额不匹配");
        const attempts = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "invoiceId" = ${invoiceId} AND "state" <> 'failed' LIMIT 1`;
        if (attempts.length) throw new ConflictException("账单已有未决或成功付款，请先核对原结果，不能重复人工入账");
        await revalidate(); wrote = true;
        const id = randomUUID();
        await tx.$executeRaw`INSERT INTO commerce_payments ("id", "tenantId", "invoiceId", "operationKey", "requestHash", "method",
          "externalReference", "amountMinor", "currency", "state", "reason", "createdBy", "createdAt", "confirmedAt")
          VALUES (${id}, ${tenantId}, ${invoiceId}, ${input.operationKey}, ${fingerprint}, 'manual', ${input.externalReference},
          ${row.amountMinor}, ${row.currency}, 'succeeded', ${input.reason}, ${actor.id}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
        await this.applyPaidInTransaction(tx, row, actor.id);
        await tx.operationLog.create({ data: { tenantId, userId: actor.id, action: "commerce.payment.manual_confirmed",
          detail: { invoiceId, paymentId: id, amountMinor: String(row.amountMinor), currency: row.currency, reason: input.reason } } });
        await this.events?.append(tx, tenantId, "commerce.payment.confirmed", id);
      });
      return await this.invoice(tenantId, invoiceId, true);
    } catch (error) {
      if (wrote && !(error instanceof ConflictException || error instanceof BadRequestException)) throw commerceUnknown();
      throw error;
    }
  }
}

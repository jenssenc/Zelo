/** SaaS付款/退款原操作账。外部调用在Native之外；派发标记先提交，unknown只查询原对象。
 * 回调仅作验签后的查询触发，不采用通知顺序或浏览器返回值直接修改权益。 */
import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CommerceMoney, RequestCommerceRefund } from "@rental-os/platform-contracts/commerce";
import { PaymentProviderDefinitiveError } from "../integrations/payment-provider-transport";
import { CommerceBillingService, paymentResult, refundResult, type StoredCommercePayment, type StoredCommerceRefund } from "./commerce-billing.service";
import { CommerceConfigService } from "./commerce-config.service";
import { commerceUnknown } from "./commerce-access";
import { commerceMoney, commerceOperationKey } from "./commerce-policy";
import { CommerceStripeTestTransport, verifyCommerceStripeWebhook, type CommerceStripePaymentObservation,
  type CommerceStripeTransport, type CommerceStripeRefundObservation } from "./commerce-stripe";
import type { CommerceTransaction } from "./commerce-store";

function money(row: { amountMinor: bigint; currency: string }): CommerceMoney {
  if (row.currency !== "USD") throw new ServiceUnavailableException("原渠道操作币种不受支持");
  return commerceMoney({ currency: "USD", minorUnit: 2, amountMinor: String(row.amountMinor) });
}
const definitive = (error: unknown) => error instanceof PaymentProviderDefinitiveError;

export class CommercePaymentsService {
  constructor(private readonly billing: CommerceBillingService, private readonly configs: CommerceConfigService,
    private readonly transport: CommerceStripeTransport = new CommerceStripeTestTransport()) {}

  private async payment(tx: CommerceTransaction, tenantId: string, id: string) {
    const row = (await tx.$queryRaw<StoredCommercePayment[]>`SELECT * FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`)[0];
    if (!row) throw new NotFoundException("原付款不存在或不属于当前租户");
    return row;
  }
  private async originalRefund(tx: CommerceTransaction, tenantId: string, id: string) {
    const row = (await tx.$queryRaw<StoredCommerceRefund[]>`SELECT * FROM commerce_refunds WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`)[0];
    if (!row) throw new NotFoundException("原退款不存在");
    return row;
  }
  private input(row: StoredCommercePayment) { return { id: row.id, invoiceId: row.invoiceId, tenantId: row.tenantId, amount: money(row), createdAt: row.createdAt }; }

  async createStripe(tenantId: string, invoiceId: string, operationKey: string) {
    commerceOperationKey(operationKey);
    const fingerprint = requestFingerprint({ invoiceId, method: "stripe_test" }), id = randomUUID(); let wrote = false;
    try {
      const original = await this.billing.access.run("tenant_manage", tenantId, async (tx, actor, revalidate) => {
        const invoice = await this.billing.lockedInvoice(tx, tenantId, invoiceId);
        const prior = (await tx.$queryRaw<StoredCommercePayment[]>`SELECT * FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "operationKey" = ${operationKey}`)[0];
        if (prior) {
          if (prior.requestHash !== fingerprint) throw new ConflictException("原付款操作键不能用于另一账单");
          return { row: prior, created: false };
        }
        if (invoice.state !== "open") throw new ConflictException("原账单当前不可发起付款");
        const pending = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "invoiceId" = ${invoiceId} AND "state" <> 'failed' LIMIT 1`;
        if (pending.length) throw new ConflictException("已有未决或成功原付款，请查询原结果");
        const config = await this.configs.active(tx);
        if (!config || !this.configs.runtime(config).stripeTest) throw new ServiceUnavailableException("经营者尚未配置Stripe官方测试账户");
        if (invoice.amountMinor < 50n) throw new BadRequestException("Stripe美元测试付款最低50美分，不能拆分或改写原金额");
        await revalidate(); wrote = true;
        await tx.$executeRaw`INSERT INTO commerce_payments ("id", "tenantId", "invoiceId", "operationKey", "requestHash", "method", "configId",
          "amountMinor", "currency", "state", "createdBy", "createdAt") VALUES (${id}, ${tenantId}, ${invoiceId}, ${operationKey}, ${fingerprint},
          'stripe_test', ${config.id}, ${invoice.amountMinor}, ${invoice.currency}, 'prepared', ${actor.id}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
        return { row: await this.payment(tx, tenantId, id), created: true };
      });
      if (!original.created) return this.readPayment(tenantId, original.row.id);
      return await this.dispatchPayment(tenantId, id);
    } catch (error) {
      if (wrote && !(error instanceof ConflictException || error instanceof BadRequestException)) throw commerceUnknown();
      throw error;
    }
  }

  /** prepared才允许明确继续同一操作。派发标记提交失应答也不调用渠道，后续只读原结果。 */
  async dispatchPayment(tenantId: string, id: string) {
    let claimed = false;
    try {
      const prepared = await this.billing.access.run("tenant_manage", tenantId, async (tx, actor, revalidate) => {
        const row = await this.payment(tx, tenantId, id);
        if (row.method !== "stripe_test" || row.state !== "prepared" || row.dispatchedAt || row.createdBy !== actor.id)
          throw new ConflictException("只有原发起人可以继续尚未派发的付款；已派发操作只查询原结果");
        const invoice = await this.billing.lockedInvoice(tx, tenantId, row.invoiceId), config = await this.configs.active(tx);
        if (invoice.state !== "open" || !config || config.id !== row.configId || !this.configs.runtime(config).stripeTest)
          throw new ConflictException("账单或原配置已变化，未派发；可明确取消此未派发操作后重新办理");
        await revalidate(); claimed = true;
        await tx.$executeRaw`UPDATE commerce_payments SET "state" = 'dispatching', "dispatchedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "id" = ${id} AND "state" = 'prepared'`;
        return { row, config };
      });
      let observed: CommerceStripePaymentObservation;
      try { observed = await this.transport.create(this.configs.runtime(prepared.config), this.input(prepared.row)); }
      catch (error) { await this.recordFailure(tenantId, id, definitive(error)); return await this.readPayment(tenantId, id); }
      await this.recordPayment(tenantId, id, observed);
      return await this.readPayment(tenantId, id);
    } catch (error) { if (claimed) throw commerceUnknown(); throw error; }
  }

  async cancelPreparedPayment(tenantId: string, id: string) {
    await this.billing.access.run("tenant_manage", tenantId, async (tx, _actor, revalidate) => {
      const row = await this.payment(tx, tenantId, id);
      if (row.state === "failed" && !row.dispatchedAt) return;
      if (row.state !== "prepared" || row.dispatchedAt) throw new ConflictException("已派发或结果未明的付款不能取消占用，须查询原结果");
      await revalidate();
      await tx.$executeRaw`UPDATE commerce_payments SET "state" = 'failed', "reason" = 'explicit_cancel_before_dispatch' WHERE "id" = ${id}`;
    });
    return this.readPayment(tenantId, id);
  }

  async originalPayment(tenantId: string, operationKey: string, operator = false) {
    commerceOperationKey(operationKey);
    const id = await this.billing.access.run(operator ? "operator" : "tenant_read", tenantId, async tx => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "operationKey" = ${operationKey}`;
      if (!rows[0]) throw new NotFoundException("尚未读到原付款，不证明未提交；保留原键核对");
      return rows[0].id;
    });
    return this.readPayment(tenantId, id, operator);
  }

  private async recordFailure(tenantId: string, id: string, failed: boolean) {
    await this.billing.access.database.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      await tx.$executeRaw`UPDATE commerce_payments SET "state" = ${failed ? "failed" : "unknown"} WHERE "id" = ${id} AND "tenantId" = ${tenantId} AND "state" = 'dispatching'`;
    });
  }

  /** 固定官方运输已核对象，此事务只写同一原操作；不需要伪造用户会话处理外部已发生结果。 */
  private async recordPayment(tenantId: string, id: string, observation: CommerceStripePaymentObservation) {
    await this.billing.access.database.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      // 原回调不借用人工会话。当前租户/原付款发起人失权时，只保存渠道事实待经营者明确处理。
      const initial = (await tx.$queryRaw<StoredCommercePayment[]>`SELECT * FROM commerce_payments WHERE "tenantId" = ${tenantId} AND "id" = ${id}`)[0];
      if (!initial) throw new NotFoundException("原付款不存在");
      const authorized = await this.billing.access.originalInitiator(tx, tenantId, initial.createdBy);
      const row = await this.payment(tx, tenantId, id);
      if (row.method !== "stripe_test" || !row.dispatchedAt || row.providerObjectId && row.providerObjectId !== observation.sessionId)
        throw new ConflictException("原渠道对象或派发绑定不一致");
      // An earlier query may finish after a later one has committed. A pending
      // Checkout for the same session carries no PaymentIntent confirmation.
      const terminal = row.state === "succeeded" || row.state === "failed";
      if (terminal && observation.state === "pending" && row.providerObjectId === observation.sessionId
        && observation.paymentIntentId === null) return;
      if (row.providerChargeId && row.providerChargeId !== observation.paymentIntentId)
        throw new ConflictException("原渠道付款对象绑定不一致");
      if (terminal) {
        if (observation.state !== row.state) throw new ConflictException("渠道原终态发生冲突，请经营者核对");
        return;
      }
      const invoice = await this.billing.lockedInvoice(tx, tenantId, row.invoiceId);
      await tx.$executeRaw`UPDATE commerce_payments SET "state" = ${observation.state}, "providerObjectId" = ${observation.sessionId},
        "providerChargeId" = ${observation.paymentIntentId}, "checkoutUrl" = ${observation.checkoutUrl},
        "confirmedAt" = CASE WHEN ${observation.state === "succeeded"} THEN COALESCE("confirmedAt", (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')) ELSE "confirmedAt" END WHERE "id" = ${row.id}`;
      if (observation.state === "succeeded") await this.billing.applyPaidInTransaction(tx, invoice, row.createdBy,
        authorized && await this.billing.access.originalInitiator(tx, tenantId, row.createdBy));
      if (observation.state === "succeeded") await this.billing.events?.append(tx, tenantId, "commerce.payment.confirmed", id);
    }, { isolationLevel: "Serializable" });
  }

  async readPayment(tenantId: string, id: string, operator = false) {
    const result = await this.billing.access.run(operator ? "operator" : "tenant_read", tenantId, async tx => paymentResult(await this.payment(tx, tenantId, id)));
    await this.billing.access.check(operator ? "operator" : "tenant_read", tenantId);
    return result;
  }

  private async queryPaymentOriginal(tenantId: string, id: string, eventObjectId?: string) {
    const stored = await this.billing.access.database.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const row = await this.payment(tx, tenantId, id);
      if (row.method !== "stripe_test" || !row.configId || !row.dispatchedAt) throw new ConflictException("人工核款没有Stripe原对象");
      return { row, config: await this.configs.byId(tx, row.configId) };
    });
    const observation = await this.transport.payment(this.configs.runtime(stored.config), this.input(stored.row), stored.row.providerObjectId);
    if (observation && eventObjectId !== undefined && observation.sessionId !== eventObjectId)
      throw new ConflictException("回调对象与正式渠道查询的原付款不一致");
    if (observation) await this.recordPayment(tenantId, id, observation);
    return !!observation;
  }

  async query(tenantId: string, id: string, operator = false) {
    await this.billing.access.check(operator ? "operator" : "tenant_manage", tenantId);
    try { await this.queryPaymentOriginal(tenantId, id); } catch { throw commerceUnknown(); }
    await this.billing.access.check(operator ? "operator" : "tenant_manage", tenantId);
    return this.readPayment(tenantId, id, operator);
  }

  async refund(tenantId: string, input: RequestCommerceRefund) {
    commerceOperationKey(input.operationKey); commerceMoney(input.amount);
    if (!input.reason.trim() || input.reason.length > 512) throw new BadRequestException("退款须填写原因");
    const fingerprint = requestFingerprint(input), id = randomUUID(); let wrote = false;
    try {
    const preparation = await this.billing.access.run("operator", tenantId, async (tx, actor, revalidate) => {
      const payment = await this.payment(tx, tenantId, input.paymentId);
      const prior = (await tx.$queryRaw<StoredCommerceRefund[]>`SELECT * FROM commerce_refunds WHERE "tenantId" = ${tenantId} AND "operationKey" = ${input.operationKey}`)[0];
      if (prior) {
        if (prior.requestHash !== fingerprint) throw new ConflictException("退款原操作键内容不一致");
        return { row: prior, payment, config: null };
      }
      if (payment.state !== "succeeded" || payment.currency !== input.amount.currency) throw new ConflictException("原付款尚未确认成功或币种不一致");
      const sums = await tx.$queryRaw<Array<{ amount: bigint | null }>>`SELECT CAST(SUM("amountMinor") AS BIGINT) AS amount FROM commerce_refunds
        WHERE "tenantId" = ${tenantId} AND "paymentId" = ${payment.id} AND "state" <> 'failed'`;
      if (BigInt(String(sums[0]?.amount ?? 0)) + BigInt(input.amount.amountMinor) > payment.amountMinor)
        throw new ConflictException("退款超过原付款剩余可退金额；unknown仍占用原退款额度");
      const config = payment.configId ? await this.configs.byId(tx, payment.configId) : null;
      if (payment.method === "stripe_test" && (!config || !payment.providerChargeId)) throw new ConflictException("原Stripe付款缺少可核对渠道关联");
      await revalidate(); wrote = true;
      await tx.$executeRaw`INSERT INTO commerce_refunds ("id", "tenantId", "paymentId", "operationKey", "requestHash", "amountMinor", "currency",
        "state", "reason", "policyVersion", "createdBy", "createdAt") VALUES (${id}, ${tenantId}, ${payment.id}, ${input.operationKey},
        ${fingerprint}, ${BigInt(input.amount.amountMinor)}, ${input.amount.currency}, 'prepared', ${input.reason}, 'saas-monthly-v1', ${actor.id}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
      return { row: await this.originalRefund(tx, tenantId, id), payment, config };
    });
    if (preparation.row.id !== id || preparation.payment.method === "manual") return await this.readRefund(tenantId, preparation.row.id);
    return await this.dispatchRefund(tenantId, id);
    } catch (error) {
      if (wrote && !(error instanceof ConflictException || error instanceof BadRequestException)) throw commerceUnknown();
      throw error;
    }
  }

  async dispatchRefund(tenantId: string, id: string) {
    let claimed = false;
    try {
      const prepared = await this.billing.access.run("operator", tenantId, async (tx, _actor, revalidate) => {
        const row = await this.originalRefund(tx, tenantId, id), payment = await this.payment(tx, tenantId, row.paymentId);
        if (row.state !== "prepared" || row.dispatchedAt || payment.method !== "stripe_test" || payment.state !== "succeeded"
          || !payment.configId || !payment.providerChargeId) throw new ConflictException("只有尚未派发且原付款已确认的Stripe退款可继续");
        const config = await this.configs.byId(tx, payment.configId);
        await revalidate(); claimed = true;
        await tx.$executeRaw`UPDATE commerce_refunds SET "state" = 'dispatching', "dispatchedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "id" = ${id} AND "state" = 'prepared'`;
        return { row, payment, config };
      });
      let observation: CommerceStripeRefundObservation;
      try { observation = await this.transport.refund(this.configs.runtime(prepared.config), {
        id, paymentId: prepared.payment.id, paymentIntentId: prepared.payment.providerChargeId!, amount: money(prepared.row) }); }
      catch (error) {
        await this.billing.access.database.$transaction(async tx => {
          await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
          await tx.$executeRaw`UPDATE commerce_refunds SET "state" = ${definitive(error) ? "failed" : "unknown"}
            WHERE "id" = ${id} AND "tenantId" = ${tenantId} AND "state" = 'dispatching'`;
        });
        return await this.readRefund(tenantId, id);
      }
      await this.recordRefund(tenantId, id, observation);
      return await this.readRefund(tenantId, id);
    } catch (error) { if (claimed) throw commerceUnknown(); throw error; }
  }

  async confirmManualRefund(tenantId: string, id: string, externalReference: string) {
    if (!/^[A-Za-z0-9._:/-]{8,191}$/u.test(externalReference)) throw new BadRequestException("人工退款须提供受核对的外部凭据编号");
    let wrote = false;
    try {
    await this.billing.access.run("operator", tenantId, async (tx, actor, revalidate) => {
      const row = await this.originalRefund(tx, tenantId, id), payment = await this.payment(tx, tenantId, row.paymentId);
      if (payment.method !== "manual") throw new ConflictException("Stripe退款只能按渠道原结果确认");
      if (row.state === "succeeded") {
        if (row.manualReference !== externalReference) throw new ConflictException("原退款凭据不能替换");
        return;
      }
      if (row.state !== "prepared") throw new ConflictException("原人工退款不是待确认状态");
      // 外部凭据记录在同一原退款，不以页面成功替代经营者显式核款。
      await revalidate(); wrote = true;
      await tx.$executeRaw`UPDATE commerce_refunds SET "state" = 'succeeded', "manualReference" = ${externalReference}, "confirmedAt" = (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') WHERE "id" = ${id}`;
      await tx.operationLog.create({ data: { tenantId, userId: actor.id, action: "commerce.refund.manual_confirmed", detail: { refundId: id, paymentId: payment.id, entitlementEffect: "unchanged" } } });
      await this.billing.events?.append(tx, tenantId, "commerce.refund.confirmed", id);
    });
    return await this.readRefund(tenantId, id);
    } catch (error) {
      if (wrote && !(error instanceof ConflictException || error instanceof BadRequestException)) throw commerceUnknown();
      throw error;
    }
  }
  private recordRefund(tenantId: string, id: string, observation: CommerceStripeRefundObservation) {
    return this.billing.access.database.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const row = await this.originalRefund(tx, tenantId, id);
      if (!row.dispatchedAt || row.providerObjectId && row.providerObjectId !== observation.id) throw new ConflictException("原退款对象发生变化");
      if (["failed", "succeeded"].includes(row.state)) {
        if (observation.state === "pending" && row.providerObjectId === observation.id) return;
        if (row.state !== observation.state) throw new ConflictException("原退款终态冲突，须经营者按原账核对");
        return;
      }
      await tx.$executeRaw`UPDATE commerce_refunds SET "state" = ${observation.state}, "providerObjectId" = ${observation.id},
        "confirmedAt" = CASE WHEN ${observation.state === "succeeded"} THEN COALESCE("confirmedAt", (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')) ELSE "confirmedAt" END WHERE "id" = ${id}`;
      if (observation.state === "succeeded") await this.billing.events?.append(tx, tenantId, "commerce.refund.confirmed", id);
    });
  }
  async readRefund(tenantId: string, id: string) {
    const result = await this.billing.access.run("operator", tenantId, async tx => {
      const row = await this.originalRefund(tx, tenantId, id), payment = await this.payment(tx, tenantId, row.paymentId);
      return refundResult(row, payment.method);
    });
    await this.billing.access.check("operator", tenantId); return result;
  }
  async originalRefundByKey(tenantId: string, operationKey: string) {
    commerceOperationKey(operationKey);
    const id = await this.billing.access.run("operator", tenantId, async tx => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM commerce_refunds WHERE "tenantId" = ${tenantId} AND "operationKey" = ${operationKey}`;
      if (!rows[0]) throw new NotFoundException("尚未读到原退款，不证明未提交；保留原键核对");
      return rows[0].id;
    });
    return this.readRefund(tenantId, id);
  }
  private async queryRefundOriginal(tenantId: string, id: string, eventObjectId?: string) {
    const prepared = await this.billing.access.database.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const row = await this.originalRefund(tx, tenantId, id), payment = await this.payment(tx, tenantId, row.paymentId);
      if (!row.dispatchedAt || payment.method !== "stripe_test" || !payment.configId || !payment.providerChargeId)
        throw new ConflictException("原退款没有已派发的Stripe查询入口");
      return { row, payment, config: await this.configs.byId(tx, payment.configId) };
    });
    const observation = await this.transport.refundResult(this.configs.runtime(prepared.config), { id,
      paymentId: prepared.payment.id, paymentIntentId: prepared.payment.providerChargeId!, amount: money(prepared.row) }, prepared.row.providerObjectId);
    if (observation && eventObjectId !== undefined && observation.id !== eventObjectId)
      throw new ConflictException("回调对象与正式渠道查询的原退款不一致");
    if (observation) await this.recordRefund(tenantId, id, observation);
    return !!observation;
  }
  async queryRefund(tenantId: string, id: string) {
    await this.billing.access.check("operator", tenantId);
    try { await this.queryRefundOriginal(tenantId, id); } catch { throw commerceUnknown(); }
    return this.readRefund(tenantId, id);
  }

  async webhook(configId: string, raw: Buffer, signature: string) {
    const config = await this.billing.access.database.$transaction(tx => this.configs.byId(tx, configId));
    const event = verifyCommerceStripeWebhook(this.configs.runtime(config), raw, signature), digest = createHash("sha256").update(raw).digest("hex");
    const objectId = typeof event.object.id === "string" ? event.object.id : "";
    if (!/^[A-Za-z0-9_]{1,191}$/u.test(objectId)) throw new BadRequestException("事件原对象ID无效");
    const existing = await this.billing.access.database.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM commerce_operator_configs WHERE "id" = ${configId} FOR UPDATE`;
      const rows = await tx.$queryRaw<Array<{ bodyDigest: string; state: string }>>`SELECT "bodyDigest", "state" FROM commerce_webhook_receipts WHERE "configId" = ${configId} AND "eventId" = ${event.id}`;
      if (rows[0]) {
        if (rows[0].bodyDigest !== digest) throw new ConflictException("同一Stripe事件ID的原字节发生变化");
        return rows[0].state === "processed" || rows[0].state === "ignored";
      }
      await tx.$executeRaw`INSERT INTO commerce_webhook_receipts ("configId", "eventId", "bodyDigest", "objectId", "state", "receivedAt")
        VALUES (${configId}, ${event.id}, ${digest}, ${objectId}, 'received', (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
      return false;
    });
    if (existing) return { received: true };
    let confirmed = false, supported = false;
    const meta = event.object.metadata as Record<string, unknown> | null;
    if (event.type.startsWith("checkout.session.")) {
      supported = true;
      if (meta && typeof meta.paymentId === "string" && typeof meta.tenantId === "string") {
        const target = await this.billing.access.database.$transaction(async tx => {
          await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${String(meta.tenantId)} FOR UPDATE`;
          const row = await this.payment(tx, String(meta.tenantId), String(meta.paymentId));
          if (row.configId !== configId || row.invoiceId !== meta.invoiceId || row.providerObjectId && row.providerObjectId !== objectId)
            throw new ConflictException("回调原配置或对象绑定不一致");
          return { tenantId: row.tenantId, id: row.id };
        });
        confirmed = await this.queryPaymentOriginal(target.tenantId, target.id, objectId);
      }
    } else if (event.type.startsWith("refund.")) {
      supported = true;
      if (meta && typeof meta.refundId === "string" && typeof meta.paymentId === "string") {
        const target = await this.billing.access.database.$transaction(async tx => {
          const rows = await tx.$queryRaw<Array<{ tenantId: string; id: string; providerObjectId: string | null }>>`SELECT r."tenantId", r."id", r."providerObjectId" FROM commerce_refunds r
            INNER JOIN commerce_payments p ON p."tenantId" = r."tenantId" AND p."id" = r."paymentId"
            WHERE r."id" = ${String(meta.refundId)} AND p."id" = ${String(meta.paymentId)} AND p."configId" = ${configId}`;
          if (rows.length !== 1 || rows[0].providerObjectId && rows[0].providerObjectId !== objectId)
            throw new ConflictException("回调原退款或配置绑定不一致");
          return rows[0];
        });
        confirmed = await this.queryRefundOriginal(target.tenantId, target.id, objectId);
      }
    }
    // 未找到原对象不证明没发生；保留received供原查询，不以已接收冒充业务完成。
    if (supported && !confirmed) throw commerceUnknown();
    await this.billing.access.database.$transaction(tx => Promise.resolve(tx.$executeRaw`UPDATE commerce_webhook_receipts
      SET "state" = ${supported ? "processed" : "ignored"}, "processedAt" = COALESCE("processedAt", (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))
      WHERE "configId" = ${configId} AND "eventId" = ${event.id}`));
    return { received: true };
  }
}

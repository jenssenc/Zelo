/** 同一原租户写锁内保存总/子单及受益计划；索引只定位原对象，不维护第二资金或操作账。 */
import { join, type Sql } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import type { z } from "zod";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { AllocationReversalSchema, PaymentAllocationPlanSchema, PaymentObservationSchema, PaymentOrderSchema,
  type AllocationReversal, type PaymentAllocationPlan, type PaymentObservation, type PaymentOrder, type PaymentQuery } from "./contracts";
import type { PaymentOrderRepository } from "./ports";
import { assertPaymentTotal, paymentConfirmationFingerprint, paymentFingerprint } from "./rules";
import type { SettlementReadScope } from "../list-scope/contracts";
import { allocationListPredicate } from "./list-scope";
const tables = { order: sql`"multimodal_payment_orders"`, plan: sql`"multimodal_payment_allocation_plans"`, reversal: sql`"multimodal_payment_allocation_reversals"`, observation: sql`"multimodal_payment_observations"` };
type Kind = keyof typeof tables;
type Value = PaymentOrder | PaymentAllocationPlan | AllocationReversal | PaymentObservation;
type Row = { id: string; enterprise_id: string; revision: bigint | number; body: unknown };
export class PostgresPaymentOrderRepository implements PaymentOrderRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode<T extends Value>(schema: z.ZodType<T>, row: Row) {
    const value = schema.parse(row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterprise_id || value.revision !== Number(row.revision)) throw new Error("付款索引与原正文范围/版本不符");
    return value;
  }
  private async list<T extends Value>(kind: Kind, schema: z.ZodType<T>, filter: Sql) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT id,enterprise_id,revision,body FROM ${tables[kind]} WHERE tenant_id=${this.tenantId} AND (${filter}) ORDER BY created_at,id`);
    return rows.map(row => this.decode(schema, row));
  }
  private async page<T extends Value>(kind: Kind, schema: z.ZodType<T>, enterpriseId: string, query: PaymentQuery, filter: Sql = sql`1=1`) {
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT * FROM ${tables[kind]} payment_row
      WHERE payment_row.tenant_id=${this.tenantId} AND payment_row.enterprise_id=${enterpriseId} AND (${filter}))
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY created_at DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.created_at DESC,page.id DESC`);
    if (!rows.length) throw new Error("付款分页缺少同范围总数");
    return { rows: rows.filter(row => row.id).map(row => this.decode(schema, row)), total: Number(rows[0].total) };
  }
  private async save(kind: Kind, value: Value, expected: number, fields: [Sql, string | null][]) {
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不可写付款范围");
    if (value.revision !== expected + 1) throw new MultimodalError("revision_conflict", "付款修订不连续");
    if (!expected) await this.tx.$executeRaw(sql`INSERT INTO ${tables[kind]} (tenant_id,enterprise_id,id,revision,created_at,updated_at,body,${join(fields.map(([field]) => field))})
      VALUES (${this.tenantId},${value.enterpriseId},${value.id},${value.revision},${new Date(value.createdAt)},${new Date(value.updatedAt)},CAST(${JSON.stringify(value)} AS JSONB),${join(fields.map(([, item]) => item))})`);
    else {
      const changed = await this.tx.$executeRaw(sql`UPDATE ${tables[kind]} SET revision=${value.revision},updated_at=${new Date(value.updatedAt)},body=CAST(${JSON.stringify(value)} AS JSONB),
        ${join(fields.map(([field, item]) => sql`${field}=${item}`))} WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND id=${value.id} AND revision=${expected}`);
      if (changed !== 1) throw new MultimodalError("revision_conflict", "付款对象已变化");
    }
  }
  orders(enterpriseId: string, query: PaymentQuery) { return this.page("order", PaymentOrderSchema, enterpriseId, query); }
  async order(enterpriseId: string, id: string) { return (await this.list("order", PaymentOrderSchema, sql`enterprise_id=${enterpriseId} AND id=${id}`))[0]; }
  async itemOrder(sellerEnterpriseId: string, itemId: string) {
    return (await this.list("order", PaymentOrderSchema, sql`EXISTS (SELECT 1 FROM "multimodal_payment_items" i WHERE i.tenant_id=${this.tenantId}
      AND i.owner_enterprise_id="multimodal_payment_orders".enterprise_id AND i.order_id="multimodal_payment_orders".id AND i.seller_enterprise_id=${sellerEnterpriseId} AND i.id=${itemId})`))[0];
  }
  async sellerOrders(sellerEnterpriseId: string, query: PaymentQuery) {
    const rows = await this.tx.$queryRaw<Array<Row & { item_id: string; total: number | bigint }>>(sql`WITH visible AS (
      SELECT o.id,o.enterprise_id,o.revision,o.body,o.created_at,i.id AS item_id FROM "multimodal_payment_items" i JOIN "multimodal_payment_orders" o
      ON o.tenant_id=i.tenant_id AND o.enterprise_id=i.owner_enterprise_id AND o.id=i.order_id WHERE i.tenant_id=${this.tenantId} AND i.seller_enterprise_id=${sellerEnterpriseId})
      SELECT page.*,totals.total FROM (SELECT COUNT(*)::int AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY created_at DESC,item_id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.created_at DESC,page.item_id DESC`);
    if (!rows.length) throw new Error("本方付款子单分页缺少同范围总数");
    return { rows: rows.filter(row => row.id).map(row => ({ order: this.decode(PaymentOrderSchema, row), itemId: row.item_id })), total: Number(rows[0].total) };
  }
  async customerItems(enterpriseId: string, customerId: string, business: import("./contracts").PaymentContract["business"]) {
    const rows = await this.tx.$queryRaw<Array<Row & { item_id: string }>>(sql`SELECT o.id,o.enterprise_id,o.revision,o.body,i.id AS item_id
      FROM "multimodal_payment_items" i JOIN "multimodal_payment_orders" o ON o.tenant_id=i.tenant_id AND o.enterprise_id=i.owner_enterprise_id AND o.id=i.order_id
      WHERE i.tenant_id=${this.tenantId} AND i.seller_enterprise_id=${enterpriseId} AND i.customer_id=${customerId} AND i.business_id=${business.id}
      ORDER BY o.created_at DESC,i.id DESC`);
    return rows.map(row => ({ order: this.decode(PaymentOrderSchema, row), itemId: row.item_id }))
      .filter(({ order, itemId }) => order.items.some(item => item.id === itemId && item.contract.business.kind === business.kind));
  }
  async saveOrder(value: PaymentOrder, expected: number) {
    PaymentOrderSchema.parse(value); assertPaymentTotal(value);
    const previous = expected ? await this.order(value.enterpriseId, value.id) : undefined;
    if (expected && (!previous || previous.revision !== expected)) throw new MultimodalError("revision_conflict", "原付款总单已变化");
    if (previous && paymentConfirmationFingerprint(previous) !== paymentConfirmationFingerprint(value)) throw new MultimodalError("state_conflict", "原付款金额及收款主体不可修改，须核原结果后另建");
    if (previous && (previous.dispatchOperationId !== null && previous.dispatchOperationId !== value.dispatchOperationId
      || previous.items.some(item => item.integrationBinding && paymentFingerprint(item.integrationBinding) !== paymentFingerprint(value.items.find(next => next.id === item.id)?.integrationBinding))))
      throw new MultimodalError("state_conflict", "外发后的底座支付配置、企业商户及原子交易号不可替换");
    if (previous?.items.some(item => {
      if (!item.adjustedReceipt) return false;
      const current = value.items.find(next => next.id === item.id);
      return current?.receiptMovementId !== item.receiptMovementId || paymentFingerprint(current?.adjustedReceipt ?? null) !== paymentFingerprint(item.adjustedReceipt);
    })) throw new MultimodalError("state_conflict", "已关联的原调减核销及银行收款不可覆盖");
    await this.save("order", value, expected, [[sql`state`, value.state], [sql`project_id`, value.projectId], [sql`payer_key`, value.payerKey]]);
    for (const item of value.items) {
      if (!expected) {
        await this.tx.$executeRaw(sql`INSERT INTO "multimodal_payment_items" (tenant_id,owner_enterprise_id,order_id,id,seller_enterprise_id,customer_id,business_id,receipt_movement_id)
          VALUES (${this.tenantId},${value.enterpriseId},${value.id},${item.id},${item.enterpriseId},${item.customerId},${item.contract.business.id},${item.receiptMovementId})`);
        for (const line of item.debts) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_payment_debts" (tenant_id,owner_enterprise_id,order_id,item_id,seller_enterprise_id,business_id,charge_key)
          VALUES (${this.tenantId},${value.enterpriseId},${value.id},${item.id},${item.enterpriseId},${item.contract.business.id},${line.chargeId ?? "advance"})`);
      } else await this.tx.$executeRaw(sql`UPDATE "multimodal_payment_items" SET receipt_movement_id=${item.receiptMovementId}
        WHERE tenant_id=${this.tenantId} AND owner_enterprise_id=${value.enterpriseId} AND order_id=${value.id} AND id=${item.id}`);
    }
  }
  debtOrders(enterpriseId: string, businessId: string, chargeId: string | null) {
    return this.list("order", PaymentOrderSchema, sql`EXISTS (SELECT 1 FROM "multimodal_payment_debts" d WHERE d.tenant_id=${this.tenantId} AND d.owner_enterprise_id="multimodal_payment_orders".enterprise_id
      AND d.order_id="multimodal_payment_orders".id AND d.seller_enterprise_id=${enterpriseId} AND d.business_id=${businessId} AND d.charge_key=${chargeId ?? "advance"})`);
  }
  async movementOrder(enterpriseId: string, movementId: string) {
    return (await this.list("order", PaymentOrderSchema, sql`EXISTS (SELECT 1 FROM "multimodal_payment_items" i WHERE i.tenant_id=${this.tenantId} AND i.owner_enterprise_id="multimodal_payment_orders".enterprise_id
      AND i.order_id="multimodal_payment_orders".id AND i.seller_enterprise_id=${enterpriseId} AND i.receipt_movement_id=${movementId})`))[0];
  }
  observations(enterpriseId: string, orderId: string) { return this.list("observation", PaymentObservationSchema, sql`enterprise_id=${enterpriseId} AND order_id=${orderId}`); }
  async observationBySource(sourceKey: string) { return (await this.list("observation", PaymentObservationSchema, sql`source_key=${sourceKey}`))[0]; }
  appendObservation(value: PaymentObservation) { PaymentObservationSchema.parse(value); return this.save("observation", value, 0, [[sql`order_id`, value.orderId], [sql`source_key`, value.sourceKey]]); }
  plans(enterpriseId: string, query: PaymentQuery, scope?: SettlementReadScope) {
    return this.page("plan", PaymentAllocationPlanSchema, enterpriseId, query, scope ? allocationListPredicate(this.tenantId, enterpriseId, scope) : undefined);
  }
  async plan(enterpriseId: string, id: string) { return (await this.list("plan", PaymentAllocationPlanSchema, sql`enterprise_id=${enterpriseId} AND id=${id}`))[0]; }
  movementPlans(enterpriseId: string, movementId: string) { return this.list("plan", PaymentAllocationPlanSchema, sql`enterprise_id=${enterpriseId} AND source_movement_id=${movementId}`); }
  debtPlans(enterpriseId: string, chargeId: string) {
    return this.list("plan", PaymentAllocationPlanSchema, sql`enterprise_id=${enterpriseId} AND EXISTS (SELECT 1 FROM "multimodal_payment_allocation_debts" d
      WHERE d.tenant_id=${this.tenantId} AND d.enterprise_id=${enterpriseId} AND d.plan_id="multimodal_payment_allocation_plans".id AND d.charge_id=${chargeId})`);
  }
  async payoutPlan(enterpriseId: string, movementId: string) {
    return (await this.list("plan", PaymentAllocationPlanSchema, sql`enterprise_id=${enterpriseId} AND EXISTS (SELECT 1 FROM "multimodal_payment_allocation_items" i
      WHERE i.tenant_id=${this.tenantId} AND i.enterprise_id=${enterpriseId} AND i.plan_id="multimodal_payment_allocation_plans".id AND i.payment_movement_id=${movementId})`))[0];
  }
  async savePlan(value: PaymentAllocationPlan, expected: number) {
    PaymentAllocationPlanSchema.parse(value);
    const previous = expected ? await this.plan(value.enterpriseId, value.id) : undefined;
    if (expected && (!previous || previous.revision !== expected)) throw new MultimodalError("revision_conflict", "原受益计划已变化");
    const fixed = (plan: PaymentAllocationPlan) => ({ ...plan, revision: 0, updatedAt: "", updatedBy: "", items: plan.items.map(({ state: _s, paymentMovementId: _m, externalReference: _e, resultAt: _t, resultEvidence: _ev, ...item }) => item) });
    if (previous && paymentFingerprint(fixed(previous)) !== paymentFingerprint(fixed(value))) throw new MultimodalError("state_conflict", "受益人、原债务、金额及授权不能覆盖");
    await this.save("plan", value, expected, [[sql`source_movement_id`, value.sourceMovementId]]);
    for (const item of value.items) if (!expected) {
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_payment_allocation_items" (tenant_id,enterprise_id,plan_id,id,payment_movement_id)
        VALUES (${this.tenantId},${value.enterpriseId},${value.id},${item.id},${item.paymentMovementId})`);
      for (const debt of item.debts) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_payment_allocation_debts" (tenant_id,enterprise_id,plan_id,item_id,charge_id)
        VALUES (${this.tenantId},${value.enterpriseId},${value.id},${item.id},${debt.chargeId})`);
    } else await this.tx.$executeRaw(sql`UPDATE "multimodal_payment_allocation_items" SET payment_movement_id=${item.paymentMovementId}
      WHERE tenant_id=${this.tenantId} AND enterprise_id=${value.enterpriseId} AND plan_id=${value.id} AND id=${item.id}`);
  }
  async reversal(enterpriseId: string, id: string) { return (await this.list("reversal", AllocationReversalSchema, sql`enterprise_id=${enterpriseId} AND id=${id}`))[0]; }
  planReversals(enterpriseId: string, planId: string) { return this.list("reversal", AllocationReversalSchema, sql`enterprise_id=${enterpriseId} AND plan_id=${planId}`); }
  async saveReversal(value: AllocationReversal, expected: number) {
    AllocationReversalSchema.parse(value);
    if (expected) {
      const previous = await this.reversal(value.enterpriseId, value.id);
      if (!previous || previous.revision !== expected) throw new MultimodalError("revision_conflict", "原分配回退已变化");
      const fixed = (record: AllocationReversal) => [record.id, record.tenantId, record.enterpriseId, record.planId, record.allocationItemId, record.sourceMovementId, record.originalPaymentMovementId, record.amount, record.operationId, record.createdAt, record.createdBy];
      if (paymentFingerprint(fixed(previous)) !== paymentFingerprint(fixed(value))) throw new MultimodalError("state_conflict", "原分配回退金额与来源不可覆盖");
    }
    await this.save("reversal", value, expected, [[sql`plan_id`, value.planId], [sql`refund_id`, value.refundId]]);
  }
}

'use strict';
/** 只接收隔离 PG 用例的本地套接字，在临时库写入合成在途样本。恢复核对后再在副本上验证并发，
 * 备份时保持原支付待核。仅在已验证的副本上用合成回调核账，不调用外部渠道。 */
const assert = require('node:assert/strict');
const { PrismaClient } = require('../../apps/rental-api/generated/client');
const { initializeRentalCategories } = require('@rental-os/rental-core/initialize-categories');
const { RentalIdempotencyRepository, requestFingerprint, assertSameRequest } = require('@rental-os/rental-core/postgres-idempotency');
const tenantId = 'restore-tenant', workspaceId = 'restore-camera', orderId = 'restore-order';
const action = 'rental.order.create', key = 'restore-original', categoryCode = 'camera';
const scope = { tenantId, workspaceId };
const request = { quoteId: 'restore-quote', workspaceId };
const requestHash = requestFingerprint(request);
const receipts = (db, id = workspaceId) => new RentalIdempotencyRepository(db, { workspaceId: async () => id });

async function sample(tx) {
  const actor = await tx.user.findFirstOrThrow({ select: { id: true } });
  const now = new Date(), expiresAt = new Date(now.getTime() + 3600000);
  const startAt = new Date(now.getTime() + 86400000), endAt = new Date(startAt.getTime() + 86400000);
  const { categories } = await initializeRentalCategories(tx, { now, actorId: actor.id });
  const categoryVersionId = categories.find(row => row.code === categoryCode).builtinVersionId;
  await tx.tenant.create({ data: { id: tenantId, code: 'restore', name: '演练租户' } });
  await tx.businessWorkspace.create({ data: { tenantId, id: workspaceId, code: 'camera', name: '摄影',
    categoryCode, categoryVersionId, defaultMarker: 'default', isDefault: true } });
  const location = await tx.rentalFulfillmentLocation.create({ data: { ...scope, code: 'studio', name: '演练门店',
    type: 'store', capabilities: [] } });
  const item = await tx.rentalItemGroup.create({ data: { ...scope, categoryCode, code: 'stand', name: '灯架',
    inventoryMode: 'QUANTITY', attributes: {} } });
  const facts = { ...scope, categoryCode, categoryVersionId, quoteNo: 'Q-restore', pricingPlanVersion: 'fixture-v1',
    ruleVersion: 'fixture-v1', ruleSnapshot: { revision: 1 }, chargeLines: [{ amount: '12.34' }], rentalAmount: '12.34',
    discountAmount: '0', couponAmount: '0', serviceAmount: '0', depositAmount: '0', payableAmount: '12.34' };
  await tx.rentalQuote.create({ data: { ...facts, id: request.quoteId, expiresAt, request: { quantity: 1 }, appliedDiscountPlanIds: [] } });
  await tx.rentalOrder.create({ data: { ...facts, id: orderId, orderNo: 'O-restore', quoteId: request.quoteId,
    customerType: 'individual', customerName: '演练', fulfillmentMode: 'pickup', fulfillmentLocationId: location.id,
    fulfillmentLocationName: location.name, startAt, endAt, adjustmentAmount: '0', finalPayableAmount: '12.34',
    totalAmount: '12.34', createdBy: actor.id } });
  const line = await tx.rentalOrderLine.create({ data: { orderId, itemGroupId: item.id, itemGroupCode: item.code,
    itemGroupName: item.name, inventoryMode: item.inventoryMode, quantity: 1, unitPrice: '12.34', amount: '12.34' } });
  await tx.rentalReservation.create({ data: { ...scope, orderId, orderLineId: line.id, itemGroupId: item.id,
    locationId: location.id, quantity: 1, startAt, endAt, expiresAt } });
  await tx.rentalPaymentIntent.create({ data: { ...scope, orderId, instrument: 'rental', provider: 'wechat_pay',
    method: 'wechat_pay', amount: '12.34', merchantOrderNo: 'P-restore', idempotencyKey: 'restore-payment',
    idempotencyHash: requestFingerprint({ orderId }), expiresAt } });
  await receipts(tx).record({ tenantId, action, key, orderId, requestHash, response: { orderId } }, tx);
  await tx.authSession.create({ data: { id: 'restore-session', userId: actor.id,
    refreshTokenHash: requestFingerprint({ id: 'isolated-test-only' }), expiresAt } });
}

async function verify(db, isolated) {
  const found = await receipts(db).find(tenantId, action, key);
  assert.deepEqual(found, { status: 'succeeded', requestHash, orderId, response: { orderId } });
  assertSameRequest(found, requestHash);
  assert.throws(() => assertSameRequest(found, requestFingerprint({ ...request, quoteId: 'different' })), /幂等键/);
  assert.equal(await receipts(db).find('other', action, key), undefined);
  assert.equal(await receipts(db, 'other').find(tenantId, action, key), undefined);
  const where = { ...scope, orderId };
  assert.equal(await db.rentalOrder.count({ where: { ...scope, quoteId: request.quoteId } }), 1);
  assert.equal(await db.rentalReservation.count({ where: { ...where, quantity: 1, releasedQuantity: 0 } }), 1);
  const payment = await db.rentalPaymentIntent.findFirstOrThrow({ where });
  assert.equal(payment.amount.toFixed(2), '12.34');
  assert.equal(payment.status, 'pending');
  assert.equal(payment.paidAt, null);
  const session = await db.authSession.findUniqueOrThrow({ where: { id: 'restore-session' } });
  assert.equal(session.revokedAt !== null, isolated);
}

module.exports = async function inFlight(pg, database, seed = false) {
  assert.match(database, /^rcp_(?:rental|l1)(?:_restore)?$/);
  const url = new URL(pg.url(database));
  assert.equal(url.searchParams.get('host'), pg.dir);
  assert.equal(url.pathname, '/' + database);
  const db = new PrismaClient({ datasourceUrl: url.href });
  try {
    if (seed) await db.$transaction(sample, { timeout: 20000 });
    await verify(db, !seed);
    if (!seed) {
      const { inventory, refunds, callbacks } = require('../helpers/rental-pg17-contention.cjs');
      await inventory(db, { ...scope, orderId });
      await refunds(db, { ...scope, orderId });
      await callbacks(db, { ...scope, orderId });
    }
  } finally { await db.$disconnect(); }
};

// 供隔离镜像用包内的 Client 和原收据仓储复核。镜像中不运行建样、退款及回调。
module.exports.verifyRestored = db => verify(db, true);

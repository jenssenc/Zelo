'use strict';
/** 仅供独占 PG17 恢复库。用真实资金仓储、锁、扣减与幂等读取验证并发。
 * 商户配置、授权范围、回款及回调报文是合成夹具。退款运输只抛失联，回调仅在进程内验签。 */
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const { PaymentRuntimeService } = require('@rental-os/rental-core/postgres-payment-runtime');
const { RentalFundingService } = require('@rental-os/rental-core/postgres-funding');
const { createRentalBusinessTenantFence } = require('@rental-os/rental-core/postgres-business-fence');
const { requestFingerprint } = require('@rental-os/platform-contracts/request-fingerprint');

async function refunds(db, where) {
  const { tenantId, workspaceId, orderId } = where;
  // 两条 8 元实收样本，对应 12.34 元应收。任一支付单都足以单独受理 3 元，但订单最多可退 3.66 元。
  const now = new Date(), provider = 'wechat_pay', instrument = 'rental';
  const ids = ['restore-paid-a', 'restore-paid-b'];
  for (const [i, id] of ids.entries()) {
    await db.rentalPaymentIntent.create({ data: { ...where, id, provider, method: provider, instrument,
      amount: '8', merchantOrderNo: 'P-' + id, idempotencyKey: id, idempotencyHash: requestFingerprint({ id }),
      status: 'paid', paidAt: now, expiresAt: now, externalTransactionId: 'isolated-' + id } });
    await db.rentalFundingEvent.create({ data: { ...where, provider, instrument, amount: '8', balanceAfter: i ? '16' : '8',
      action: i ? 'append' : 'initiate', at: now, idempotencyKey: id, reason: '独占库回款样本' } });
  }
  const funding = new RentalFundingService(db, {});
  const balance = () => funding.listEvents(tenantId, workspaceId, orderId, undefined, { realOnly: true });
  assert.equal((await balance()).rental.balance, -3.66);
  const sent = [];
  class TransportOffline extends PaymentRuntimeService {
    async submitProviderRefund(_config, _intent, row) {
      sent.push(row.id);
      throw Error('test transport disconnected');
    }
  }
  const config = { provider, capability: 'payment', revision: 'isolated-v1' };
  const service = new TransportOffline(db, {
    runtimeConfig: async (kind, tenant, method) => kind === config.capability && tenant === tenantId && method === provider ? config : undefined,
    assertEnabledInTransaction: async (_tx, tenant, kind, method, options) => {
      assert.deepEqual([tenant, kind, method, options.configRevision], [tenantId, config.capability, provider, config.revision]);
    }
  }, funding, {});
  // 两个串行化事务都已锁同一租户并取到快照，随后同时竞争订单。禁止依赖定时休眠制造竞态。
  const both = Promise.withResolvers(), participants = new Set();
  const fence = createRentalBusinessTenantFence(async (tx, tenant) => {
    assert.equal(tenant, tenantId);
    if (participants.size === 2) return;
    const [row] = await tx.$queryRawUnsafe('SELECT pg_backend_pid() AS pid');
    participants.add(row.pid);
    if (participants.size === 2) both.resolve();
    await both.promise;
  }, undefined, async (_tx, tenant, workspace, order) => {
    assert.deepEqual([tenant, workspace, order], [tenantId, workspaceId, orderId]);
  });
  const request = (id, amount, key, tenant = tenantId, workspace = workspaceId) => fence.run(() =>
    service.createPaymentRefund(tenant, workspace, orderId, id, { amount, reason: '并发退款演练', idempotencyKey: key }));
  const results = await Promise.allSettled(ids.map(id => request(id, 3, 'refund-' + id)));
  assert.equal(participants.size, 2);
  const winner = results.findIndex(row => row.status === 'fulfilled');
  if (winner === -1) throw results[0].reason;
  const first = results[winner].value, lost = results[1 - winner];
  assert.equal(lost.status, 'rejected');
  if (lost.reason.status !== 409) throw lost.reason;
  assert.equal(first.status, 'pending');
  assert.deepEqual(sent, [first.refundId]);
  const id = ids[winner], key = 'refund-' + id;
  assert.deepEqual(await request(id, 3, key), first);
  await assert.rejects(request(id, 2, key), /幂等键/);
  await assert.rejects(request(id, 3, key, 'other'), /支付单不存在/);
  await assert.rejects(request(id, 3, key, tenantId, 'other'), /支付单不存在/);
  assert.deepEqual(sent, [first.refundId]);
  await assert.rejects(request(ids[1 - winner], 0.67, 'excess'), /可退余额/);
  const second = await request(ids[1 - winner], 0.66, 'last-portion');
  assert.equal(second.status, 'pending');
  await assert.rejects(request(id, 0.01, 'exhausted'), /可退余额/);
  assert.deepEqual(sent, [first.refundId, second.refundId]);
  const reserved = await db.rentalPaymentRefund.aggregate({ where: { ...where, status: 'pending' }, _sum: { amount: true }, _count: true });
  assert.equal(reserved._count, 2);
  assert.equal(reserved._sum.amount.toFixed(2), '3.66');
  assert.equal((await balance()).rental.refunded, 0);
  console.log(JSON.stringify({ refundConflict: 409, originalKeyReplayed: true, unknown: 2, reserved: '3.66', refunded: 0 }));
}

// 在退款竞态核完后追加独立原支付单。已关单或本地待退都不能抹掉迟到的渠道收据。
// 仅验证服务层原验签、落账与重放，未通过 HTTP 宿主或真实商户。
async function callbacks(db, where) {
  const { tenantId, workspaceId, orderId } = where;
  const provider = 'stripe', merchantOrderNo = 'P-restore-late', sessionId = 'cs_isolated';
  const webhookSecret = randomBytes(32).toString('hex');
  const { id } = await db.rentalPaymentIntent.create({ data: { ...where, provider, method: provider, instrument: 'rental',
    merchantOrderNo, amount: '1.23', currency: 'CNY', idempotencyKey: merchantOrderNo,
    idempotencyHash: requestFingerprint({ merchantOrderNo }), expiresAt: new Date(), responseJson: { sessionId } } });
  const funding = new RentalFundingService(db, {});
  const service = new PaymentRuntimeService(db, {
    async runtimeConfigsForCallback(method) {
      assert.equal(method, provider);
      return [{ provider, tenantId, credentials: { webhookSecret } }];
    }
  }, funding, {});
  const submit = (eventId, type, overrides = {}) => {
    const expired = type === 'checkout.session.expired';
    const object = { id: sessionId, client_reference_id: merchantOrderNo, livemode: true, currency: 'cny', amount_total: 123,
      status: expired ? 'expired' : 'complete', payment_status: expired ? 'unpaid' : 'paid',
      payment_intent: 'pi_isolated', ...overrides };
    const rawBody = Buffer.from(JSON.stringify({ id: eventId, type, livemode: true, data: { object } }));
    const time = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', webhookSecret).update(time + '.').update(rawBody).digest('hex');
    return service.handleStripeCallback({ rawBody, headers: { 'stripe-signature': 't=' + time + ',v1=' + signature } });
  };
  const intent = () => db.rentalPaymentIntent.findUniqueOrThrow({ where: { id } });
  const events = () => db.rentalFundingEvent.findMany({ where: { ...where, provider } });
  const expire = () => submit('evt_expired', 'checkout.session.expired');
  const paid = () => submit('evt_paid', 'checkout.session.completed');
  await expire();
  assert.equal((await intent()).status, 'closed');
  await assert.rejects(submit('evt_amount', 'checkout.session.completed', { amount_total: 124 }), /金额与支付单不一致/);
  assert.deepEqual(await events(), []);
  await Promise.all([paid(), paid()]);
  const receipt = await intent();
  assert.equal(receipt.status, 'paid');
  assert.equal(receipt.externalTransactionId, 'pi_isolated');
  assert.ok(receipt.paidAt && receipt.responseJson.stripeLiveVerified);
  await expire();
  await submit('evt_async', 'checkout.session.async_payment_succeeded');
  await assert.rejects(submit('evt_paid', 'checkout.session.completed', { payment_intent: 'pi_other' }), /回调事件已绑定/);
  assert.deepEqual((await intent()).paidAt, receipt.paidAt);
  assert.equal((await intent()).status, 'paid');
  const rows = await events();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].idempotencyKey, 'payment:' + id);
  assert.equal(rows[0].amount.toFixed(2), '1.23');
  const receipts = await db.paymentWebhookEvent.findMany({ where: { provider, tenantId, paymentIntentId: id }, orderBy: { eventId: 'asc' } });
  assert.deepEqual(receipts.map(row => [row.eventId, row.status]), [['evt_async', 'processed'], ['evt_paid', 'processed']]);
  const balance = await funding.listEvents(tenantId, workspaceId, orderId, undefined, { realOnly: true });
  assert.equal(balance.rental.balance, -4.89);
  console.log(JSON.stringify({ syntheticCallbacks: true, latePayment: '1.23', processedEvents: 2, fundingEntries: 1 }));
}

async function inventory(db, where) {
  const { tenantId, workspaceId } = where;
  const { RentalCoreFactRepository } = require('@rental-os/rental-core/postgres-core-facts');
  const { RentalCoreConfigRepository } = require('@rental-os/rental-core/postgres-core-configuration');
  const { RentalCoreService } = require('@rental-os/rental-core/postgres-core-runtime');
  const { readRentalInventoryBasis } = require('@rental-os/rental-core/quote-inventory-basis');
  const { resolveScopeWorkspaceId } = require('@rental-os/rental-core/postgres-workspace-scope');
  const identity = require('@rental-os/platform-server/request-identity');
  const contacts = { ...identity, resolveWorkspaceId: resolveScopeWorkspaceId };
  const configuration = new RentalCoreConfigRepository(db, contacts);
  const facts = new RentalCoreFactRepository(db, contacts);
  const core = new RentalCoreService(configuration, facts);
  const row = await db.rentalReservation.findFirstOrThrow({ where });
  const { itemGroupId, locationId, startAt, endAt } = row;
  const scope = { tenantId, workspaceId };
  const operator = await db.rentalFulfillmentOperator.create({ data: { ...scope, type: 'self', code: 'camera', name: '摄影演练' } });
  await db.rentalFulfillmentLocation.update({ where: { id: locationId }, data: { operatorId: operator.id, capabilities: ['pickup'] } });
  await db.rentalStockBalance.create({ data: { ...scope, itemGroupId, locationId, onHandQuantity: 1 } });
  // 原预占只覆盖上一个租期。在下一个租期，对同一个实物余额同时竞争最后一件。
  const next = new Date(endAt.getTime() + 3600000), until = new Date(next.getTime() + (endAt - startAt));
  const input = { locationId, lines: [{ itemGroupId, quantity: 1 }], startAt: next.toISOString(), endAt: until.toISOString() };
  const operation = { ...scope, userId: 'inventory-operator', isSaasAdmin: false, audience: 'operator', dataScope: 'all' };
  await identity.runWithRequestIdentity(operation, async () => {
    const inventoryBasis = await readRentalInventoryBasis(configuration, tenantId, workspaceId, input.lines);
    const ready = Promise.withResolvers(), pids = new Set();
    const compete = () => db.$transaction(async tx => {
      const [rowId] = await tx.$queryRawUnsafe('SELECT pg_backend_pid() AS pid');
      pids.add(rowId.pid);
      if (pids.size === 2) ready.resolve();
      await ready.promise;
      await core.assertAvailabilityWithLocks(tenantId, input, tx, undefined, { inventoryBasis });
      // 这里只测锁和预占读写边界，复用恢复样本的外键，不生成订单确认或新收据。
      return tx.rentalReservation.create({ data: { ...where, locationId, itemGroupId, orderLineId: row.orderLineId,
        startAt: next, endAt: until, quantity: 1, status: 'CONFIRMED' } });
    }, { isolationLevel: 'ReadCommitted', timeout: 10000 });
    const results = await Promise.allSettled([compete(), compete()]);
    assert.equal(pids.size, 2);
    const rejected = results.filter(result => result.status === 'rejected');
    for (const result of rejected) if (result.reason.status !== 409) throw result.reason;
    assert.equal(rejected.length, 1);
    assert.match(rejected[0].reason.message, /库存已被其他订单占用/);
    assert.equal(await db.rentalReservation.count({ where: { ...scope, locationId, itemGroupId, startAt: next } }), 1);
    console.log(JSON.stringify({ inventoryParticipants: pids.size, availableUnits: 1, reservations: 1, conflicts: 1 }));
  });
}
module.exports = { refunds, inventory, callbacks };

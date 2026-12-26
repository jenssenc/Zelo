'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
// 历史订单和检查展示件沿固定原件，仍在使用的提案通过现行出口加载。
const { loadFeature } = require('./fixtures/ai-native/b04-render.cjs');
const { toDisplayOrderFacts, orderFactsRows } = loadFeature('order-facts-display.ts');
const base = {
  draftVersion: 'ain-order-facts-draft-1', paymentEvidence: 'not_loaded', historicalFeeEvidence: 'not_loaded', observedAt: '2026-10-04T10:00:00Z',
  scope: { id: 'workspace-a' }, sources: [{ scope: { id: 'workspace-a' }, basis: { kind: 'current' } }],
  order: { id: 'order-a', orderNo: 'RO-1', status: 'settling', currency: 'CNY', amounts: { rental: 0, service: null, discount: 10, coupon: 0, deposit: null, preAuthorization: 500, finalPayable: 100 } },
};
test('order facts preserve authoritative zero and unloaded null without recalculation', () => {
  const facts = toDisplayOrderFacts(base);
  assert.equal(facts.amounts.rental, 0);
  assert.equal(facts.amounts.service, null);
  assert.equal(orderFactsRows(facts).find(row => row.label === '服务').value, '未加载');
  assert.equal(orderFactsRows(facts).find(row => row.label === '租金').value, '0');
});
test('order facts reject wrong version, scope mismatch and malformed source', () => {
  assert.equal(toDisplayOrderFacts({ ...base, draftVersion: 'wrong' }), null);
  assert.equal(toDisplayOrderFacts({ ...base, sources: [{ scope: { id: 'other' }, basis: { kind: 'current' } }] }).sourceScope, 'other');
  assert.equal(toDisplayOrderFacts({ ...base, sources: [] }), null);
  assert.equal(toDisplayOrderFacts({ ...base, paymentEvidence: 'loaded' }), null);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
// 历史订单和检查展示件沿固定原件，仍在使用的提案通过现行出口加载。
const { loadFeature } = require('./fixtures/ai-native/b04-render.cjs');
const scenarios = require('./fixtures/ai-native/b16-scenarios.cjs');
const facts = loadFeature('order-facts-display.ts');
const proposal = loadFeature('proposal-preview-state.ts');
const inspection = loadFeature('inspection-draft-display.ts');
test('cross-context same task id remains scoped by host projection', () => {
  assert.notEqual(scenarios.contexts[0].tenantId, scenarios.contexts[1].tenantId);
  assert.notEqual(scenarios.contexts[0].workspaceId, scenarios.contexts[1].workspaceId);
  assert.equal(facts.toDisplayOrderFacts(scenarios.orderFacts).sourceScope, 'space-a');
});
test('unknown or expired inputs remain unavailable and do not become success', () => {
  assert.equal(facts.toDisplayOrderFacts({ ...scenarios.orderFacts, paymentEvidence: 'loaded' }), null);
  assert.equal(proposal.proposalDisplayState(scenarios.proposal), 'expired');
  assert.equal(inspection.toInspectionDraftRows([{ key: 'status', label: '状态', candidate: '' }])[0].state, 'empty');
});
test('shared scenario fixture uses only synthetic identifiers and bounded fields', () => {
  assert.match(scenarios.contexts[0].tenantId, /^tenant-/);
  assert.ok(scenarios.inspection.length <= 50);
  assert.ok(scenarios.inspection.every(row => row.label.length <= 200));
});

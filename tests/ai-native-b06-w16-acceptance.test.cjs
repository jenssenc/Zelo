'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readEvidence } = require('./fixtures/ai-native/committed-evidence.cjs');

test('B06 handoff has one recorded slice note for every milestone at its original commit', () => {
  const commit = '9ef73cca8fa8ee9bcb5f33b8ac0f5fe2ef823c32';
  for (let i = 1; i <= 16; i++) {
    const name = 'B06-W' + String(i).padStart(2, '0') + '-20261003-codex.md';
    assert.ok(readEvidence({ commit, path: 'docs/开发任务/附件/AI原生系统协作切片/' + name }).length > 0, name);
  }
});

'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
// 仅核退役前的筛选与计数规则。历史 CLI 不获得启动测试进程的能力。
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const name = 'apps/api/src/modules/ai-native/evaluation/offline-threat-suite.cjs';
const source = execFileSync('git', ['show', '322c9d43cce484296da025404b11e298525029cd:' + name],
  { cwd: process.env.AI_ADMIN_HISTORY_ROOT || root, encoding: 'utf8' });
const load = () => {
  const original = { exports: {} };
  require('node:vm').runInNewContext(source, {
    module: original, __dirname: path.dirname(path.join(root, name)),
    require(id) {
      if (id === 'node:path') return path;
      if (id === 'node:fs') return { realpathSync: require('node:fs').realpathSync };
      if (id === 'node:child_process') return { spawn: () => assert.fail('Historical CLI must stay offline') };
      throw new Error('Unexpected dependency: ' + id);
    }
  });
  return original.exports;
};
test('offline runner only selects frozen real-entry suites, never arbitrary commands or paths', () => {
  const tool = load();
  assert.ok(tool.selectSuites(['knowledge-access']).every(row => row.file === 'tests/ai-native-knowledge-access.test.cjs'));
  for (const value of [['../../other'], ['https://example.invalid'], ['knowledge-access', 'knowledge-access'], 'knowledge-access', []]) assert.throws(() => tool.selectSuites(value));
});
test('missing counters, nonzero exit, timeout and skipped tests cannot become green acceptance', () => {
  const { summarizeRun } = load();
  assert.equal(summarizeRun('knowledge-access', 0, 'nothing', false).status, 'unavailable');
  assert.equal(summarizeRun('knowledge-access', 1, 'ℹ tests 1\nℹ pass 1\nℹ fail 0\nℹ skipped 0\nℹ todo 0', false).status, 'fail');
  assert.equal(summarizeRun('knowledge-access', 0, 'ℹ tests 1\nℹ pass 1\nℹ fail 0\nℹ skipped 0\nℹ todo 0', true).status, 'fail');
  assert.equal(summarizeRun('knowledge-access', 0, 'ℹ tests 1\nℹ pass 0\nℹ fail 0\nℹ skipped 1\nℹ todo 0', false).status, 'unavailable');
});
test('report projects only counts and case identity, not raw errors or model text', () => {
  const { summarizeRun } = load();
  const report = summarizeRun('knowledge-access', 0, 'synthetic-sensitive\nℹ tests 1\nℹ pass 1\nℹ fail 0\nℹ skipped 0\nℹ todo 0', false);
  assert.equal(report.status, 'pass'); assert.equal(JSON.stringify(report).includes('synthetic-sensitive'), false);
});

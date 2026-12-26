'use strict';
// 历史索引按各自的固定提交核原件。只读本地 Git 对象，缺历史就报错，不加载或执行原件。
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const texts = new Map();
function readEvidence({ commit, path: file }) {
  assert.match(commit, /^[a-f0-9]{40}$/u);
  assert.ok(!path.isAbsolute(file) && !file.split(/[\\/]/u).includes('..'));
  assert.ok(path.resolve(root, file).startsWith(root + path.sep));
  const ref = commit + ':' + file;
  if (!texts.has(ref)) {
    const source = execFileSync('git', ['cat-file', 'blob', ref], {
      cwd: root, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GIT_NO_LAZY_FETCH: '1' }
    });
    texts.set(ref, source);
  }
  return texts.get(ref);
}
module.exports = { readEvidence };

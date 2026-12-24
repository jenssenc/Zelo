'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ts = require('typescript');
const fs = require('node:fs');

const root = path.resolve(__dirname, '../../..');

function loadTsModule(filePath) {
  const cache = new Map();
  function load(absolutePath) {
    const resolved = fs.existsSync(absolutePath) ? absolutePath
      : fs.existsSync(absolutePath + '.ts') ? absolutePath + '.ts'
      : fs.existsSync(path.join(absolutePath, 'index.ts')) ? path.join(absolutePath, 'index.ts')
      : null;
    if (!resolved) throw new Error('无法解析模块：' + absolutePath);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    const source = fs.readFileSync(resolved, 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    });
    const mod = { exports: {} };
    cache.set(resolved, mod);
    const localRequire = specifier => {
      if (specifier.startsWith('.')) return load(path.resolve(path.dirname(resolved), specifier));
      return require(specifier);
    };
    const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', outputText);
    fn(localRequire, mod, mod.exports, resolved, path.dirname(resolved));
    return mod.exports;
  }
  return load(filePath);
}

test('MM21～MM25 四角色主控、六专业节点与 T01～T51 工具唯一归属和反越权治理校验', () => {
  const catalog = loadTsModule(path.join(root, 'packages/multimodal-core/ai/catalog/index.ts'));

  // 1. T01～T51 完整 51 项且编号连续、code 唯一
  assert.equal(catalog.MULTIMODAL_TOOL_OWNERSHIP.length, 51);
  const numbers = catalog.MULTIMODAL_TOOL_OWNERSHIP.map(t => t.number);
  assert.deepEqual(numbers, Array.from({ length: 51 }, (_, i) => i + 1));
  assert.equal(new Set(catalog.MULTIMODAL_TOOL_OWNERSHIP.map(t => t.code)).size, 51);

  // 2. 4 位主控 Agent + 6 位专业 Agent 完整声明
  const owners = catalog.MULTIMODAL_AGENT_DEFINITIONS.filter(d => d.kind === 'owner');
  const specialists = catalog.MULTIMODAL_AGENT_DEFINITIONS.filter(d => d.kind === 'specialist');
  assert.equal(owners.length, 4);
  assert.equal(specialists.length, 6);
  assert.deepEqual(owners.map(o => o.code).sort(), [
    'multimodal.agent.carrier',
    'multimodal.agent.operator',
    'multimodal.agent.regulator',
    'multimodal.agent.shipper'
  ]);
  assert.deepEqual(specialists.map(s => s.code).sort(), [
    'multimodal.specialist.analytics',
    'multimodal.specialist.dispatch',
    'multimodal.specialist.finance',
    'multimodal.specialist.fulfillment',
    'multimodal.specialist.governance',
    'multimodal.specialist.quotation'
  ]);

  // 3. 专业节点一律禁止 R2 执行下放，所有定义保持 R3 强制人工边界
  const toolByCode = new Map(catalog.MULTIMODAL_TOOL_OWNERSHIP.map(t => [t.code, t]));
  for (const specialist of specialists) {
    assert.equal(specialist.execution, 'analysis_or_draft_only');
    assert.equal(specialist.maxSpecialists, 0);
    assert.equal(specialist.constraints.r3, 'manual_only');
    for (const roleBinding of specialist.roles) {
      for (const toolRef of roleBinding.tools) {
        const def = toolByCode.get(toolRef.code);
        assert.ok(def, `未知工具 ${toolRef.code}`);
        assert.notEqual(def.risk, 'R2', `专业节点 ${specialist.code} 绝不允许获得 R2 工具 ${toolRef.code}`);
      }
    }
  }

  // 4. 货主仅走 client 受众，监管角色不得具备企业经营写入类工具（如报价/派单/运单/开票）
  const shipper = owners.find(o => o.code === 'multimodal.agent.shipper');
  assert.deepEqual(shipper.audiences, ['client']);
  const regulator = owners.find(o => o.code === 'multimodal.agent.regulator');
  const regulatorToolCodes = new Set(regulator.roles[0].tools.map(t => t.code));
  for (const forbidden of [
    'multimodal.quote.issue',
    'multimodal.waybill.create',
    'multimodal.waybill.assign',
    'multimodal.invoice.request.submit',
    'multimodal.refund.request.submit'
  ]) {
    assert.equal(regulatorToolCodes.has(forbidden), false, `政府监管 Agent 不能具备企业经营工具 ${forbidden}`);
  }

  // 5. 运营管理角色不具备监管说明提交工具，与监管角色严格隔离
  const operator = owners.find(o => o.code === 'multimodal.agent.operator');
  const operatorToolCodes = new Set(operator.roles[0].tools.map(t => t.code));
  assert.equal(operatorToolCodes.has('multimodal.supervision.request.submit'), false);
  assert.equal(operatorToolCodes.has('multimodal.supervision.review.submit'), false);
});

'use strict';
/** 离线渲染仅按 Rental 管理包正式出口加载。退役的演示板和展示件单独锁定原件，
 * 不允许现行组件缺失时自动回退。React 使用本树依赖，宿主 UI 和语言沿原夹具。 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');
const root = path.resolve(__dirname, '../../..');
const archive = '322c9d43cce484296da025404b11e298525029cd';
const retired = new Set(['ReadOnlyBoard.tsx', 'OrderFactsCard.tsx', 'InspectionDraftCard.tsx',
  'usage-display.ts', 'order-facts-display.ts', 'inspection-draft-display.ts', 'submission-gate.ts',
  'responsive.css', 'ResponsiveAiPanel.tsx', 'B07OfflineDemo.tsx']);
function readArchivedFeature(file) {
  if (!retired.has(file)) throw new Error('Not an archived feature: ' + file);
  return execFileSync('git', ['show', archive + ':apps/admin/src/features/ai-native/' + file],
    { cwd: process.env.AI_ADMIN_HISTORY_ROOT || root, encoding: 'utf8' });
}
function currentFeature(file) {
  if (!/^[A-Za-z0-9-]+[.]tsx?$/.test(file)) throw new Error('Invalid feature name: ' + file);
  const source = require.resolve('@rental-os/rental-legacy-ai-admin/source/ai-native/' + file.replace(/[.]tsx?$/, ''));
  if (source !== path.join(root, 'packages/rental-legacy-ai-admin/src/ai-native', file))
    throw new Error('Expected the current workspace export: ' + file);
  return source;
}
const loaded = new Map();
function loadFeature(file) {
  if (loaded.has(file)) return loaded.get(file);
  const archived = retired.has(file);
  const source = archived ? readArchivedFeature(file) : fs.readFileSync(currentFeature(file), 'utf8');
  const code = ts.transpileModule(source, { fileName: file, compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022
  } }).outputText;
  const exports = {};
  new Function('exports', 'require', code)(exports, request => {
    if (request === 'react' || request === 'react/jsx-runtime') return require(request);
    if (request === '@rental-os/platform-admin/ui' || request === '@rental-os/platform-admin/locale')
      return require('./b05-ui-stub.cjs');
    if (request === './AiManagement.module.css') return { __esModule: true, default: new Proxy({}, { get: (_, name) => name }) };
    if (!/^[.][/][A-Za-z0-9-]+$/.test(request)) throw new Error('Unexpected feature dependency: ' + request);
    const base = request.slice(2);
    // 只有原演示板内部可引用其已退役的配套展示件。现行组件依赖必须仍有真实出口。
    for (const ext of ['.ts', '.tsx']) {
      const name = base + ext;
      if (retired.has(name)) {
        if (!archived) throw new Error('Current component referenced an archived feature: ' + name);
        return loadFeature(name);
      }
      if (fs.existsSync(path.join(root, 'packages/rental-legacy-ai-admin/src/ai-native', name))) return loadFeature(name);
    }
    throw new Error('Missing feature dependency: ' + request);
  });
  loaded.set(file, exports);
  return exports;
}
module.exports = { currentFeature, readArchivedFeature, loadFeature };

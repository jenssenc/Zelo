'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const repoRoot = path.resolve(__dirname, '../../..');
const root = path.join(repoRoot, 'packages/rental-legacy-ai-admin/src/ai-native');
const sourceLoader = require('../../../scripts/controller-sources.cjs').createControllerSourceLoader(
  repoRoot, path.dirname(path.dirname(require.resolve('typescript/package.json'))));
const uiStub = path.resolve(__dirname, 'b05-ui-stub.cjs');
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveFeatureUi(request, parent, isMain, options) {
  if (request === '@/components/ui' || request === '@rental-os/platform-admin/ui') return uiStub;
  if (request === '@/app/locale' || request === '@rental-os/platform-admin/locale') return uiStub;
  if (request.startsWith('@rental-os/')) return sourceLoader.resolveSource(parent?.filename ?? __filename, request, true);
  return resolveFilename.call(this, request, parent, isMain, options);
};
require.extensions['.ts'] = function featureTsExtension(module, filename) {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
};
require.extensions['.tsx'] = require.extensions['.ts'];
// Feature layout modules have no behavior in this offline renderer.
require.extensions['.css'] = module => { module.exports = { __esModule: true, default: new Proxy({}, { get: (_target, name) => String(name) }) }; };
/** Offline transpilation of feature source; React itself is the installed real runtime. */
exports.loadFeature = function loadFeature(name) {
  const original = path.resolve(root, name);
  if (!original.startsWith(root + path.sep)) throw new Error('outside feature boundary');
  const request = '@rental-os/rental-legacy-ai-admin/source/ai-native/' + name.replace(/\.tsx?$/, '');
  const filename = sourceLoader.resolveSource(__filename, request, true);
  if (filename !== original) throw new Error('Unexpected AI presentation source: ' + request);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
  return mod.exports;
};

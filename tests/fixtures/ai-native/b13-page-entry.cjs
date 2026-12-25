'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadPage(app) {
  const file = path.resolve(__dirname, '..', '..', '..', 'apps', app, 'src', 'pages', 'order', 'index.ts');
  // 转译完整模块，保留多行导入及实际页面方法。未装配的业务端口一旦被调用就会失败。
  let definition;
  function load(filename) {
    const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS }, fileName: filename,
    }).outputText;
    const exports = {};
    vm.runInNewContext(output, {
      exports, Page(value) { definition = value; },
      require(name) {
        if (name === '../../core/page') return { loadingState: () => ({ status: 'loading', title: '', message: '' }) };
        if (name === '../../core/theme-behavior') return { themeBehavior: {} };
        if (name === '../../components/ai-native/inspection-task-page-binding') {
          return load(path.resolve(path.dirname(filename), name + '.ts'));
        }
        return {};
      },
    }, { filename });
    return exports;
  }
  load(file);
  if (!definition) throw new Error(`${app} order page did not register a Page definition`);
  return definition;
}

function lifecycleProbe(definition) {
  const calls = [];
  const workbench = {
    hostHide() { calls.push('hide'); },
    hostLogout() { calls.push('logout'); },
  };
  const instance = {
    ...definition, data: { ...definition.data, aiEntryActionsAvailable: true },
    selectComponent(id) {
      if (id === '#ai-native-workbench') return workbench;
      if (id === '#ai-entry-actions') return { withdraw() { calls.push('withdraw'); } };
      if (id === '#ai-inspection-task') return {
        hostHide() { calls.push('hideInspection'); }, detachHost() { calls.push('detachInspection'); }
      };
      throw new Error('unexpected component lookup: ' + id);
    },
    setData(patch) { Object.assign(this.data, patch); },
  };
  definition.onHide?.call(instance);
  definition.onUnload?.call(instance);
  return { calls, data: instance.data };
}

module.exports = { loadPage, lifecycleProbe };

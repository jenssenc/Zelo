'use strict';
/** 显式本机开发时将已声明的 workspace 出口映射回本树源码；不参与生产构建或标准包安装。 */
const fs = require('node:fs');
const path = require('node:path');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const choose = entry => typeof entry === 'string' ? entry : entry && choose(entry.browser ?? entry.import ?? entry.default);
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function workspaceSource(root, { command, mode, environment }) {
  if (mode !== 'monorepo') return undefined;
  if (command !== 'serve' || environment.ZELO_SOURCE_DEVELOPMENT !== '1')
    throw Error('monorepo 只供显式本机源码 dev；生产构建继续使用完整标准包。');
  const metadata = read(path.join(root, 'package.json'));
  const receipt = read(path.join(root, 'output/development/workspace.json'));
  if (receipt.format !== 'zelo-source-development-1' || path.resolve(receipt.sourceRoot) !== root || receipt.release !== false)
    throw Error('先在当前 Zelo 根目录执行 npm run dev:prepare，不能使用另一目录的准备记录。');
  const aliases = [], names = [], compiledExports = new Set();
  for (const directory of metadata.workspaces) {
    const absolute = path.join(root, directory), pkg = read(path.join(absolute, 'package.json'));
    for (const [key, entry] of Object.entries(pkg.exports ?? {})) {
      if (key.includes('*')) continue;
      const exported = choose(entry);
      if (!exported?.startsWith('./')) continue;
      const name = pkg.name + (key === '.' ? '' : key.slice(1));
      if (/\.[cm]?js$/.test(exported)) compiledExports.add(name);
      // 合同保留原 CJS 产物和初始化次序，由后端源码监听编译后重启 Web；页面原 TSX/CSS 直接 HMR。
      const file = path.join(absolute, exported);
      if (!file || !fs.existsSync(file) || !/\.(?:tsx?|[cm]ts|css)$/.test(file)) continue;
      const actual = fs.realpathSync(file), relative = path.relative(root, actual);
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('源码出口越出当前工作区：' + pkg.name);
      aliases.push({ find: new RegExp('^' + escape(name) + '$'), replacement: actual });
      names.push(name);
    }
  }
  for (const core of receipt.cores) {
    if (read(path.join(root, 'packages', core.id + '-core', 'package.json')).version !== core.version)
      throw Error('Core 版本已变化，请重新 dev:prepare：' + core.id);
  }
  // linked workspace 的 CJS 不在 node_modules 内，按真实浏览器运行时 import 精确预构建。
  const ts = require('typescript'), compiled = new Set();
  function scan(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) scan(file);
      else if (/\.tsx?$/.test(file)) {
        const tree = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
        function visit(node) {
          if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly
              && (!node.importClause?.namedBindings || !ts.isNamedImports(node.importClause.namedBindings)
                || node.importClause.name || node.importClause.namedBindings.elements.some(item => !item.isTypeOnly))
              && ts.isStringLiteral(node.moduleSpecifier) && compiledExports.has(node.moduleSpecifier.text))
            compiled.add(node.moduleSpecifier.text);
          ts.forEachChild(node, visit);
        }
        visit(tree);
      }
    }
  }
  for (const directory of ['apps/crm-admin/src', 'packages/platform-admin/src', 'packages/rental-core/admin',
    'packages/crm-core/admin', 'packages/rental-legacy-ai-admin/src',
    ...receipt.cores.some(core => core.id === 'multimodal') ? ['packages/multimodal-core/admin'] : []]) scan(path.join(root, directory));
  return { aliases, names, compiled: [...compiled].sort(), receipt };
}
module.exports = { workspaceSource };

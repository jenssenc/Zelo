'use strict';
/** 为本机 Vite 识别浏览器实际使用的工作区编译出口。只有显式源码模式创建 TS 别名。 */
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
  const aliases = [], names = [], compiledExports = new Set(), sourceExports = new Map();
  const optionalCores = new Map([['packages/crm-core', 'crm'], ['packages/multimodal-core', 'multimodal']]);
  for (const directory of metadata.workspaces) {
    if (optionalCores.has(directory) && !receipt.cores.some(core => core.id === optionalCores.get(directory))) continue;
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
      if (/\.tsx?$/.test(actual) && !actual.endsWith('.d.ts')) sourceExports.set(name, actual);
    }
  }
  for (const core of receipt.cores) {
    if (read(path.join(root, 'packages', core.id + '-core', 'package.json')).version !== core.version)
      throw Error('Core 版本已变化，请重新 dev:prepare：' + core.id);
  }
  const directories = ['apps/crm-admin/src', 'packages/platform-admin/src', 'packages/ai-native-admin/src', 'packages/rental-core/admin',
    ...(receipt.cores.some(core => core.id === 'crm') ? ['packages/crm-core/admin'] : []), 'packages/rental-legacy-ai-admin/src',
    ...receipt.cores.some(core => core.id === 'multimodal') ? ['packages/multimodal-core/admin'] : []];
  return { aliases, names, compiled: browserImports(root, directories, compiledExports, sourceExports), receipt };
}

/** 已核固定工作区仅从实际物化的包读取正式出口，沿用同一浏览器导入识别。 */
function fixedWorkspaceBrowserImports(root, directories) {
  const { workspaces } = read(path.join(root, 'package.json'));
  if (!Array.isArray(workspaces)) return [];
  const compiledExports = new Set(), sourceExports = new Map();
  for (const directory of workspaces) {
    const file = path.join(root, directory, 'package.json');
    if (!fs.existsSync(file)) continue;
    const pkg = read(file);
    for (const [key, entry] of Object.entries(pkg.exports ?? {})) {
      if (key.includes('*')) continue;
      const exported = choose(entry);
      if (!exported?.startsWith('./')) continue;
      const name = pkg.name + (key === '.' ? '' : key.slice(1));
      if (/\.cjs$/.test(exported) || pkg.type !== 'module' && /\.js$/.test(exported))
        compiledExports.add(name);
      else if (/\.tsx?$/.test(exported) && !exported.endsWith('.d.ts')) {
        const actual = path.join(root, directory, exported);
        if (fs.existsSync(actual)) sourceExports.set(name, actual);
      }
    }
  }
  return browserImports(root, directories, compiledExports, sourceExports);
}

// 工作区链接会解析到 node_modules 外，Vite 需要显式预构建其中的 CommonJS（含经相对 TS 模块传递引用的 CJS 出口）。
function browserImports(root, directories, compiledExports, sourceExports = new Map()) {
  const ts = require('typescript'), compiled = new Set(), visited = new Set();
  function resolveLocal(fromFile, specifier) {
    const base = path.resolve(path.dirname(fromFile), specifier);
    const candidates = [
      base, base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'),
      base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx'),
    ];
    for (const candidate of candidates) {
      if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile() || !/\.tsx?$/.test(candidate) || candidate.endsWith('.d.ts')) continue;
      const relative = path.relative(root, candidate);
      if (!relative.startsWith('..') && !path.isAbsolute(relative)) return candidate;
    }
    return undefined;
  }
  function scanFile(file) {
    if (visited.has(file)) return;
    visited.add(file);
    const tree = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const node of tree.statements) {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || node.isTypeOnly
          || node.importClause?.isTypeOnly || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue;
      const bindings = node.importClause?.namedBindings ?? node.exportClause;
      if (!node.importClause?.name && bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
          && bindings.elements.length && bindings.elements.every(item => item.isTypeOnly)) continue;
      const specifier = node.moduleSpecifier.text;
      if (compiledExports.has(specifier)) compiled.add(specifier);
      else if (sourceExports.has(specifier)) scanFile(sourceExports.get(specifier));
      else if (specifier.startsWith('.')) {
        const local = resolveLocal(file, specifier);
        if (local) scanFile(local);
      }
    }
  }
  function scan(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) scan(file);
      else if (/\.tsx?$/.test(file) && !file.endsWith('.d.ts')) scanFile(file);
    }
  }
  for (const directory of directories) scan(path.join(root, directory));
  return [...compiled].sort();
}
module.exports = { workspaceSource, fixedWorkspaceBrowserImports };

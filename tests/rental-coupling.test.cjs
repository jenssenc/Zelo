'use strict';
/** 与当前提交的首个父版本逐项比对，PR 合并提交的首父即目标分支。
 * 仅分析受控源码可见的静态访问，不从旧包中删除兼容出口，也不以源码代替实库外键检查。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const schema = fs.readFileSync(path.join(root, 'apps/platform-api/prisma/schema.prisma'), 'utf8');
const models = [...schema.matchAll(/^model (\w+) \{([^}]+)\}/gm)];
const tables = new Map(models.map(([, model, body]) => {
  const name = body.match(/@@map\("([^"]+)"\)/)?.[1] ?? model;
  return [name.toLowerCase(), name];
}));
const delegates = new Set(models.map(([, name]) => name[0].toLowerCase() + name.slice(1)));
const legacy = '@rental-os/rental-legacy-ai-admin';
const exportsMap = require('../packages/rental-legacy-ai-admin/package.json').exports;
const sections = ['src', 'admin', 'clients'].map(name => 'packages/rental-core/' + name);
const code = /\.[cm]?[jt]sx?$/;

function scan(file, source, checkExports = true) {
  const entries = new Map();
  const add = key => entries.set(key, (entries.get(key) ?? 0) + 1);
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  assert.equal(ast.parseDiagnostics.length, 0, file);
  function visit(node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      // 保留模板字面量两侧的固定表名。动态生成的标识符仍须由代码评审和 SQL 实测覆盖。
      for (const [, verb, table] of node.text.matchAll(/\b(FROM|JOIN|UPDATE|INTO)\s+(?:ONLY\s+)?(?:"?\w+"?\s*\.\s*)?"?(\w+)"?/gi)) {
        const name = tables.get(table.toLowerCase());
        if (name) add('SQL ' + verb.toUpperCase() + ' ' + name);
      }
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const field = node.name?.text ?? node.argumentExpression?.text;
      if (delegates.has(field) && /(?:^|\.)(?:transaction|tx|prisma|db|client|native)$/.test(node.expression.getText(ast))) {
        add('Prisma ' + field);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  for (const { fileName: specifier } of ts.preProcessFile(source, true, true).importedFiles) {
    if (specifier.startsWith(legacy + '/')) {
      const key = '.' + specifier.slice(legacy.length);
      if (checkExports) assert.ok(Object.hasOwn(exportsMap, key), file + ' 未公开的旧 AI 路径 ' + key);
      if (key.startsWith('./source/')) add('兼容 ' + key);
    } else if (/^@rental-os\/[^/]+\/(?:src|dist)\//.test(specifier)
        || (specifier.startsWith('.') && !path.posix.join(path.posix.dirname(file), specifier).startsWith('packages/rental-core/'))) {
      add('跨包路径 ' + specifier);
    }
  }
  return entries;
}

function increases(before, after) {
  return [...after].filter(([key, n]) => n > (before.get(key) ?? 0));
}

test('Rental 直查与旧 AI 接入按文件及每种目标各自只减不增', () => {
  assert.ok(tables.size >= 75 && tables.has('tenant') && tables.has('auth_sessions'));
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...sections).split('\0').filter(name => code.test(name));
  const previous = new Set(git('ls-tree', '-rz', '--name-only', 'HEAD^1', '--', ...sections).split('\0'));
  const changed = new Set(git('diff', '--name-only', '-z', '--no-renames', 'HEAD^1', '--', ...sections).split('\0'));
  const violations = [], totals = { SQL: 0, Prisma: 0, 兼容: 0, 跨包路径: 0 };
  let compatibilityFiles = 0, tenant = 0;
  for (const file of files) {
    if (!fs.existsSync(path.join(root, file))) continue;
    const entries = scan(file, fs.readFileSync(path.join(root, file), 'utf8'));
    let compatibility = false;
    for (const [key, n] of entries) {
      const kind = key.split(' ')[0];
      totals[kind] += n;
      if (kind === '兼容') compatibility = true;
      if (/^SQL \w+ Tenant$/.test(key)) tenant += n;
    }
    if (compatibility) compatibilityFiles++;
    if ((previous.has(file) && !changed.has(file)) || !entries.size) continue;
    const before = previous.has(file) ? scan(file, git('show', 'HEAD^1:' + file), false) : new Map();
    for (const [key, n] of increases(before, entries)) violations.push({ file, key, before: before.get(key) ?? 0, current: n });
  }
  console.log({ files: files.length, ...totals, tenant, compatibilityFiles });
  assert.deepEqual(violations, []);
});

test('新增直查不能拿删除另一个目标抵销，注释不参与计数', () => {
  const file = 'packages/rental-core/src/example.ts';
  const before = scan(file, 'const query = "SELECT * FROM Tenant";');
  const changed = scan(file, '// FROM Tenant\nconst sql = "SELECT * FROM public.\\"User\\""; tx.tenant.findFirst();');
  assert.deepEqual(increases(before, changed), [['SQL FROM User', 1], ['Prisma tenant', 1]]);
  assert.throws(() => scan(file, 'import "' + legacy + '/src/hidden";'), /未公开/);
  assert.deepEqual(increases(before, new Map()), []);
});

/* 标准包完整资产与 PG 迁移链验证；平台与 Core 来源均须是显式已核 Git 对象。
 * 全包留在内存，未执行安装/迁移/发布，不为缺文件创建兼容占位。 */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const path = require('node:path'), cp = require('node:child_process'), crypto = require('node:crypto'), Module = require('node:module');
const ts = require('typescript');
const root = path.resolve(__dirname, '../../..'), originalResolve = Module._resolveFilename;
const inside = file => file === root || file.startsWith(root + path.sep);
Module._resolveFilename = function(...args) {
  const resolved = originalResolve.apply(this, args);
  if (path.isAbsolute(resolved) && !inside(fs.realpathSync(resolved))) throw new Error('依赖越出本树：' + resolved);
  return resolved;
};
test('MM 标准包携带固定 PG17 初始基线及业务升级，逐份核对摘要', async () => {
  try {
    const platformSource = process.env.MM_POSTGRES_PLATFORM_SOURCE;
    if (!/^[a-f0-9]{40}$/.test(platformSource ?? '')) throw new Error('须显式提供已核平台 Git 来源 MM_POSTGRES_PLATFORM_SOURCE');
    const coreSource = process.env.MM_POSTGRES_CORE_SOURCE ?? cp.execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim();
    assert.match(coreSource, /^[a-f0-9]{40}$/);
    for (const sha of [coreSource, platformSource]) assert.equal(cp.execFileSync('git', ['rev-parse', '--verify', sha + '^{commit}'], {cwd: root, encoding: 'utf8'}).trim(), sha);
    cp.execFileSync('git', ['diff', '--quiet', coreSource, '--', 'packages/multimodal-core', 'packages/core-contracts'], {cwd: root});
    const {CORE_CONTRACT_VERSION, CORE_GUIDE_SOURCE_FILE} = require('@rental-os/core-contracts');
    const {corePackageFiles, inspectCorePackageFiles} = require('@rental-os/core-contracts/package');
    const {readCoreArchive} = require('@rental-os/core-contracts/archive');
    const {packMultimodalPackage} = require('../dist/package.js');
    const platformPackage = JSON.parse(cp.execFileSync('git', ['show', platformSource + ':package.json'], {cwd: root, encoding: 'utf8'}));
    const host = {platform: platformPackage.version, contract: CORE_CONTRACT_VERSION, node: process.versions.node, capabilities: {}};
    const guide = cp.execFileSync('git', ['show', platformSource + ':' + CORE_GUIDE_SOURCE_FILE], {cwd: root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024});
    const repository = 'https://github.com/jenssenc/skylark-saas';
    const packed = packMultimodalPackage({directory: path.resolve(__dirname, '..'), source: {repository, commit: coreSource},
      sourceDirectory: 'packages/multimodal-core', platformSource: {repository, commit: platformSource}, platformTask: guide, host});
    const archive = readCoreArchive(packed.bytes, packed.sha256), inspection = inspectCorePackageFiles(archive.files, host);
    assert.equal(inspection.ok, true, JSON.stringify(inspection.issues));
    const missingDependencies = []; let relativeReferences = 0, checkedModules = 0;
    for (const [file, bytes] of archive.files) {
      if (!/\.(?:js|ts|tsx)$/.test(file)) continue;
      checkedModules++;
      const imports = ts.preProcessFile(Buffer.from(bytes).toString('utf8'), true, true).importedFiles;
      for (const {fileName: name} of imports) {
        if (!name.startsWith('.')) continue;
        relativeReferences++;
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
        const stem = target.replace(/\.(?:js|jsx)$/, ''), declaration = file.endsWith('.d.ts');
        const extensions = declaration ? ['.d.ts', '.ts', '.tsx'] : file.endsWith('.js') ? ['.js', '.json'] : ['.ts', '.tsx', '.d.ts', '.js', '.json'];
        const candidates = [target, ...extensions.flatMap(extension => [stem + extension, stem + '/index' + extension])];
        if (!candidates.some(candidate => archive.files.has(candidate))) missingDependencies.push({file, name});
      }
    }
    assert.deepEqual(missingDependencies, [], '标准包须闭合全部本域源码、JS 与声明相对依赖');
    const metadata = JSON.parse(Buffer.from(archive.files.get('package.json')).toString('utf8')), exported = [];
    const collectExports = value => {if (typeof value === 'string') exported.push(value); else if (value && typeof value === 'object') Object.values(value).forEach(collectExports);};
    collectExports(metadata.exports);
    for (const file of [metadata.main, metadata.types, ...exported]) {
      assert.equal(typeof file, 'string');
      assert.equal(archive.files.has(file.replace(/^\.\//, '')), true, 'npm 正式出口资产缺失：' + file);
    }
    const origin = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/postgres-origin.json'), 'utf8'));
    const migration = 'migrations/001-postgres-baseline.sql', declared = corePackageFiles(packed.manifest);
    const migrations = [migration, 'migrations/002-postgres-business.sql'];
    assert.deepEqual(declared.filter(file => file.endsWith('.sql')), migrations);
    assert.deepEqual([...archive.files.keys()].filter(file => file.endsWith('.sql')), migrations);
    assert.equal(packed.manifest.data.migrations.length, 2);
    for (const [at, step] of packed.manifest.data.migrations.entries()) {
      assert.equal(step.file, migrations[at]);
      assert.equal(crypto.createHash('sha256').update(archive.files.get(step.file)).digest('hex'), step.sha256);
    }
    assert.equal(origin.sourceSqlAssets.length, 26);
    for (const {file} of origin.sourceSqlAssets) {assert.equal(declared.includes(file), false, file); assert.equal(archive.files.has(file), false, file);}
    assert.deepEqual(Buffer.from(archive.files.get(migration)), fs.readFileSync(path.resolve(__dirname, '..', migration)));
    assert.equal(crypto.createHash('sha256').update(archive.files.get(migration)).digest('hex'), origin.baselineSha256);
    assert.equal(archive.files.has('src/postgres-sql.ts'), true); assert.equal(archive.files.has('dist/postgres-sql.js'), true);
    const unpackedBytes = [...archive.files.values()].reduce((total, value) => total + value.byteLength, 0);
    const tarBytes = 1024 + [...archive.files.values()].reduce((total, value) => total + 512 + Math.ceil(value.byteLength / 512) * 512, 0);
    console.log(JSON.stringify({coreSource, platformSource, packageSha256: packed.sha256, archiveBytes: packed.bytes.byteLength, unpackedBytes, tarBytes, files: packed.fileCount,
      baselineSha256: origin.baselineSha256, registeredMigrations: migrations.length, historicalSourceSqlAssetsExcluded: 26,
      checkedModules, relativeReferences, npmExportPaths: exported.length, packageInspection: 'passed', publication: 'not_executed'}));
  } finally {Module._resolveFilename = originalResolve;}
});

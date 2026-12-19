"use strict";
/** PG v2 后置迁移的原材料核验；只读本树固定 SQL/schema，不构建宿主或连接数据库。
 * 来源 SHA 和归档身份是明确的材料夹具，不代替发行、SDK 构建或 Rental 原身份。 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { createHash } = require("node:crypto");
const root = path.resolve(__dirname, "..");
const verifierFile = path.join(root, "scripts/ops/release-composition.cjs");
const loaded = { exports: {} };
// 同一原实现的私有材料函数只在内存中可见，正式模块出口保持不变。
vm.runInThisContext("(function(require,module,exports){\n" + fs.readFileSync(verifierFile, "utf8")
  + "\nmodule.exports.verifyDeployment = verifyDeployment;\n})", { filename: verifierFile })(createRequire(verifierFile), loaded, loaded.exports);
const { verifyDeployment } = loaded.exports;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const json = value => Buffer.from(JSON.stringify(value));
const describe = (file, bytes) => ({ path: file, bytes: bytes.length, sha256: hash(bytes) });
const deploymentRoot = "apps/rental-api/prisma-deployment/";

function fixture({ platformVersion = "0.2.0", rentalVersion = "0.2.0", aiVersion = "0.3.0", extensionSql } = {}) {
  const platformSource = { repository: "https://github.com/JinPen-G/Zelo", commit: "a".repeat(40) };
  const rentalSource = { repository: "https://github.com/JinPen-G/nativark-rental-core", commit: "b".repeat(40) };
  const files = new Map();
  const read = file => fs.readFileSync(path.join(root, file));
  const contracts = [
    { owner: "platform", source: platformSource, root: "apps/platform-api/", directory: "20261219000000_pg_public_foundation",
      sha256: "1".repeat(64), id: "platform.foundation", version: platformVersion, readable: { minInclusive: "0.2.0", maxExclusive: "0.3.0" },
      file: "prisma/migrations/20261219000000_pg_public_foundation/migration.sql" },
    { owner: "rental", source: rentalSource, root: "packages/rental-core/", directory: "core.rental.rental.20261219000000-pg-initial",
      sha256: "2".repeat(64), id: "rental.20261219000000-pg-initial", version: rentalVersion, readable: { minInclusive: "0.2.0", maxExclusive: "0.3.0" },
      file: "prisma/migrations/20261219000000_pg_rental_initial/migration.sql" },
    { owner: "ai-native", source: platformSource, root: "public-ai-data/", directory: "platform-capability.ai-native.20261219000000-pg-initial",
      sha256: "3".repeat(64), id: "ai-native.20261219000000-pg-initial", version: "0.3.0", readable: { minInclusive: "0.3.0", maxExclusive: "0.4.0" },
      file: "prisma-public/20261219000000-pg-initial.sql" },
  ];
  const entries = [];
  for (const item of contracts) {
    const bytes = read(item.owner === "ai-native" ? "packages/ai-native-data/" + item.file : item.root + item.file);
    files.set(item.root + item.file, bytes);
    item.data = { version: item.version, readable: item.readable, migrations: [{ id: item.id, file: item.file, sha256: hash(bytes) }] };
    const file = describe("migrations/" + item.directory + "/migration.sql", bytes);
    files.set(deploymentRoot + file.path, bytes);
    entries.push({ owner: item.owner, source: item.source, assetSha256: item.sha256, id: item.id, originalPath: item.file,
      originalDirectory: path.posix.dirname(item.file), directory: item.directory,
      ledger: { table: "_prisma_migrations", migrationName: item.directory, checksum: file.sha256 }, file });
  }
  const [base, rental, ai] = contracts;
  const platform = { source: platformSource, versions: { platform: "0.3.0" }, sha256: base.sha256, data: base.data };
  const core = { sha256: rental.sha256, manifest: { id: "rental", version: "0.2.0", source: rentalSource, data: rental.data } };
  const capability = { id: "ai-native", version: aiVersion, source: platformSource, sha256: ai.sha256, data: ai.data,
    schema: { file: "prisma-public/schema.prisma", sha256: hash(read("packages/ai-native-data/prisma-public/schema.prisma")) },
    prerequisites: { platform: { minInclusive: "0.2.0", maxExclusive: "0.3.0" }, cores: [] } };
  const lock = { lockVersion: 1, platform, cores: [core], dataCapabilities: [capability] };
  const extensionFile = "prisma/ai-extension/20261219000000-pg-initial.sql";
  const bytes = extensionSql === undefined ? read("apps/rental-api/" + extensionFile) : Buffer.from(extensionSql);
  const migration = { id: "rental.20261219000000-pg-ai-extension", file: extensionFile, sha256: hash(bytes), source: rentalSource };
  const post = { coreId: "rental", migration, prerequisites: {
    core: { version: { minInclusive: "0.2.0", maxExclusive: "0.3.0" }, migration: { id: rental.id, sha256: rental.data.migrations[0].sha256 } },
    capability: { id: "ai-native", version: { minInclusive: "0.3.0", maxExclusive: "0.4.0" },
      migration: { id: ai.id, sha256: ai.data.migrations[0].sha256 } },
  } };
  const phased = { lockVersion: 2, base: lock, postCapability: [post] };
  const directory = "post-capability.rental." + migration.id;
  const file = describe("migrations/" + directory + "/migration.sql", bytes);
  files.set(deploymentRoot + file.path, bytes);
  entries.push({ owner: "rental", source: rentalSource, assetSha256: migration.sha256, id: migration.id, originalPath: extensionFile,
    originalDirectory: path.posix.dirname(extensionFile), directory,
    ledger: { table: "_prisma_migrations", migrationName: directory, checksum: file.sha256 }, file });
  const sourceFiles = [];
  for (const relative of ["prisma/ai-extension/schema.prisma", extensionFile, "prisma/ai-extension/20261127000000-provenance.json"]) {
    const full = "apps/rental-api/" + relative;
    const original = relative === extensionFile ? bytes : read(full);
    files.set(full, original); sourceFiles.push(describe(full, original));
  }
  files.set("apps/rental-api/prisma/ai-extension/runtime-source.json", json({ format: "rental-fresh-ai-runtime-1",
    platform: platformSource, rental: rentalSource, extension: rentalSource }));
  const metadata = {
    lock: describe("core.deployment.lock.json", json(phased)),
    schema: describe("schema.prisma", read("apps/platform-api/prisma/schema.prisma")),
    migrationLock: describe("migrations/migration_lock.toml", Buffer.from('provider = "postgresql"\n')),
  };
  files.set(deploymentRoot + metadata.lock.path, json(phased));
  files.set(deploymentRoot + metadata.schema.path, read("apps/platform-api/prisma/schema.prisma"));
  files.set(deploymentRoot + metadata.migrationLock.path, Buffer.from('provider = "postgresql"\n'));
  entries.sort((left, right) => left.directory < right.directory ? -1 : 1);
  const deployment = { ...metadata, installation: "fresh-ai", postCapability: phased.postCapability,
    data: { platform, cores: [core], capabilities: [capability] }, migrations: entries.map((entry, order) => ({ order, ...entry })),
    files: [...Object.values(metadata), ...entries.map(item => item.file)] };
  const digests = new Map([...files].map(([name, value]) => [name, hash(value)]));
  const input = { files, deployment, lock, capabilities: [capability], digests, phased, source: { files: sourceFiles }, post, file };
  input.verify = () => verifyDeployment(input.files, input.deployment, input.lock, input.capabilities, input.digests, input.phased, input.source);
  return input;
}

test("PG v2 原材料使用同版初始 ID、范围、摘要和后置原账", () => {
  const input = fixture(), observed = input.verify();
  assert.equal(observed.entries.length, 4);
  assert.equal(observed.data.platform.version, "0.2.0");
  assert.equal(observed.data["ai-native"].version, "0.3.0");
  assert.equal(observed.entries.at(-1).id, "rental.20261219000000-pg-ai-extension");
  assert.equal(observed.entries.at(-1).sha256, "866bf52381f386556a0c78cf097edd579b0d5212ca00721bca49b6957bb9e6ed");
  assert.deepEqual(observed.data.postCapability, input.phased.postCapability);
});

test("PG 后置扩展拒绝旧数据版本、旧公共发行和不同来源", () => {
  assert.throws(() => fixture({ platformVersion: "0.1.17" }).verify(), /平台数据版本/u);
  assert.throws(() => fixture({ rentalVersion: "0.1.6" }).verify(), /Rental 或平台数据版本/u);
  assert.throws(() => fixture({ aiVersion: "0.2.24" }).verify(), /后置扩展/u);
  const input = fixture();
  input.post.migration.source = { ...input.post.migration.source, commit: "c".repeat(40) };
  assert.throws(input.verify, /后置扩展的原 SQL、来源或前置不一致/u);
});

test("重新固定夹具摘要也不能放行变化的 PG 扩展 SQL", () => {
  assert.throws(() => fixture({ extensionSql: "SELECT 1;" }).verify(), /后置扩展的原 SQL、来源或前置不一致/u);
});

test("后置原件、原账和唯一阶段均为必要材料", () => {
  const missing = fixture();
  missing.files.delete(deploymentRoot + missing.file.path);
  missing.digests.delete(deploymentRoot + missing.file.path);
  assert.throws(missing.verify, /缺少正式发布材料/u);
  const wrongLedger = fixture();
  wrongLedger.deployment.migrations.at(-1).ledger.migrationName = "legacy_extension";
  assert.throws(wrongLedger.verify, /原账或原文不一致/u);
  const duplicate = fixture();
  duplicate.phased.postCapability.push(structuredClone(duplicate.post));
  assert.throws(duplicate.verify, /后置扩展/u);
});

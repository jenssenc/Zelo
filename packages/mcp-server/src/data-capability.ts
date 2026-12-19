/** MCP 固定数据材料与完整能力包发行。只核字节、来源和合同；不执行 SQL 或证明原账已存在。 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CorePlatformDataCapabilityReleaseSchema, CoreSourceSchema,
  type CorePlatformDataCapabilityRelease } from '@rental-os/core-contracts';
import { createCoreArchive } from '@rental-os/core-contracts/archive';
import { readPlatformDataCapabilityPackage, requirePlatformDataCapabilityFiles } from '@rental-os/core-contracts/platform-data-package';

const schema = { file: 'prisma/schema.prisma', sha256: 'b487dd9bc76a5c00d8d998c47b1e6d3c3e6696db85962b72bacd395a07ab34dc' } as const;
// Each build shape is pinned independently; existing installed shapes keep
// their original data version and migration identities.
const packageShapes = new Map([
  [
    "6a68f255326b930cbbe1b8ac70b4a5cc49039cd98aa92389bfe595e8b90a9339",
    "479d8a3c523b00d29f8e08e4aaa08cba3e8acb1bfd030561994a0e07971a7445"
  ],
  [
    "1e901d9ad021b4d76246768b32573903eb1b6e4313aa03fc8f82e35af0f87330",
    "9cd3c2e391c96f5a67b7ab6f4506fc184265bbb9579359fc5961449b2486fdfb"
  ]
]);
const migrations = [
  { id: 'mcp.0001-oauth', file: 'postgres-oauth-schema.sql', sha256: '0891133953a74112ca9b3e3d3dac283c3b036f0003103e7e391798889f2c2e01', requires: [] },
  { id: 'mcp.0002-read-budget', file: 'postgres-read-budget-schema.sql', sha256: '65ac3199a473080185c58011b0b9e0e3c4d35662bf0eba97be672b261efe9719', requires: [] },
  { id: 'mcp.0003-catalog-goal', file: 'postgres-catalog-goal-schema.sql', sha256: '9664dd183cd0d8a29d9b6a14ececb6f56905eabfbf5c9e0477124ae9bc440231', requires: ['postgres-oauth-schema.sql', 'postgres-read-budget-schema.sql'] },
  { id: 'mcp.0004-catalog-intent', file: 'postgres-catalog-goal-intent-schema.sql', sha256: '5b332c9aa7fd8825e5dc33787176b82eca9b5856f5ed2a10287c89910cc08d7d', requires: [] },
  { id: 'mcp.0005-catalog-adoption', file: 'postgres-catalog-goal-adoption-schema.sql', sha256: 'db3c64f1ff91b9ed6472709d37ed6e724328b99c678b8e6eca2f7caca9920294', requires: ['postgres-catalog-goal-intent-schema.sql'] }
] as const;

export const MCP_DATA_CAPABILITY_VERSION = '0.1.7';

/** 本数据版仅声明已核定的公共数据基线；运行时业务依赖仍由原宿主提供。 */
export function mcpDataPrerequisites(version = MCP_DATA_CAPABILITY_VERSION): CorePlatformDataCapabilityRelease['prerequisites'] {
  if (!['0.1.1', '0.1.2', '0.1.3', '0.1.4', '0.1.5', '0.1.6', '0.1.7'].includes(version)) throw new Error('MCP 发行版本不受支持');
  // 当前 PG 包依赖原生平台数据基线；历史包的范围仍按其原发行核对。
  if (version === MCP_DATA_CAPABILITY_VERSION) return { platform: { minInclusive: '0.2.0', maxExclusive: '0.3.0' }, cores: [] };
  return { platform: { minInclusive: '0.1.9',
    maxExclusive: version === '0.1.6' ? '0.1.14' : version === '0.1.5' ? '0.1.13' : version === '0.1.4' ? '0.1.12' : version === '0.1.3' ? '0.1.11' : '0.1.10' }, cores: [] };
}

function releaseMetadata(version = MCP_DATA_CAPABILITY_VERSION): Omit<CorePlatformDataCapabilityRelease, 'source' | 'sha256' | 'files'> {
  // 平台发行版本与公共数据版本分开；旧包的许可范围不能随新 SDK 扩大。
  if (!['0.1.1', '0.1.2', '0.1.3', '0.1.4', '0.1.5', '0.1.6', '0.1.7'].includes(version)) throw new Error('MCP 发行版本不受支持');
  return {
    id: 'mcp', version,
    compatibility: { platform: { minInclusive: '0.1.0', maxExclusive: version === '0.1.1' ? '0.3.0' : '0.4.0' },
      contract: { minInclusive: '0.1.1', maxExclusive: '0.2.0' } },
    runtime: { node: { minInclusive: '22.0.0', maxExclusive: '25.0.0' } },
    schema: { ...schema },
    data: { version: '0.2.0', readable: { minInclusive: '0.2.0', maxExclusive: '0.2.1' },
      migrations: migrations.map(({ id, file, sha256 }) => ({ id, file, sha256 })) },
    prerequisites: mcpDataPrerequisites(version)
  };
}

function digest(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex'); }
function bytesFor(files: ReadonlyMap<string, Uint8Array>, file: string): Uint8Array {
  const bytes = files.get(file);
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength) throw new Error(`MCP 固定包缺少文件：${file}`);
  return bytes;
}
function decode(bytes: Uint8Array): string { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }

/** 所有公开入口必须来自同一完整构建包；仅 SQL 材料摘要不能冒充包摘要。 */
function checkPackage(files: ReadonlyMap<string, Uint8Array>, version = MCP_DATA_CAPABILITY_VERSION): void {
  const metadata = JSON.parse(decode(bytesFor(files, 'package.json'))) as {
    name?: unknown; version?: unknown; license?: unknown; exports?: Record<string, unknown>;
  };
  if (metadata.name !== '@rental-os/mcp-server' || metadata.version !== version
    || metadata.license !== 'MIT' || !metadata.exports || typeof metadata.exports !== 'object' || Array.isArray(metadata.exports))
    throw new Error('MCP 固定包身份或出口无效');
  const packageBuildPathsSha256 = packageShapes.get(digest(Buffer.from(JSON.stringify(metadata))));
  if (!packageBuildPathsSha256) throw new Error('MCP 固定包元数据与本实现不一致');
  // 未导出的内部模块同样参与运行，不能只检查 package.json 中的公开入口。
  const buildPaths = [...files.keys()].filter(file => file.startsWith('dist/')).sort();
  if (digest(Buffer.from(JSON.stringify(buildPaths))) !== packageBuildPathsSha256)
    throw new Error('MCP 固定包的构建文件集合不完整或发生变化');
  for (const file of buildPaths) bytesFor(files, file);
  for (const entry of ['.', './data-capability', './postgres-data', './data-contribution.json'])
    if (!Object.hasOwn(metadata.exports, entry)) throw new Error(`MCP 固定包缺少声明入口：${entry}`);
  for (const [entry, target] of Object.entries(metadata.exports)) {
    const targets = typeof target === 'string' ? [target]
      : target && typeof target === 'object' && !Array.isArray(target) ? Object.values(target) : [];
    if (!targets.length || targets.some(value => typeof value !== 'string' || !value.startsWith('./')
      || value.includes('..') || value.includes('\\'))) throw new Error(`MCP 包出口无效：${entry}`);
    for (const value of targets) bytesFor(files, (value as string).slice(2));
  }
  bytesFor(files, 'README.md');
  bytesFor(files, 'LICENSE');
  const contribution = JSON.parse(decode(bytesFor(files, 'data-contribution.json')));
  const expected = { formatVersion: 1, capabilityId: 'mcp', owner: 'platform-capability:mcp', provider: 'postgresql',
    sql: migrations.map(({ file, sha256, requires }) => ({ file, sha256, requires: [...requires] })) };
  if (!isDeepStrictEqual(contribution, expected)) throw new Error('MCP 数据贡献清单与本版固定材料不一致');
  for (const artifact of [schema, ...migrations])
    if (digest(bytesFor(files, artifact.file)) !== artifact.sha256) throw new Error(`MCP 数据材料摘要变化：${artifact.file}`);
}

/** 来源由发行者从同一次固定提交提供；候选归档不代表已发布或已安装。 */
export function createMcpDataRelease(input: {
  files: ReadonlyMap<string, Uint8Array>; source: CorePlatformDataCapabilityRelease['source'];
}): CorePlatformDataCapabilityRelease {
  checkPackage(input.files);
  return CorePlatformDataCapabilityReleaseSchema.parse({ ...releaseMetadata(), source: CoreSourceSchema.parse(input.source),
    sha256: createCoreArchive(input.files).sha256,
    files: [...input.files].sort(([a], [b]) => a.localeCompare(b)).map(([file, bytes]) => ({ file, sha256: digest(bytes) })) });
}

function readVerified(files: ReadonlyMap<string, Uint8Array>, release: CorePlatformDataCapabilityRelease) {
  checkPackage(files, release.version);
  const { source: _source, sha256: _sha256, files: _files, ...metadata } = release;
  if (!isDeepStrictEqual(metadata, releaseMetadata(release.version))) throw new Error('MCP 发行版本、schema、迁移或前置与本实现不一致');
  return { release, schema: decode(bytesFor(files, schema.file)),
    migrations: migrations.map(({ id, file, sha256 }) => ({ id, file, sha256, sql: decode(bytesFor(files, file)) })) };
}

export function readMcpDataPackage(files: ReadonlyMap<string, Uint8Array>, release: CorePlatformDataCapabilityRelease) {
  return readVerified(files, requirePlatformDataCapabilityFiles(files, release));
}

export function requireMcpDataPackage(directory: string, release: CorePlatformDataCapabilityRelease) {
  const installed = readPlatformDataCapabilityPackage(directory, release);
  return { root: installed.root, files: installed.files, ...readVerified(installed.files, installed.release) };
}

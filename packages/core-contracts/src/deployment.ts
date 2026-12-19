/** 准备已核平台、Core 与公共能力的原迁移候选；显式目标只做分束与依赖预检。
 * 不连接库、执行 DDL、生成 Client 或证明 Core 分库运行就绪；原 L1 入口保持。 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, rmdirSync, unlinkSync, writeFileSync,
  type Stats } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { CoreDeploymentLockSchema, type CoreDeploymentLock } from "./update";
import { CoreIdSchema, CoreMigrationSchema, CorePackagePathSchema, CoreSourceSchema } from "./manifest";
import { CoreVersionRangeSchema, isCoreVersionSupported } from "./version";
import { inspectCorePackageFiles } from "./package";
import { checkCoreCombination } from "./compatibility";
import { isDeepStrictEqual } from "node:util";
import { matchesInstalledCoreArchive } from "./archive";
import { checkPlatformDataCapabilities, coreDeploymentHostVersions } from "./data-capability";
import { requirePlatformDataCapabilityFiles } from "./platform-data-package";

/** 数据目标由可信宿主显式选择；不从 URL、schema 名或 Core 包推断。 */
export type CoreDataTarget = "platform" | `core:${string}`;

export interface CoreMigrationTargetDeployment {
  readonly target: CoreDataTarget;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly migrations: readonly {
    readonly owner: CoreDataTarget | `platform-capability:${string}`;
    readonly id: string;
    readonly migrationName: string;
    readonly sha256: string;
  }[];
}

/** 完整锁中的每个 Core 只可留在平台目标，或进入自己的独立目标。 */
export function resolveCoreDataTargets(lock: CoreDeploymentLock,
  targets: ReadonlyMap<string, CoreDataTarget>): ReadonlyMap<string, CoreDataTarget> {
  const selected = CoreDeploymentLockSchema.parse(lock);
  if (!targets || targets.size !== selected.cores.length) throw new Error("数据目标须与锁定 Core 集合完整对应");
  const result = new Map<string, CoreDataTarget>();
  for (const { manifest } of selected.cores) {
    const target = targets.get(manifest.id);
    if (target !== "platform" && target !== `core:${manifest.id}`)
      throw new Error(`Core 只能选择平台或自身数据目标：${manifest.id}`);
    result.set(manifest.id, target);
  }
  return result;
}

export function corePrismaMigrationName(coreId: string, migrationId: string): string {
  CoreIdSchema.parse(coreId);
  CoreMigrationSchema.shape.id.parse(migrationId);
  return `core.${coreId}.${migrationId}`;
}

export function platformCapabilityPrismaMigrationName(capabilityId: string, migrationId: string): string {
  CoreIdSchema.parse(capabilityId);
  CoreMigrationSchema.shape.id.parse(migrationId);
  if (!migrationId.startsWith(`${capabilityId}.`)) throw new Error("能力迁移未使用所属命名空间");
  return `platform-capability.${migrationId}`;
}

const migrationRequirement = z.object({
  version: CoreVersionRangeSchema,
  migration: CoreMigrationSchema.pick({ id: true, sha256: true })
}).strict();
const postCapabilityCoreMigration = z.object({
  coreId: CoreIdSchema,
  migration: CoreMigrationSchema.extend({ source: CoreSourceSchema }).strict(),
  prerequisites: z.object({
    core: migrationRequirement,
    capability: migrationRequirement.extend({ id: CoreIdSchema }).strict()
  }).strict()
}).strict();

/** Only fresh-install preparation understands the additional phase. Old runtime and update readers reject this lock. */
export const CorePhasedMigrationLockSchema = z.object({
  lockVersion: z.literal(2),
  base: CoreDeploymentLockSchema,
  postCapability: z.array(postCapabilityCoreMigration).min(1).max(100)
}).strict();
export type CorePostCapabilityMigration = z.infer<typeof postCapabilityCoreMigration>;

export function corePostCapabilityPrismaMigrationName(coreId: string, migrationId: string): string {
  CoreIdSchema.parse(coreId);
  CoreMigrationSchema.shape.id.parse(migrationId);
  if (!migrationId.startsWith(`${coreId}.`)) throw new Error("后置迁移未使用所属 Core 命名空间");
  return `post-capability.${coreId}.${migrationId}`;
}

// 加上目录分隔点比较，保持与最终 Prisma 目录一致，例如 example-tickets 在 example 之前。
function compareMigrationOwner(left: string, right: string): number {
  const leftPrefix = left + ".", rightPrefix = right + ".";
  return leftPrefix < rightPrefix ? -1 : leftPrefix > rightPrefix ? 1 : 0;
}

export function createCoreMigrationDeployment(input: {
  lock: CoreDeploymentLock;
  platform: readonly { name: string; sql: Uint8Array }[];
  cores: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;
  dataCapabilities?: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;
  /** Trusted host policy, never parsed from a Core package or deployment lock. */
  legacyApiRoutes?: Readonly<Record<string, readonly string[]>>;
}): ReadonlyMap<string, Uint8Array> {
  const lock = CoreDeploymentLockSchema.parse(input.lock), host = coreDeploymentHostVersions(lock);
  const capabilityIssues = checkPlatformDataCapabilities(lock);
  if (capabilityIssues.length) throw new Error(capabilityIssues.map(issue => `${issue.owner}:${issue.field} ${issue.message}`).join("\n"));
  const compatibility = checkCoreCombination(lock.cores.map(pin => pin.manifest), host);
  if (compatibility.issues.length) throw new Error(compatibility.issues.map(issue => `${issue.coreId}:${issue.field} ${issue.message}`).join("\n"));
  const files = new Map<string, Uint8Array>(), names = new Set<string>(), hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const put = (name: string, sql: Uint8Array) => {
    CorePackagePathSchema.parse(name);
    if (name.includes("/") || names.has(name)) throw new Error("Prisma迁移名称须唯一且不含目录层级");
    names.add(name); files.set(`migrations/${name}/migration.sql`, sql);
  };
  if (input.platform.length !== lock.platform.data.migrations.length) throw new Error("公共迁移源码和锁定链未完整对应");
  input.platform.forEach((migration, at) => {
    if (hash(migration.sql) !== lock.platform.data.migrations[at].sha256) throw new Error("公共迁移原文与部署锁摘要不一致");
    put(migration.name, migration.sql);
  });
  if (input.cores.size !== lock.cores.length) throw new Error("部署迁移只能包含锁定的Core集合");
  for (const pin of [...lock.cores].sort((a, b) => compareMigrationOwner(a.manifest.id, b.manifest.id))) {
    const source = input.cores.get(pin.manifest.id);
    if (!source) throw new Error(`所选Core缺少已核定包：${pin.manifest.id}`);
    const inspected = inspectCorePackageFiles(source, host,
      input.legacyApiRoutes && Object.hasOwn(input.legacyApiRoutes, pin.manifest.id) ? input.legacyApiRoutes[pin.manifest.id] : []);
    if (!inspected.ok || !inspected.manifest || !isDeepStrictEqual(inspected.manifest, pin.manifest)
      || !matchesInstalledCoreArchive(source, pin.sha256))
      throw new Error(`所选Core清单/包文件与部署锁不一致：${pin.manifest.id}`);
    for (const migration of pin.manifest.data.migrations) put(corePrismaMigrationName(pin.manifest.id, migration.id), source.get(migration.file)!);
  }
  if ((input.dataCapabilities?.size ?? 0) !== (lock.dataCapabilities?.length ?? 0)) throw new Error("能力迁移只能包含显式锁定的能力集合");
  const capabilities = [...(lock.dataCapabilities ?? [])].sort((a, b) => compareMigrationOwner(a.id, b.id));
  for (const release of capabilities) {
    const source = input.dataCapabilities?.get(release.id);
    if (!source) throw new Error(`所选能力缺少固定包：${release.id}`);
    requirePlatformDataCapabilityFiles(source, release);
    for (const migration of release.data.migrations)
      put(platformCapabilityPrismaMigrationName(release.id, migration.id), source.get(migration.file)!);
  }
  const declared = [...names];
  const ordered = [...declared].sort();
  if (ordered.some((name, index) => name !== declared[index])) throw new Error("Prisma按目录排序执行迁移，声明顺序与实际顺序不一致");
  files.set("schema.prisma", Buffer.from('datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n'));
  files.set("migrations/migration_lock.toml", Buffer.from('provider = "postgresql"\n'));
  files.set("core.deployment.lock.json", Buffer.from(JSON.stringify(lock, null, 2) + "\n"));
  return files;
}

/** Prepare exact Core-owned SQL after all locked base migrations, without changing any historical ledger name. */
export function createCorePhasedMigrationDeployment(input: Parameters<typeof createCoreMigrationDeployment>[0] & {
  postCapability: readonly { release: CorePostCapabilityMigration; sql: Uint8Array }[];
}) {
  const lock = CorePhasedMigrationLockSchema.parse({ lockVersion: 2, base: input.lock,
    postCapability: input.postCapability.map(entry => entry.release) });
  const files = new Map(createCoreMigrationDeployment({ ...input, lock: lock.base }));
  const coreData = new Map(lock.base.cores.map(({ manifest }) => [manifest.id, manifest.data]));
  const capabilityData = new Map((lock.base.dataCapabilities ?? []).map(release => [release.id, release]));
  const migrationsByCore = new Map<string, Set<string>>();
  const matches = (data: CoreDeploymentLock["platform"]["data"],
    version: string, requirement: z.infer<typeof migrationRequirement>) => isCoreVersionSupported(version, requirement.version)
      && data.migrations.some(entry => entry.id === requirement.migration.id && entry.sha256 === requirement.migration.sha256);
  let previous = [...files.keys()].filter(file => file.endsWith("/migration.sql")).at(-1) ?? "";
  const migrations = lock.postCapability.map((release, index) => {
    const { coreId, migration, prerequisites } = release;
    const core = coreData.get(coreId), capability = capabilityData.get(prerequisites.capability.id);
    if (!core || !capability || !matches(core, core.version, prerequisites.core)
      || !matches(capability.data, capability.version, prerequisites.capability))
      throw new Error(`后置迁移缺少已锁定的 Core 或能力前置：${migration.id}`);
    const usedFiles = migrationsByCore.get(coreId) ?? new Set(core.migrations.map(entry => entry.file));
    if (!migration.file.endsWith(".sql") || usedFiles.has(migration.file) || core.migrations.some(entry => entry.id === migration.id))
      throw new Error(`后置迁移不能替换历史迁移：${migration.id}`);
    const migrationName = corePostCapabilityPrismaMigrationName(coreId, migration.id);
    const file = `migrations/${migrationName}/migration.sql`, sql = input.postCapability[index].sql;
    if (file <= previous || files.has(file)) throw new Error(`后置迁移与 Prisma 目录实际顺序不一致：${migrationName}`);
    if (!(sql instanceof Uint8Array) || !sql.byteLength || sql.byteLength > 32 * 1024 * 1024
      || createHash("sha256").update(sql).digest("hex") !== migration.sha256)
      throw new Error(`后置迁移原文与锁定摘要不一致：${migration.id}`);
    files.set(file, Uint8Array.from(sql));
    usedFiles.add(migration.file);
    migrationsByCore.set(coreId, usedFiles);
    previous = file;
    return { owner: coreId, source: migration.source, originalPath: migration.file, id: migration.id, file,
      ledger: { table: "_prisma_migrations" as const, migrationName, checksum: migration.sha256 } };
  });
  files.set("core.deployment.lock.json", Buffer.from(JSON.stringify(lock, null, 2) + "\n"));
  return { lock, files, postCapability: migrations };
}

type MigrationSqlToken = { kind: "word" | "identifier" | "literal" | "symbol"; value: string };

/** 仅识别分目标准备所需的关系依赖，不替代 PostgreSQL DDL 或物理结构校验。
 * 注释与字符串不参与依赖判断；动态 SQL 的真实目标无法静态证明时拒绝拆分。 */
function migrationSqlStatements(bytes: Uint8Array): MigrationSqlToken[][] {
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (source.includes("\0")) throw new Error("分目标迁移不能包含空字节");
  const statements: MigrationSqlToken[][] = [], tokens: MigrationSqlToken[] = [];
  const add = (kind: MigrationSqlToken["kind"], value: string) => tokens.push({ kind, value });
  let at = 0;
  while (at < source.length) {
    const value = source[at];
    if (/\s/u.test(value)) { at++; continue; }
    if (source.startsWith("--", at)) {
      const end = source.indexOf("\n", at + 2); at = end < 0 ? source.length : end + 1; continue;
    }
    if (source.startsWith("/*", at)) {
      let depth = 1; at += 2;
      while (at < source.length && depth) {
        if (source.startsWith("/*", at)) { depth++; at += 2; }
        else if (source.startsWith("*/", at)) { depth--; at += 2; }
        else at++;
      }
      if (depth) throw new Error("分目标迁移注释未闭合");
      continue;
    }
    if (value === '"' || value === "'") {
      const quote = value, escaped = quote === "'" && /(?:^|[^\w])E$/iu.test(source.slice(Math.max(0, at - 2), at));
      let body = "", closed = false; at++;
      while (at < source.length) {
        if (source[at] === quote) {
          if (source[at + 1] === quote) { body += quote; at += 2; }
          else { at++; closed = true; break; }
        } else if (escaped && source[at] === "\\") { body += source.slice(at, at + 2); at += 2; }
        else body += source[at++];
      }
      if (!closed) throw new Error("分目标迁移字符串或标识符未闭合");
      add(quote === '"' ? "identifier" : "literal", body); continue;
    }
    if (value === "$" && /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/u.test(source.slice(at))) {
      const delimiter = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/u.exec(source.slice(at))![0];
      const end = source.indexOf(delimiter, at + delimiter.length);
      if (end < 0) throw new Error("分目标迁移 dollar 字符串未闭合");
      add("literal", ""); at = end + delimiter.length; continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_$]*/u.exec(source.slice(at));
    if (word) { add("word", word[0]); at += word[0].length; continue; }
    if (value === ";") { if (tokens.length) statements.push(tokens.splice(0)); at++; continue; }
    add("symbol", value); at++;
  }
  if (tokens.length) statements.push(tokens);
  return statements;
}

function assertMigrationTargetDependencies(scripts: readonly { target: CoreDataTarget; sql: Uint8Array }[]): void {
  const keyword = (token: MigrationSqlToken | undefined, word: string) => token?.kind === "word" && token.value.toUpperCase() === word;
  const relation = (tokens: readonly MigrationSqlToken[], index: number): string => {
    if (keyword(tokens[index], "ONLY")) index++;
    if (keyword(tokens[index], "IF")) {
      index++;
      if (keyword(tokens[index], "NOT")) index++;
      if (!keyword(tokens[index], "EXISTS")) throw new Error("分目标迁移关系声明无法核定");
      index++;
    }
    const token = tokens[index];
    if (!token || !["word", "identifier"].includes(token.kind) || !token.value)
      throw new Error("分目标迁移关系名称无法核定");
    if (tokens[index + 1]?.value === ".") throw new Error("分目标迁移不能固定关系 schema 或引用另一 schema");
    return token.kind === "identifier" ? token.value : token.value.toLowerCase();
  };
  const tableAt = (tokens: readonly MigrationSqlToken[], create: boolean) => {
    if (!keyword(tokens[0], create ? "CREATE" : "ALTER")) return;
    let index = 1;
    if (create && keyword(tokens[index], "UNLOGGED")) index++;
    if (!keyword(tokens[index], "TABLE")) return;
    return index + 1;
  };
  const statements = scripts.flatMap(script => migrationSqlStatements(script.sql).map(tokens => ({ target: script.target, tokens })));
  const tables = new Map<CoreDataTarget, Set<string>>();
  for (const { target, tokens } of statements) {
    if (keyword(tokens[0], "DO") || tokens.some(token => keyword(token, "EXECUTE"))
      || keyword(tokens[0], "CREATE") && tokens.some(token => keyword(token, "FUNCTION") || keyword(token, "PROCEDURE")))
      throw new Error("动态迁移依赖无法静态核定，不能准备分目标部署");
    const index = tableAt(tokens, true);
    if (index === undefined) continue;
    const own = tables.get(target) ?? new Set<string>();
    own.add(relation(tokens, index)); tables.set(target, own);
  }
  const requireLocal = (target: CoreDataTarget, name: string) => {
    if (tables.get(target)?.has(name)) return;
    const other = [...tables].find(([owner, names]) => owner !== target && names.has(name));
    throw new Error(other ? `迁移关系依赖跨数据目标：${target} -> ${other[0]} / ${name}`
      : `迁移关系缺少同目标原建表材料：${target} / ${name}`);
  };
  for (const { target, tokens } of statements) {
    const altered = tableAt(tokens, false);
    if (altered !== undefined) requireLocal(target, relation(tokens, altered));
    for (let index = 0; index < tokens.length; index++) {
      if (keyword(tokens[index], "REFERENCES")) requireLocal(target, relation(tokens, index + 1));
    }
    if (keyword(tokens[0], "CREATE") && (keyword(tokens[1], "INDEX")
      || keyword(tokens[1], "UNIQUE") && keyword(tokens[2], "INDEX"))) {
      const on = tokens.findIndex(token => keyword(token, "ON"));
      if (on < 0) throw new Error("分目标迁移索引所属表无法核定");
      requireLocal(target, relation(tokens, on + 1));
    }
  }
}

/** 按可信宿主的显式目标准备同一锁定链。公共能力始终留在平台；不生成 Client 或执行迁移。
 * 先复用原完整包/SQL 核验，再分束，迁移 ID、账名和 SQL 字节均不因目标改变。 */
export function createCoreMigrationDeploymentByTarget(input: Parameters<typeof createCoreMigrationDeployment>[0] & {
  coreTargets: ReadonlyMap<string, CoreDataTarget>;
  postCapability?: readonly { release: CorePostCapabilityMigration; sql: Uint8Array }[];
}): ReadonlyMap<CoreDataTarget, CoreMigrationTargetDeployment> {
  const lock = CoreDeploymentLockSchema.parse(input.lock), targets = resolveCoreDataTargets(lock, input.coreTargets);
  const prepared = input.postCapability === undefined ? createCoreMigrationDeployment(input)
    : createCorePhasedMigrationDeployment({ ...input, postCapability: input.postCapability }).files;
  type Migration = CoreMigrationTargetDeployment["migrations"][number];
  const migrations = new Map<string, { target: CoreDataTarget; entry: Migration }>();
  const add = (target: CoreDataTarget, owner: Migration["owner"], id: string, migrationName: string, sha256: string) => {
    if (migrations.has(migrationName)) throw new Error("数据目标不能重复登记迁移");
    migrations.set(migrationName, { target, entry: { owner, id, migrationName, sha256 } });
  };
  lock.platform.data.migrations.forEach((migration, index) => add("platform", "platform", migration.id, input.platform[index].name, migration.sha256));
  for (const { manifest } of lock.cores) for (const migration of manifest.data.migrations)
    add(targets.get(manifest.id)!, `core:${manifest.id}`, migration.id, corePrismaMigrationName(manifest.id, migration.id), migration.sha256);
  for (const capability of lock.dataCapabilities ?? []) {
    if (capability.prerequisites.cores.some(core => targets.get(core.coreId) !== "platform"))
      throw new Error(`平台能力材料依赖独立 Core 数据目标：${capability.id}`);
    for (const migration of capability.data.migrations)
      add("platform", `platform-capability:${capability.id}`, migration.id,
        platformCapabilityPrismaMigrationName(capability.id, migration.id), migration.sha256);
  }
  for (const { release } of input.postCapability ?? []) {
    const target = targets.get(release.coreId)!;
    if (target !== "platform") throw new Error(`后置材料的 Core 与平台能力不在同一数据目标：${release.coreId}`);
    add(target, `core:${release.coreId}`, release.migration.id,
      corePostCapabilityPrismaMigrationName(release.coreId, release.migration.id), release.migration.sha256);
  }
  const bundles = new Map<CoreDataTarget, { target: CoreDataTarget; files: Map<string, Uint8Array>; migrations: Migration[] }>();
  const bundle = (target: CoreDataTarget) => {
    let selected = bundles.get(target);
    if (!selected) { selected = { target, files: new Map(), migrations: [] }; bundles.set(target, selected); }
    return selected;
  };
  bundle("platform");
  for (const { manifest } of [...lock.cores].sort((a, b) => compareMigrationOwner(a.manifest.id, b.manifest.id))) bundle(targets.get(manifest.id)!);
  const scripts: { target: CoreDataTarget; sql: Uint8Array }[] = [];
  for (const [file, original] of prepared) {
    const match = /^migrations\/([^/]+)\/migration\.sql$/u.exec(file);
    if (!match) {
      for (const selected of bundles.values()) selected.files.set(file, Uint8Array.from(original));
      continue;
    }
    const selected = migrations.get(match[1]);
    if (!selected) throw new Error("目标迁移束包含未登记迁移");
    const sql = Uint8Array.from(original);
    if (createHash("sha256").update(sql).digest("hex") !== selected.entry.sha256) throw new Error("目标迁移束原 SQL 字节已变化");
    bundle(selected.target).files.set(file, sql); bundle(selected.target).migrations.push(selected.entry);
    scripts.push({ target: selected.target, sql });
  }
  if (scripts.length !== migrations.size) throw new Error("数据目标迁移链不完整");
  if (bundles.size > 1) assertMigrationTargetDependencies(scripts);
  return bundles;
}

/** 独占创建候选路径，最后写锁。失败时只清理仍属本次且内容未被接手的文件和空目录。 */
export function writeCoreMigrationDeployment(directory: string, files: ReadonlyMap<string, Uint8Array>): void {
  if (!isAbsolute(directory)) throw new Error("部署目标须为绝对路径");
  const target = resolve(directory), lockFile = "core.deployment.lock.json", lock = files.get(lockFile);
  if (!lock) throw new Error("部署候选缺少锁");
  const planned = [...files].filter(([file]) => file !== lockFile).concat([[lockFile, lock]]).map(([file, bytes]) => {
    CorePackagePathSchema.parse(file);
    const destination = resolve(target, file), part = relative(target, destination);
    if (!part || part === ".." || part.startsWith(".." + sep) || isAbsolute(part))
      throw new Error("部署文件越出本次候选目录");
    return { destination, bytes };
  });
  const directories = new Map<string, Stats>();
  const written: (typeof planned[number] & { identity: Stats })[] = [];
  const sameIdentity = (left: Stats, right: Stats) =>
    left.dev === right.dev && left.ino === right.ino && left.birthtimeMs === right.birthtimeMs;
  const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

  function verifyDirectories(directory: string): void {
    const parent = dirname(directory);
    if (parent !== directory) verifyDirectories(parent);
    const stat = lstatSync(directory), owned = directories.get(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (owned && !sameIdentity(stat, owned)))
      throw new Error("部署路径不是原普通目录，停止处理该路径");
  }
  function createDirectory(directory: string): void {
    verifyDirectories(dirname(directory));
    mkdirSync(directory);
    let stat: Stats;
    try { stat = lstatSync(directory); }
    catch (error) { throw new Error("无法确认刚创建的候选目录归属，保留该路径", { cause: error }); }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("新候选路径已变化，保留该路径");
    directories.set(directory, stat);
  }
  function ensureDirectory(directory: string): void {
    if (directories.has(directory)) { verifyDirectories(directory); return; }
    ensureDirectory(dirname(directory));
    createDirectory(directory);
  }

  try { createDirectory(target); }
  catch (error) {
    if (errorCode(error) === "EEXIST") throw new Error("部署目标已存在，不覆盖当前组合或用户配置", { cause: error });
    throw error;
  }
  try {
    for (const entry of planned) {
      ensureDirectory(dirname(entry.destination));
      const descriptor = openSync(entry.destination, "wx");
      try {
        written.push({ ...entry, identity: fstatSync(descriptor) });
        writeFileSync(descriptor, entry.bytes);
      } finally { closeSync(descriptor); }
    }
  } catch (failure) {
    const cleanupErrors: unknown[] = [];
    function attempt(action: () => void): void {
      try { action(); }
      catch (error) { if (errorCode(error) !== "ENOENT") cleanupErrors.push(error); }
    }
    for (const { destination, identity, bytes } of written.reverse()) attempt(() => {
      verifyDirectories(dirname(destination));
      const current = lstatSync(destination);
      // 写入可能只落了前半段。经其他写入者换掉或改写的内容不能视为本次输出。
      if (!current.isFile() || current.isSymbolicLink() || !sameIdentity(current, identity) || current.size > bytes.length
        || !readFileSync(destination).equals(bytes.subarray(0, current.size)))
        throw new Error("候选文件身份或内容发生变化");
      unlinkSync(destination);
    });
    for (const directory of [...directories.keys()].reverse()) attempt(() => {
      verifyDirectories(directory);
      rmdirSync(directory);
    });
    if (cleanupErrors.length)
      throw new AggregateError([failure, ...cleanupErrors], "部署准备失败，保留无法确认的候选内容");
    throw failure;
  }
}

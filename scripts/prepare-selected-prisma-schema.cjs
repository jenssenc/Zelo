"use strict";
/** 纯 schema 准备入口，不依赖活动工作区的业务 dist 或任何生成 Client。
 * 只加载原包的纯出口或转译白名单中的原组合器；AI 材料仍经原固定摘要校验。
 * 不读环境文件，不调用 Prisma CLI/引擎，不生成 Client、迁移账或部署收据。
 * node scripts/prepare-selected-prisma-schema.cjs --mode platform|rental|rental-ai|rental-ai-public
 *   --output <对应宿主根下尚不存在的直接子目录绝对路径> [--deps <node_modules>]
 * 存量 v3 的隔离 schema 和输入记录只取 --previous-lock 所选原包与 --source-commit 固定的 AI 源码。
 */
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");

const root = path.resolve(__dirname, "..");
const modes = ["platform", "rental", "rental-ai", "rental-ai-public"];
const activationSourceFile = "activation-client-source.json";
const prismaDependencies = path.join(root, "node_modules");
const publicSchemaPath = "apps/platform-api/prisma/schema.prisma";
const rentalSchemaPath = "packages/rental-core/prisma/schema.prisma";
const rentalComposer = "packages/rental-core/src/prisma-schema.ts";
const rentalRelations = "packages/rental-core/src/prisma-public-relations.ts";
const sources = new Set([
  "packages/core-contracts/src/prisma.ts",
  "packages/core-contracts/src/manifest.ts",
  "packages/core-contracts/src/version.ts",
  rentalComposer,
  rentalRelations,
  "packages/ai-native-data/src/data.ts",
  "packages/ai-native-data/src/artifacts.ts",
  "packages/ai-native-data/src/prisma-schema.ts",
  "packages/ai-native-data/src/prisma-relations.ts",
  "packages/rental-legacy-ai-data/src/data.ts",
  "packages/rental-legacy-ai-data/src/artifacts.ts",
  "packages/rental-legacy-ai-data/src/prisma-schema.ts",
  "packages/rental-legacy-ai-data/src/prisma-relations.ts",
  "packages/ai-native-data/src/public-data.ts",
  "apps/rental-api/src/ai-data-schema.ts",
]);
const slash = value => value.split(path.sep).join("/");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

function statIfPresent(file) {
  try { return fs.lstatSync(file); }
  catch (error) { if (error.code === "ENOENT") return undefined; throw error; }
}

/** Check every existing ancestor, including a dangling link and a junction.
 * Missing directories are only permitted when checking the future Client path. */
function plainDirectories(directory, allowMissing = false) {
  for (let current = directory; ; current = path.dirname(current)) {
    const stat = statIfPresent(current);
    if (!stat ? !allowMissing : stat.isSymbolicLink() || !stat.isDirectory())
      throw new Error("路径必须经过普通目录，禁止链接或缺失的宿主目录");
    if (path.dirname(current) === current) break;
  }
}

function readOriginal(relative) {
  const file = path.resolve(root, relative), within = path.relative(root, file);
  if (within.startsWith(".." + path.sep) || within === ".." || path.isAbsolute(within))
    throw new Error("原材料路径越出本源码树");
  plainDirectories(path.dirname(file));
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * 1024 * 1024)
    throw new Error("原材料须为有界的普通文件");
  return fs.readFileSync(file);
}

function schemaLoader(dependencyDirectory, { read = readOriginal, compiled = new Map() } = {}) {
  const deps = path.resolve(dependencyDirectory);
  const lock = JSON.parse(read("package-lock.json").toString("utf8"));
  const dependencies = new Map();
  const dependency = name => {
    if (!['typescript', 'zod'].includes(name)) throw new Error("未允许的 schema 外部依赖");
    if (dependencies.has(name)) return dependencies.get(name);
    const home = path.join(deps, name);
    if (compiled.size) plainDirectories(home);
    const installed = JSON.parse(fs.readFileSync(path.join(home, "package.json"), "utf8"));
    const expected = lock.packages?.["node_modules/" + name]?.version;
    if (!expected || installed.version !== expected)
      throw new Error(`${name} 与本树锁定版本不一致；请先按原锁准备依赖`);
    // Absolute package resolution never falls back to a parent tree or business dist.
    const loaded = require(home);
    dependencies.set(name, loaded);
    return loaded;
  };
  const ts = dependency("typescript"), modules = new Map();
  function load(relative) {
    if (!sources.has(relative)) throw new Error(`schema 源码不在白名单：${relative}`);
    if (modules.has(relative)) return modules.get(relative).exports;
    let body = compiled.get(relative)?.toString("utf8");
    if (body === undefined) {
      const emitted = ts.transpileModule(read(relative).toString("utf8"), { fileName: relative, reportDiagnostics: true,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
          esModuleInterop: true, sourceMap: false, declaration: false } });
      if (emitted.diagnostics?.some(item => item.category === ts.DiagnosticCategory.Error))
        throw new Error(`schema 纯源码转译失败：${relative}`);
      body = emitted.outputText;
    }
    const module = { exports: {} };
    modules.set(relative, module);
    const requireSource = name => {
      if (name === "node:crypto") return { createHash };
      if (name === "node:util") return { isDeepStrictEqual };
      if (name === "zod") return dependency(name);
      if (name === "@rental-os/core-contracts/prisma") return load("packages/core-contracts/src/prisma.ts");
      if (name === "@rental-os/rental-core/prisma-schema") return load(rentalComposer);
      if (name === "@rental-os/public-ai-data/public-data") return load("packages/ai-native-data/src/public-data.ts");
      if (name === "@rental-os/core-contracts") {
        // This formal named export is owned by manifest.ts. Loading the unrelated
        // root barrel would expand a first-build schema bootstrap into HTTP/build dependencies.
        return { CoreDataContractSchema: load("packages/core-contracts/src/manifest.ts").CoreDataContractSchema };
      }
      if (name.startsWith(".")) {
        const resolved = path.resolve(root, path.dirname(relative), name.replace(/\.js$/u, "") + ".ts");
        return load(slash(path.relative(root, resolved)));
      }
      throw new Error(`schema 引用未允许的运行依赖：${name}`);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", body)(
      requireSource, module, module.exports, path.resolve(root, relative), path.resolve(root, path.dirname(relative)));
    return module.exports;
  }
  return load;
}

function compose(mode, dependencyDirectory, fixedPublicData, selected) {
  if (!modes.includes(mode)) throw new Error("须明确选择 platform、rental、rental-ai 或 rental-ai-public");
  if (fixedPublicData !== undefined && (mode !== "rental-ai-public" || !(fixedPublicData.files instanceof Map)))
    throw new Error("只有公共 AI schema 可选择固定数据资产");
  const read = selected?.read ?? readOriginal;
  const publicSchema = read(publicSchemaPath).toString("utf8");
  if (mode === "platform") return publicSchema;
  const load = schemaLoader(dependencyDirectory, selected);
  const rental = read(rentalSchemaPath).toString("utf8");
  const base = load(rentalComposer).composeRentalPrismaSchema(publicSchema, rental);
  if (mode === "rental") return base;
  if (mode === "rental-ai-public") {
    const data = load("packages/ai-native-data/src/public-data.ts");
    const extension = load("apps/rental-api/src/ai-data-schema.ts");
    const readAssets = (directory, prefix, assets, fixed) => new Map(assets.map(({ file }) => {
      if (!file.startsWith(prefix) || file.split("/").some(part => !part || part === "." || part === "..")
        || /[\\:\u0000]/u.test(file)) throw new Error("公共 AI 原材料路径不合法");
      return [file, fixed ? fixed.get(file) : read(directory + "/" + file)];
    }));
    const selected = fixedPublicData ? data.publicAiDataFiles(fixedPublicData.version) : data.PUBLIC_AI_DATA_FILES;
    return extension.composeRentalPublicAiPrismaSchema(publicSchema,
      data.createPublicAiDataContribution(readAssets("packages/ai-native-data", "prisma-public/", selected, fixedPublicData?.files), fixedPublicData?.version), rental,
      extension.readRentalAiDataExtension(readAssets("apps/rental-api", "prisma/ai-extension/", extension.RENTAL_AI_EXTENSION_FILES)));
  }
  // 同仓已将 mixed 原数据独立迁名；历史独立源码仍沿原路径。已存在的新路径损坏时不回退，
  // 两条路径都只读取原 data/artifacts 与固定摘要，不将公共 AI 贡献当作旧库数据。
  const legacyDirectory = statIfPresent(path.join(root, "packages/rental-legacy-ai-data"))
    ? "packages/rental-legacy-ai-data" : "packages/ai-native-data";
  const data = load(legacyDirectory + "/src/data.ts");
  const files = new Map(data.AI_NATIVE_DATA_FILES.map(item => {
    if (!item.file.startsWith("prisma/") || item.file.split("/").some(part => !part || part === "." || part === "..")
      || /[\\:\u0000]/u.test(item.file)) throw new Error("AI 数据材料路径不合法");
    return [item.file, readOriginal(legacyDirectory + "/" + item.file)];
  }));
  const contribution = data.createAiNativeDataContribution(files);
  return load(legacyDirectory + "/src/prisma-schema.ts").composeAiNativePrismaSchema(base, contribution);
}

/** Client 准备与候选编译前的早期核对都使用同一原纯组合器。 */
function composeFixedActivationSchema({ platformFiles, corePackages, sourceFiles }, dependencies = prismaDependencies) {
  const { workspaceExport } = require("./package-rental-host.cjs");
  const { files: rentalFiles } = corePackages.find(({ pin }) => pin.manifest.id === "rental");
  const get = (files, file) => {
    const bytes = files.get(file);
    if (!bytes?.byteLength) throw new Error("固定 schema 缺少原材料：" + file);
    return Buffer.from(bytes);
  };
  const metadata = JSON.parse(get(rentalFiles, "package.json"));
  if (metadata.name !== "@rental-os/rental-core"
    || workspaceExport(metadata, "@rental-os/rental-core/prisma-schema") !== "dist/prisma-schema.js")
    throw new Error("所选 Rental 原包缺少正式纯 schema 出口");
  const compiled = new Map([[rentalComposer, get(rentalFiles, "dist/prisma-schema.js")],
    [rentalRelations, get(rentalFiles, "dist/prisma-public-relations.js")]]);
  const read = file => {
    if (file === rentalSchemaPath) return get(rentalFiles, "prisma/schema.prisma");
    if (file === publicSchemaPath || file.startsWith("packages/core-contracts/")) return get(platformFiles, file);
    return get(sourceFiles, slash(path.resolve(root, file)));
  };
  return compose("rental-ai-public", dependencies, undefined, { read, compiled });
}

async function composeActivationSchema(options, dependencies) {
  const { readOrdinary } = require("./package-rental-host.cjs");
  const { selectActivationInputs, readActivationArchives, fixedHostSources, requireFixedHostExports,
    requireActivationPredecessorDependencies } = require("./rental-host-activation.cjs");
  const inputs = selectActivationInputs(options);
  const { sourceFiles, npmLockBytes, npmLock } = fixedHostSources(options.sourceCommit, ["packages/ai-native-data/src/public-data.ts",
    "packages/ai-native-data/prisma-public", "apps/rental-api/package.json", "apps/rental-api/src/ai-data-schema.ts", "apps/rental-api/prisma/ai-extension"]);
  requireActivationPredecessorDependencies(inputs, npmLock);
  const { platformFiles, corePackages } = await readActivationArchives(options, inputs);
  requireFixedHostExports(directory => {
    const file = `${directory}/package.json`;
    const bytes = directory === "apps/rental-api" ? sourceFiles.get(slash(path.resolve(root, file))) : platformFiles.get(file);
    if (!bytes?.byteLength) throw new Error("固定 schema 缺少宿主包声明：" + file);
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  }, true);
  const schema = composeFixedActivationSchema({ platformFiles, corePackages, sourceFiles }, dependencies);
  if (!inputs.previousBytes.equals(readOrdinary(options.previousLock, 8 * 1024 * 1024)))
    throw new Error("schema 准备期间原 v1 锁已变化");
  inputs.installedReceipt?.requireUnchanged();
  return { schema, activationSource: describeActivationClientSource(options.sourceCommit, inputs.previous, inputs.previousBytes, npmLockBytes, schema,
    inputs.installedReceipt?.contextDigest) };
}

/** 记录隔离 schema 的输入身份。该记录不证明 Client 已生成或 v3 已就绪。 */
function describeActivationClientSource(sourceCommit, previous, previousBytes, npmLockBytes, schema, previousContextSha256) {
  if (!/^[a-f0-9]{40}$/u.test(sourceCommit ?? "")) throw new Error("隔离 Client 须配对同一次固定源码提交");
  if (previousContextSha256 !== undefined && (typeof previousContextSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(previousContextSha256)))
    throw new Error("隔离 Client 的普通前任上下文摘要无效");
  return { format: "zelo-activation-client-source-1", sourceCommit, previousLockSha256: sha256(previousBytes),
    ...(previousContextSha256 !== undefined ? { previousContextSha256 } : {}),
    platformSha256: previous.platform.sha256, cores: previous.cores.map(({ manifest, sha256 }) => ({ coreId: manifest.id, sha256 })),
    npmLockSha256: sha256(npmLockBytes), schemaSha256: sha256(schema) };
}

function readPreparedActivationClientSource(declarationFile, expected) {
  const relative = typeof declarationFile === "string" && path.isAbsolute(declarationFile)
    ? slash(path.relative(root, declarationFile)) : "";
  const selected = /^output\/development\/(public-ai-client-[a-z0-9][a-z0-9-]{0,62})\/generated\/client\/index\.d\.ts$/u.exec(relative);
  if (!selected) throw new Error("v3 须选用 --candidate-client 准备的隔离 Rental Client；不能使用普通宿主 Client");
  const directory = path.join(root, "output/development", selected[1], "schema");
  const { readOrdinary } = require("./package-rental-host.cjs");
  let recorded, schema;
  try {
    recorded = JSON.parse(readOrdinary(path.join(directory, activationSourceFile), 1024 * 1024));
    schema = readOrdinary(path.join(directory, "schema.prisma"));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("缺少隔离 Client 的输入记录或 schema；请用新名称重新准备隔离 schema");
    throw error;
  }
  if (!isDeepStrictEqual(recorded, expected) || sha256(schema) !== expected.schemaSha256)
    throw new Error("隔离 Client 的原锁、前任上下文、底座、Core、固定源码、npm 锁或 schema 已变化；请重新准备隔离 Client");
  return recorded;
}

function sameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.birthtimeMs === right.birthtimeMs;
}

async function prepareSelectedPrismaSchema({ mode, output, candidateClient, dependencies = prismaDependencies, activation }) {
  if (!modes.includes(mode)) throw new Error("须明确选择 platform、rental、rental-ai 或 rental-ai-public");
  const isolated = candidateClient !== undefined;
  if (isolated ? output !== undefined || mode !== "rental-ai-public" || !/^[a-z0-9][a-z0-9-]{0,62}$/u.test(candidateClient)
    : typeof output !== "string" || !path.isAbsolute(output))
    throw new Error("须指定宿主下新目录绝对路径，或以 --candidate-client 为 rental-ai-public 选择新隔离目录");
  if (isolated ? !activation || !path.isAbsolute(activation.previousLock ?? "") || !/\.json$/iu.test(activation.previousLock)
    || !/^[a-f0-9]{40}$/u.test(activation.sourceCommit ?? "") || path.relative(prismaDependencies, dependencies) !== ""
    || activation.platformArchive !== undefined && (!path.isAbsolute(activation.platformArchive) || !/\.tgz$/iu.test(activation.platformArchive))
    : activation !== undefined)
    throw new Error("隔离 Client 须同时指定原 --previous-lock、完整 --source-commit 并使用本工作区固定依赖");
  const host = isolated ? path.join(root, "output/development", `public-ai-client-${candidateClient}`)
    : path.resolve(root, "apps", mode === "platform" ? "platform-api" : "rental-api");
  const target = isolated ? path.join(host, "schema") : path.resolve(output), name = path.basename(target);
  // Keeping the original ../generated/client bytes fixes both schema determinism
  // and the consuming host's Client location, irrespective of the chosen leaf name.
  if (path.dirname(target) !== host || /[<>:"|?*\u0000-\u001f]/u.test(name) || /[. ]$/u.test(name))
    throw new Error("--output 须为对应宿主根下的新直接子目录");
  plainDirectories(host, isolated);
  const clientOutput = path.resolve(host, "generated/client");
  plainDirectories(clientOutput, true);
  if (statIfPresent(isolated ? host : target)) throw new Error("目标目录已存在；不覆盖当前 schema 或用户内容");
  const fixed = isolated ? await composeActivationSchema(activation, dependencies) : undefined;
  const schema = fixed?.schema ?? compose(mode, dependencies);
  const generators = [...schema.matchAll(/^generator\s+\w+\s*\{([\s\S]*?)^\}/gm)];
  if (generators.length !== 1) throw new Error("所选 schema 须有唯一客户端生成器");
  const body = generators[0][1].replace(/^\s*\/\/.*$/gm, "");
  if ([...body.matchAll(/^\s*provider\s*=/gm)].length !== 1
    || !/^\s*provider\s*=\s*"prisma-client-js"\s*$/m.test(body)
    || [...body.matchAll(/^\s*output\s*=/gm)].length !== 1
    || !/^\s*output\s*=\s*"\.\.\/generated\/client"\s*$/m.test(body)
    || path.resolve(target, "../generated/client") !== clientOutput)
    throw new Error("生成器须保持原 prisma-client-js 及本宿主 ../generated/client");
  const bytes = Buffer.from(schema), destination = path.join(target, "schema.prisma");
  const sourceRecord = path.join(target, activationSourceFile);
  const materials = new Map([[destination, bytes]]), owned = new Map();
  if (fixed) materials.set(sourceRecord, Buffer.from(JSON.stringify(fixed.activationSource, null, 2) + "\n"));
  let hostIdentity, directoryIdentity, descriptor, completed = false;
  try {
    if (isolated) {
      for (const directory of [path.join(root, "output"), path.join(root, "output/development")]) {
        plainDirectories(path.dirname(directory));
        if (!statIfPresent(directory)) fs.mkdirSync(directory);
        plainDirectories(directory);
      }
      fs.mkdirSync(host);
      hostIdentity = fs.lstatSync(host);
    }
    plainDirectories(host);
    plainDirectories(clientOutput, true);
    fs.mkdirSync(target);
    directoryIdentity = fs.lstatSync(target);
    if (directoryIdentity.isSymbolicLink() || !directoryIdentity.isDirectory())
      throw new Error("本次 schema 输出须为普通目录");
    for (const [file, contents] of materials) {
      descriptor = fs.openSync(file, "wx");
      owned.set(file, fs.fstatSync(descriptor));
      fs.writeFileSync(descriptor, contents);
      fs.closeSync(descriptor); descriptor = undefined;
    }
    plainDirectories(target);
    if (!sameFile(directoryIdentity, fs.lstatSync(target)) || [...owned].some(([file, original]) => {
      const current = fs.lstatSync(file);
      const contents = materials.get(file);
      return !current.isFile() || current.isSymbolicLink() || !sameFile(original, current) || current.size !== contents.length
        || !readOriginal(slash(path.relative(root, file))).equals(contents);
    }))
      throw new Error("本次 schema 输出身份发生变化");
    completed = true;
    return { status: "schema-prepared", deployment: "not-evaluated", mode,
      directory: target, schema: destination, schemaSha256: sha256(bytes), clientOutput, clientGenerated: false,
      ...(fixed ? { activationSource: fixed.activationSource, activationSourceFile: sourceRecord } : {}) };
  } finally {
    try { if (descriptor !== undefined) fs.closeSync(descriptor); }
    finally {
      if (directoryIdentity && !completed) {
        plainDirectories(target);
        if (!sameFile(directoryIdentity, fs.lstatSync(target))) throw new Error("候选目录身份变化，停止清理");
        for (const [file, identity] of owned) {
          const current = statIfPresent(file);
          if (!current) continue;
          if (!current.isFile() || current.isSymbolicLink() || !sameFile(identity, current))
            throw new Error("候选文件身份变化，停止清理");
          fs.unlinkSync(file);
        }
        // Non-recursive: never remove another writer's newly added files.
        fs.rmdirSync(target);
      }
      if (hostIdentity && !completed) {
        plainDirectories(host);
        if (!sameFile(hostIdentity, fs.lstatSync(host))) throw new Error("隔离目录身份变化，停止清理");
        fs.rmdirSync(host);
      }
    }
  }
}

const usage = "用法：--mode platform|rental|rental-ai|rental-ai-public --output <新目录绝对路径> [--deps <node_modules>]，或\n"
  + "--mode rental-ai-public --candidate-client <名称> --previous-lock <绝对 JSON> --source-commit <完整 SHA> "
  + "[--platform-archive <绝对 TGZ>] [--previous-core-archive <Core-ID=绝对 TGZ> ...]";
async function main(args) {
  if (args.length === 1 && args[0] === "--help") { console.log(usage); return; }
  const values = new Map();
  const previousCoreArchives = [];
  for (let index = 0; index < args.length; index += 2) {
    const option = args[index], value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(usage);
    if (option === "--previous-core-archive") { previousCoreArchives.push(value); continue; }
    if (!["--mode", "--output", "--candidate-client", "--deps", "--previous-lock", "--source-commit", "--platform-archive"].includes(option)
      || values.has(option)) throw new Error(usage);
    values.set(option, value);
  }
  const previousLock = values.get("--previous-lock"), sourceCommit = values.get("--source-commit"), platformArchive = values.get("--platform-archive");
  return prepareSelectedPrismaSchema({ mode: values.get("--mode"), output: values.get("--output"), candidateClient: values.get("--candidate-client"),
    dependencies: values.get("--deps"), activation: previousLock || sourceCommit || platformArchive || previousCoreArchives.length
      ? { previousLock, sourceCommit, platformArchive, previousCoreArchives } : undefined });
}

module.exports = { prepareSelectedPrismaSchema, compose, composeFixedActivationSchema, describeActivationClientSource,
  readPreparedActivationClientSource, main };
if (require.main === module) {
  main(process.argv.slice(2)).then(result => { if (result) process.stdout.write(JSON.stringify(result) + "\n"); })
    .catch(error => { process.stderr.write((error instanceof Error ? error.message : "schema 准备失败") + "\n"); process.exitCode = 1; });
}

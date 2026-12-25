"use strict";
/** 使用实际编译产物；测试包仅是格式夹具，不模拟已接通的业务宿主或授权。 */
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const ts = require("typescript");
const packageRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(packageRoot, "../..");
const taskRoot = path.join(repoRoot, "output/.tmp/core-contracts");
const dist = path.join(taskRoot, "dist");
const fixtureRoot = path.join(taskRoot, "fixtures");
const inside = (parent, child) => {
  const rel = path.relative(parent, child);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
let created = false;
let CoreManifestSchema, CorePackagePathSchema, CoreVersionRangeSchema, coreObjectKey,
  checkCoreCombination, inspectCorePackage;
before(() => {
  assert.equal(fs.existsSync(taskRoot), false, "已有临时目录须先核对归属，不能覆盖");
  let ancestor = path.dirname(taskRoot);
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const realRoot = fs.realpathSync(repoRoot), realAncestor = fs.realpathSync(ancestor);
  assert.ok(realAncestor === realRoot || inside(realRoot, realAncestor));
  fs.mkdirSync(taskRoot, { recursive: true });
  created = true;
  const config = ts.readConfigFile(path.join(packageRoot, "tsconfig.json"), ts.sys.readFile);
  assert.equal(config.error, undefined);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageRoot);
  const program = ts.createProgram(parsed.fileNames, {
    ...parsed.options, outDir: dist, incremental: false, baseUrl: packageRoot,
    paths: { zod: [path.dirname(require.resolve("zod/package.json"))], typescript: [path.dirname(require.resolve("typescript/package.json"))] },
    typeRoots: [path.resolve(path.dirname(require.resolve("@types/node/package.json")), "..")]
  });
  const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
  assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: f => f, getCurrentDirectory: () => repoRoot, getNewLine: () => "\n"
  }));
  const reverseImports = program.getSourceFiles().filter(file => {
    const name = path.resolve(file.fileName);
    return inside(repoRoot, name) && !inside(packageRoot, name) && !name.includes(`${path.sep}node_modules${path.sep}`);
  });
  assert.deepEqual(reverseImports.map(file => file.fileName), [], "合同包不能反向加载宿主或行业源码");
  assert.equal(program.emit().emitSkipped, false);
  ({ CoreManifestSchema, CorePackagePathSchema, CoreVersionRangeSchema, coreObjectKey,
    checkCoreCombination } = require(path.join(dist, "index.js")));
  ({ inspectCorePackage } = require(path.join(dist, "package.js")));
});
after(() => {
  if (!created) return;
  assert.ok(inside(fs.realpathSync(repoRoot), fs.realpathSync(taskRoot)));
  assert.equal(fs.lstatSync(taskRoot).isSymbolicLink(), false);
  fs.rmSync(taskRoot, { recursive: true });
  assert.equal(fs.existsSync(taskRoot), false);
});
const supported = { minInclusive: "0.1.0", maxExclusive: "0.2.0" };
const host = { platform: "0.1.0", contract: "0.1.0", node: "22.12.0", capabilities: {} };
const manifest = (id = "example-tickets") => ({
  manifestVersion: 1, id, name: "格式检查夹具", description: "只验证发布包结构，不是工单业务实现", author: "Example maintainer",
  version: "0.1.0", source: { repository: "https://example.invalid/example/tickets", commit: "a".repeat(40) },
  license: "MIT", compatibility: { platform: supported, contract: supported },
  runtime: { node: { minInclusive: "22.12.0", maxExclusive: "25.0.0" } },
  entries: { server: "server.cjs" },
  permissions: [{ resource: "ticket", action: "read", name: "查看工单" }],
  scope: { kind: "tenant" }, data: { version: "0.1.0", readable: supported, migrations: [] }, requires: []
});
let sequence = 0;
function fixture(value = manifest()) {
  const dir = path.join(fixtureRoot, String(++sequence));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "core.manifest.json"), JSON.stringify(value));
  fs.writeFileSync(path.join(dir, "server.cjs"), 'throw new Error("检查不能执行包内模块");');
  for (const file of ["README.md", "LICENSE", "CORE_GUIDE.md"]) fs.writeFileSync(path.join(dir, file), "格式夹具");
  return dir;
}

test("岗位共享版本化模板与能力，索引只复用校验后的声明，企业限制逐次生效", () => {
  const { constrainCoreAiPreset, defineCoreAgentDirectory, parseCoreAiContribution, resolveCoreAiPreset } = require(path.join(dist, "ai.js"));
  const core = manifest("support");
  core.entries.ai = "ai.cjs";
  core.permissions.push({ resource: "ticket", action: "reply", name: "准备回复" });
  const assistants = [
    { id: "service", name: "客服", description: "读取原工单", skills: ["lookup", "reply"] },
    { id: "review", name: "复核", description: "复核回复", skills: ["review"] },
  ];
  const directory = defineCoreAgentDirectory({ version: 1, coreId: core.id, assistants });
  assert.throws(() => defineCoreAgentDirectory({ ...directory, assistants: [{ ...assistants[0], name: "  " }] }));
  assert.throws(() => defineCoreAgentDirectory({ ...directory, assistants: [{ ...assistants[0],
    description: { default: "读取原工单", translations: { "en-US": "  " } } }] }));
  assert.throws(() => defineCoreAgentDirectory({ ...directory, assistants: [assistants[0], { ...assistants[1], skills: ["reply"] }] }));
  assert.throws(() => defineCoreAgentDirectory({ ...directory, assistants: [assistants[0], { ...assistants[1], id: "service" }] }));
  assistants[0].skills.pop();
  assert.deepEqual(directory.assistants[0].skills, ["lookup", "reply"]);
  assert.ok(Object.isFrozen(directory.assistants[0].skills));

  const schema = require("zod").z.object({}).strict();
  const read = { id: "support.ticket.read", version: core.version };
  const write = { id: "support.ticket.reply", version: core.version };
  const shared = { inputSchema: schema, outputSchema: schema, scopeKinds: ["tenant"], resourceTypes: ["ticket"],
    permissions: ["support:ticket:read"], projectionPolicy: "ticket", purposes: ["support"], preconditions: [] };
  const capabilities = [
    { ...shared, ...read, tool: { code: "read", version: "1" }, effectLevel: "read", approvalPolicy: "none" },
    { ...shared, ...write, tool: { code: "reply", version: "1" }, effectLevel: "draft", idempotencyPolicy: "by-key",
      permissions: ["support:ticket:reply"], approvalPolicy: "mandatory_proposal", reconcileRead: read },
  ];
  const preset = { id: "reply", version: core.version, title: "回复", description: "准备回复", goal: "准备回复草稿",
    requiredPages: [], permissions: [], resourceTypes: [], capabilities: [read, write], modelPolicies: ["standard"],
    resourceLimits: { calls: 2 }, requiredScopePolicies: [], optionalScopePolicies: [], requireApprovalFor: [write],
    configurable: ["capabilities", "resourceLimits", "requireApprovalFor"] };
  const legacy = { contractVersion: 1, coreId: core.id, implementationVersion: core.version, capabilities,
    checkpoints: [], artifactRenderers: [], proposalTargets: [], presets: [preset, { ...preset, version: "0.1.1" },
      { ...preset, id: "review", capabilities: [read], requireApprovalFor: [] }] };
  const input = { ...legacy, agentDirectory: directory };
  const contribution = parseCoreAiContribution(core, input);
  const ref = { coreId: core.id, presetId: "reply", templateVersion: core.version };
  const select = restrictions => resolveCoreAiPreset(contribution, ref, restrictions);
  assert.deepEqual(select({}), resolveCoreAiPreset(parseCoreAiContribution(core, legacy), ref, {}));
  assert.equal(resolveCoreAiPreset(contribution, { ...ref, templateVersion: "0.1.1" }, {}).preset.version, "0.1.1");
  assert.throws(() => parseCoreAiContribution(core, { ...input, agentDirectory: { ...directory, coreId: "other" } }));
  assert.throws(() => parseCoreAiContribution(core, { ...input, presets: [{ ...preset, id: "missing" }] }));
  assert.throws(() => resolveCoreAiPreset(contribution, { ...ref, coreId: "other" }, {}));
  assert.throws(() => select({ capabilities: [write] }), /原结果/);
  assert.throws(() => select({ resourceLimits: { calls: 3 } }), /上限/);
  assert.deepEqual(select({ requireApprovalFor: [] }).limits.requireApprovalFor, [write]);
  assert.deepEqual(select({ requireApprovalFor: [read, write] }).limits.requireApprovalFor, [write, read]);
  assert.deepEqual(select({ capabilities: [] }).capabilities, []);
  assert.deepEqual(select({ capabilities: [write, read] }).capabilities.map(item => item.id), [write.id, read.id]);
  assert.throws(() => select({ capabilities: [{ ...read, version: "0.1.1" }] }), /范围/);
  assert.throws(() => resolveCoreAiPreset(contribution, { ...ref, presetId: "review" }, { capabilities: [read, write] }), /范围/);
  // 已装配模板可被独立调用者复用，只有对应的登记贡献才拥有预先绑定的能力表。
  const other = { ...contribution, capabilities: [contribution.capabilities[0]] };
  assert.throws(() => resolveCoreAiPreset(other, ref, {}), /未装配/);
  assert.equal(resolveCoreAiPreset(other, ref, { capabilities: [read] }).capabilities.length, 1);
  const previous = select({ resourceLimits: { calls: 1 } });
  previous.capabilities.pop();
  previous.limits.capabilities[0].id = "changed";
  previous.limits.requireApprovalFor[0].id = "changed";
  assert.deepEqual(select({}).limits, constrainCoreAiPreset(preset, {}));
  assert.equal(select({ capabilities: [read] }).capabilities.length, 1);
  assert.equal(select({}).capabilities.length, 2);
  assert.equal(select({}).limits.executionGranted, false);
});

test("能力投影按原顺序保留可恢复的版本，重复或循环的读取链不能证明写入可恢复", () => {
  const { recoverableCoreAiCapabilities } = require(path.join(dist, "ai.js"));
  const receipt = { id: "support.reply.receipt", version: "0.1.0" };
  const status = { id: "support.reply.status", version: "0.1.0" };
  const write = { id: "support.reply.send", version: "0.1.0", effectLevel: "commit", reconcileRead: receipt };
  const reader = { ...receipt, effectLevel: "read", reconcileRead: status };
  const terminal = { ...status, effectLevel: "read" };
  const next = { ...terminal, version: "0.1.1" };
  const allowed = [write, next, reader, terminal];
  assert.deepEqual(recoverableCoreAiCapabilities(allowed), allowed);
  assert.deepEqual(recoverableCoreAiCapabilities([...allowed, terminal]), [next]);
  assert.deepEqual(recoverableCoreAiCapabilities([...allowed, { ...terminal }]), [next]);
  assert.deepEqual(recoverableCoreAiCapabilities([write, next, reader, { ...terminal, reconcileRead: receipt }]), [next]);
  assert.deepEqual(recoverableCoreAiCapabilities(allowed), allowed);
});

test("清单最小贡献和可选 AI 分开，未知字段及错误版本有结构化诊断", () => {
  assert.equal(CoreManifestSchema.parse(manifest()).entries.ai, undefined);
  for (const change of [
    { manifestVersion: 2 }, { id: "../rental" }, { id: "rental\n" }, { entries: { server: "../outside.js" } },
    { source: { repository: "not-a-url", commit: "a".repeat(40) } },
    { compatibility: { platform: { minInclusive: "latest", maxExclusive: "1.0.0" }, contract: supported } },
    { compatibility: { platform: { minInclusive: "1.0.0", maxExclusive: "0.1.0" }, contract: supported } },
    { autoAuthorizeTenant: true }
  ]) assert.equal(CoreManifestSchema.safeParse({ ...manifest(), ...change }).success, false);
  assert.equal(CoreVersionRangeSchema.safeParse({ minInclusive: "0.01.0", maxExclusive: "1.0.0" }).success, false);
  const duplicate = manifest();
  duplicate.permissions.push({ ...duplicate.permissions[0] });
  assert.equal(CoreManifestSchema.safeParse(duplicate).success, false);
});

test("无 Core、单 Core、多 Core，以及底座和 Core 独立版本预检", () => {
  assert.deepEqual(checkCoreCombination([], host).issues, []);
  const tickets = manifest();
  const rental = manifest("rental");
  assert.deepEqual(checkCoreCombination([tickets, rental], host).issues, []);
  assert.deepEqual(checkCoreCombination([tickets, rental], { ...host, platform: "0.1.10" }).issues, []);
  assert.deepEqual(checkCoreCombination([{ ...tickets, version: "0.1.1" }, rental], host).issues, []);
  assert.equal(checkCoreCombination([tickets, tickets], host).issues[0].code, "duplicate_core");
  assert.equal(checkCoreCombination([tickets], { ...host, platform: "0.2.0" }).issues[0].code, "platform_version");
  assert.equal(checkCoreCombination([tickets], { ...host, contract: "0.2.0" }).issues[0].code, "contract_version");
  assert.equal(checkCoreCombination([tickets], { ...host, node: "20.0.0" }).issues[0].code, "node_version");
  tickets.requires = [{ capability: "file-storage", version: supported }];
  assert.equal(checkCoreCombination([tickets], host).issues[0].code, "missing_capability");
  assert.equal(checkCoreCombination([tickets], { ...host, capabilities: { "file-storage": "1.0.0" } }).issues[0].code, "capability_version");
  assert.deepEqual(checkCoreCombination([tickets], { ...host, capabilities: { "file-storage": "0.1.4" } }).issues, []);
});

test("HTTP 路径索引按受众匹配完整后缀，双向拦截参数重叠并隔离返回的政策", () => {
  const { registerCoreHttpRoutes } = require(path.join(dist, "http.js"));
  const core = manifest("support");
  const register = routes => registerCoreHttpRoutes([{ manifest: core,
    contribution: { coreId: core.id, implementationVersion: core.version, routes } }]);
  const read = { id: "read", method: "GET", path: "/:ticket/receipt", audiences: ["operator"],
    permissions: [{ resource: "ticket", action: "read" }], purpose: "original_receipt", startsNewBusiness: false };
  const fixed = { ...read, id: "fixed", path: "/active/list" };
  const head = { ...read, id: "head", path: "/active/receipt", method: "HEAD" };
  for (const routes of [[head, read], [read, head]]) {
    const rejected = register(routes);
    assert.equal(rejected.ok, false);
    assert.equal(rejected.issues[0].field, "routes." + routes[1].id + ".path");
  }
  const { registry } = register([fixed, read, { ...head, audiences: ["staff"] }]);
  const pathName = "/cores/support/ACTIVE/receipt";
  const result = registry.resolve("HEAD", pathName, "operator");
  assert.equal(result.id, "read");
  assert.equal(registry.resolve("HEAD", pathName, "staff").id, "head");
  assert.equal(registry.resolve("GET", pathName, "staff"), undefined);
  assert.equal(registry.resolve("GET", "/cores/support//receipt", "operator"), undefined);
  assert.equal(registry.resolve("GET", pathName + "/", "operator"), undefined);
  result.permissions[0].action = "write";
  registry.entries[1].permissionCodes.length = 0;
  const again = registry.resolve("GET", pathName, "operator");
  assert.deepEqual(again.permissions, read.permissions);
  assert.deepEqual(again.permissionCodes, ["support:ticket:read"]);
});

test("自动化按单条原事件核对来源及版本，交接不读取整册，目录副本相互隔离", () => {
  const { CORE_EVENT_FORMAT, registerCoreEvents, parseRegisteredCoreEvent } = require(path.join(dist, "events.js"));
  const { PLATFORM_EVENT_FORMAT, registerPlatformEvents, combineAutomationEvents, parseRegisteredAutomationEvent } = require(path.join(dist, "platform-events.js"));
  const core = manifest(), tenantId = "tenant", source = "system";
  const definition = { type: "ticket.opened", version: 1, objectType: "ticket", title: "创建工单", ordering: "object_sequence",
    fields: [{ id: "state", type: "text", required: true, nullable: false, choices: ["open"] }] };
  const cores = registerCoreEvents([{ manifest: core, contribution: { coreId: core.id, implementationVersion: core.version,
    events: [{ ...definition, readPermissions: [{ resource: "ticket", action: "read" }] }] } }]);
  const platform = registerPlatformEvents([{ source, implementationVersion: core.version,
    events: [{ ...definition, readPermissions: ["ticket:read"] }] }]);
  const registry = combineAutomationEvents(cores, platform);
  const object = { tenantId, objectType: "ticket", objectId: "t", revision: "1", sequence: 1 };
  const body = { id: "e", tenantId, type: definition.type, version: 1, occurredAt: "2026-01-01T00:00:00.000Z",
    rootEventId: "e", causeEventId: null, depth: 0, payload: { state: "open" } };
  const business = { ...body, format: CORE_EVENT_FORMAT, coreId: core.id, coreVersion: core.version, object: { ...object, coreId: core.id } };
  const common = { ...body, format: PLATFORM_EVENT_FORMAT, source, sourceVersion: core.version, object: { ...object, source } };
  const single = { get entries() { assert.fail("交接读取了完整目录"); }, resolve: registry.resolve };
  assert.equal(JSON.stringify(parseRegisteredAutomationEvent(single, business)), JSON.stringify(parseRegisteredCoreEvent(cores, business)));
  for (const [event, key] of [[business, core.id], [common, "platform:system"]]) {
    registry.resolve(key, event.type, 1).fields[0].choices.length = 0;
    assert.deepEqual(parseRegisteredAutomationEvent(single, event), event);
    assert.equal(registry.resolve(key, event.type, "1"), undefined);
    for (const invalid of [{ type: "another" }, { version: 2 }, event === business ? { coreId: "other" } : { source: "other" }]) {
      const wrong = { resolve: () => ({ ...registry.resolve(key, event.type, 1), ...invalid }) };
      assert.throws(() => parseRegisteredAutomationEvent(wrong, event), /event_version_not_registered/);
    }
    assert.throws(() => parseRegisteredAutomationEvent(single, { ...event, payload: { state: "closed" } }), /event_field_not_allowed/);
    assert.throws(() => parseRegisteredAutomationEvent(single, { ...event, depth: 1 }), /event_causation_invalid/);
    assert.throws(() => parseRegisteredAutomationEvent(single, { ...event, object: { ...event.object, sequence: null } }), /event_sequence_policy_invalid/);
  }
});

test("对象定位隔离 Core、租户与容器，不拼接有歧义的字符串", () => {
  const ref = { coreId: "tickets", tenantId: "tenant-a", objectType: "ticket", objectId: "1" };
  const keys = [coreObjectKey(ref), coreObjectKey({ ...ref, coreId: "rental" }),
    coreObjectKey({ ...ref, tenantId: "tenant-b" }),
    coreObjectKey({ ...ref, container: { type: "project", id: "1" } }),
    coreObjectKey({ ...ref, container: { type: "project", id: "2" } })];
  assert.equal(new Set(keys).size, keys.length);
  assert.notEqual(coreObjectKey({ ...ref, objectType: "a:b", objectId: "c" }), coreObjectKey({ ...ref, objectType: "a", objectId: "b:c" }));
  assert.equal(coreObjectKey({ ...ref, revision: "2" }), coreObjectKey(ref), "修订不改变对象身份");
});

test("路径拒绝越界、Windows 特殊路径和不可移植名称", () => {
  for (const bad of ["../main.js", "/tmp/a.js", "C:/a.js", "\\\\host\\share", "a/../../b.js", "a//b.js", "./a.js", "a%2fb.js", "a:b.js", "con.js", "a/../b", "a/space ", "a/b."])
    assert.equal(CorePackagePathSchema.safeParse(bad).success, false, bad);
  assert.equal(CorePackagePathSchema.safeParse("dist/server.js").success, true);
});

test("包检查不加载代码，缺入口/指南/兼容前置均不能当通过", () => {
  const dir = fixture();
  const checked = inspectCorePackage(dir, host);
  assert.equal(checked.ok, true);
  assert.equal(checked.compatibilityChecked, true);
  assert.equal(inspectCorePackage(dir).compatibilityChecked, false);
  fs.unlinkSync(path.join(dir, "server.cjs"));
  assert.ok(inspectCorePackage(dir).issues.some(i => i.file === "server.cjs" && i.code === "file_unavailable"));
  fs.unlinkSync(path.join(dir, "CORE_GUIDE.md"));
  assert.ok(inspectCorePackage(dir).issues.some(i => i.file === "CORE_GUIDE.md"));
});

test("迁移摘要、重复迁移路径与大小写冲突有明确拒绝", () => {
  const body = "CREATE TABLE sample_fixture (id integer);";
  const value = manifest();
  value.data.migrations = [{ id: "initial", file: "initial.sql", sha256: createHash("sha256").update(body).digest("hex") }];
  const dir = fixture(value);
  fs.writeFileSync(path.join(dir, "initial.sql"), body);
  assert.equal(inspectCorePackage(dir).ok, true);
  fs.appendFileSync(path.join(dir, "initial.sql"), "-- changed");
  assert.ok(inspectCorePackage(dir).issues.some(i => i.code === "checksum_mismatch"));
  value.data.migrations.push({ ...value.data.migrations[0], id: "other" });
  assert.equal(CoreManifestSchema.safeParse(value).success, false);
  const mixed = manifest();
  mixed.entries.admin = "Server.cjs";
  assert.ok(inspectCorePackage(fixture(mixed)).issues.some(i => i.code === "path_collision"));
});

test("目录链接不能把包内入口指向外部", () => {
  const value = manifest();
  value.entries.server = "linked/server.cjs";
  const dir = fixture(value);
  const other = fixture();
  fs.symlinkSync(other, path.join(dir, "linked"), process.platform === "win32" ? "junction" : "dir");
  assert.ok(inspectCorePackage(dir).issues.some(i => i.code === "linked_path"));
  assert.equal(fs.existsSync(path.join(other, "server.cjs")), true);
});

test("已安装包只兼容旧 Windows/Linux gzip OS 标记并继续核对原锁完整摘要", () => {
  const { createCoreArchive, matchesInstalledCoreArchive, readCoreArchive } = require(path.join(dist, "archive.js"));
  const { packCoreDirectory, requireCorePackagePin } = require(path.join(dist, "install.js"));
  const dir = fixture();
  const native = packCoreDirectory(dir, host);
  const expanded = readCoreArchive(native.bytes, native.sha256).files;
  assert.equal(matchesInstalledCoreArchive(expanded, native.sha256), true);
  const oldWindows = Buffer.from(native.bytes), oldLinux = Buffer.from(native.bytes);
  oldWindows[9] = 10;
  oldLinux[9] = 3;
  const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
  for (const archive of [oldWindows, oldLinux]) {
    const pin = { manifest: native.manifest, sha256: sha256(archive) };
    assert.deepEqual(requireCorePackagePin(dir, pin, host).manifest, native.manifest);
  }
  const extra = Buffer.from(native.bytes);
  extra[9] = 255;
  if (native.bytes[9] !== 255) assert.throws(() => requireCorePackagePin(dir, { manifest: native.manifest, sha256: sha256(extra) }, host), /锁定摘要/);
  const changedTimestamp = Buffer.from(native.bytes);
  changedTimestamp[4] = 1;
  assert.throws(() => requireCorePackagePin(dir, { manifest: native.manifest, sha256: sha256(changedTimestamp) }, host), /锁定摘要/);
  assert.throws(() => readCoreArchive(oldLinux, sha256(oldWindows)), /压缩包SHA-256/);
  assert.equal(createCoreArchive(expanded).sha256, native.sha256);
  fs.appendFileSync(path.join(dir, "server.cjs"), "\n// modified");
  assert.throws(() => requireCorePackagePin(dir, { manifest: native.manifest, sha256: sha256(oldWindows) }, host), /锁定摘要/);
});

test("命令输出是可解析 JSON，退出码区分包错误和用法错误", () => {
  const dir = fixture();
  const cli = path.join(dist, "check.js");
  const call = args => spawnSync(process.execPath, ["--no-compilation-cache", cli, ...args], { encoding: "utf8", env: process.env });
  const valid = call([dir, "--json"]);
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(valid.stdout).scope, "package-static");
  assert.equal(JSON.parse(valid.stdout).compatibilityChecked, false);
  fs.writeFileSync(path.join(dir, "core.manifest.json"), "invalid JSON");
  const bad = call([dir, "--json"]);
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).issues[0].code, "invalid_json");
  const usage = call(["--json"]);
  assert.equal(usage.status, 2);
  assert.equal(JSON.parse(usage.stdout).issues[0].code, "check_failed");
});

"use strict";
/** Full native-store smoke's independent original-request source fixture.
 * Copies only the actual runtime source closure and its original manifests/configs;
 * third-party dependencies stay in this worktree's installation, with no old dist.
 * Identity, policy and goal metadata remain TEST fixtures, never Auth/Guard grants.
 * The caller owns one output/.tmp directory; preparation failure and cleanup remove
 * only the newly created, marker-bound fixture. No Client, SQL or server is started. */
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { createRequire, isBuiltin } = require("node:module");
const { checkedPath, createControllerSourceLoader } = require("../../scripts/controller-sources.cjs");
const ROOT = fs.realpathSync(path.resolve(__dirname, "../.."));
const TEMP = path.join(ROOT, "output/.tmp");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const slash = file => file.split(path.sep).join("/");
// Original test selectors retain their identity; current modules are resolved
// from the owning packages' declared runtime exports, never guessed old paths.
const SELECTORS = Object.freeze({
  "apps/api/src/modules/ai-native/task-request/prisma-original-request.repository.ts":
    "@rental-os/rental-legacy-ai-server/runtime/task-request/prisma-original-request.repository",
  "apps/api/src/modules/ai-native/task-request/original-request.authority.ts":
    "@rental-os/rental-legacy-ai-server/runtime/task-request/original-request.authority",
  "apps/api/src/modules/rental-core/rental-idempotency.repository.ts":
    "@rental-os/rental-legacy-ai-server/runtime/rental-adapters/rental-idempotency.repository",
});
function ordinary(root, target, kind = "file") {
  const file = checkedPath(root, target, kind);
  assert.equal(fs.realpathSync(file), file, "Native fixture inputs cannot redirect through links");
  return file;
}
function fixtureTarget(value) {
  const target = path.resolve(value), relative = path.relative(TEMP, target);
  assert.ok(relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative),
    "Native source fixture must be inside this worktree's output/.tmp");
  ordinary(ROOT, path.dirname(target), "directory");
  return target;
}
function prepareMcpNativeSourceFixture(value) {
  const target = fixtureTarget(value);
  assert.equal(fs.existsSync(target), false, "Refuse to overwrite an existing source fixture");
  ordinary(ROOT, path.join(ROOT, "node_modules"), "directory");
  const installed = createRequire(path.join(ROOT, "node_modules/typescript/package.json"));
  assert.ok(fs.realpathSync(installed.resolve("typescript")).startsWith(ROOT + path.sep));
  const ts = installed("typescript"), loader = createControllerSourceLoader(ROOT, path.join(ROOT, "node_modules"));
  const files = new Map(), sources = new Set(), workspaces = new Set(), thirdParty = new Set();
  let bytes = 0;
  const capture = file => {
    file = ordinary(ROOT, file);
    const relative = slash(path.relative(ROOT, file));
    if (!files.has(relative)) {
      const content = fs.readFileSync(file); bytes += content.length;
      assert.ok(files.size < 1024 && bytes <= 16 * 1024 * 1024, "Native source closure exceeded its explicit bound");
      files.set(relative, content);
    }
    return files.get(relative);
  };
  const config = file => {
    const relative = slash(path.relative(ROOT, file));
    if (files.has(relative)) return;
    capture(file);
    const read = ts.readConfigFile(file, ts.sys.readFile);
    assert.equal(read.error, undefined, "Original source config must be readable");
    for (const parent of read.config.extends === undefined ? [] : Array.isArray(read.config.extends) ? read.config.extends : [read.config.extends]) {
      assert.ok(parent.startsWith("."), "Source fixture supports only original in-worktree config inheritance");
      let inherited = path.resolve(path.dirname(file), parent);
      if (!path.extname(inherited)) inherited += ".json";
      config(inherited);
    }
  };
  const visit = file => {
    file = ordinary(ROOT, file); if (sources.has(file)) return; sources.add(file);
    const relative = slash(path.relative(ROOT, file)), workspace = relative.split("/").slice(0, 2).join("/");
    assert.match(workspace, /^(?:packages|apps)\/[a-z0-9-]+$/u);
    if (!workspaces.has(workspace)) {
      workspaces.add(workspace); capture(path.join(ROOT, workspace, "package.json")); config(path.join(ROOT, workspace, "tsconfig.json"));
    }
    const emitted = ts.transpileModule(capture(file).toString("utf8"), { fileName: file, reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
        esModuleInterop: true, experimentalDecorators: true, emitDecoratorMetadata: false } });
    assert.equal(emitted.diagnostics?.length || 0, 0, "Original source transpilation failed");
    const tree = ts.createSourceFile(file + ".js", emitted.outputText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const inspect = node => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require"
        && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) {
        const specifier = node.arguments[0].text, resolved = loader.resolveSource(file, specifier, true);
        if (resolved) visit(resolved);
        else if (!isBuiltin(specifier)) {
          assert.ok(fs.realpathSync(installed.resolve(specifier)).startsWith(ROOT + path.sep),
            "Native fixture dependencies must belong to this worktree");
          thirdParty.add(specifier);
        }
      }
      ts.forEachChild(node, inspect);
    };
    inspect(tree);
  };
  const resolve = specifier => loader.resolveSource(path.join(ROOT, "package.json"), specifier, true);
  const selectors = Object.fromEntries(Object.entries(SELECTORS).map(([selector, specifier]) => {
    const file = resolve(specifier); visit(file); return [selector, slash(path.relative(ROOT, file))];
  }));
  const shared = resolve("@rental-os/shared"), identity = resolve("@rental-os/platform-server/request-identity");
  visit(shared); visit(identity);
  const marker = "mcp-native-source:" + randomUUID(); let created = false, marked = false;
  const cleanup = () => {
    if (!created) return;
    ordinary(ROOT, target, "directory");
    if (marked) assert.equal(JSON.parse(fs.readFileSync(path.join(target, "owner.json"))).marker, marker,
      "Only this prepared source fixture may be removed");
    fs.rmSync(target, { recursive: true }); assert.equal(fs.existsSync(target), false); created = false;
  };
  try {
    fs.mkdirSync(target); created = true;
    fs.writeFileSync(path.join(target, "owner.json"), JSON.stringify({ marker, creator: "mcp-native-source", pid: process.pid }) + "\n", { flag: "wx" });
    marked = true;
    for (const [relative, content] of files) {
      const destination = path.join(target, relative); fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, content, { flag: "wx" });
    }
    fs.writeFileSync(path.join(target, "package.json"), JSON.stringify({ private: true, workspaces: [...workspaces].sort() }) + "\n", { flag: "wx" });
    const fixture = path.join(target, "tests/fixtures/mcp/original-identity.cjs"); fs.mkdirSync(path.dirname(fixture), { recursive: true });
    fs.writeFileSync(fixture, '"use strict";\nmodule.exports = require(' + JSON.stringify(__filename)
      + ').loadPreparedMcpSourceFixture(require("node:path").resolve(__dirname, "../../.."));\n', { flag: "wx" });
    const scope = { format: "mcp-native-source-fixture-1", marker, selectors,
      shared: slash(path.relative(ROOT, shared)), identity: slash(path.relative(ROOT, identity)),
      sourceHashes: Object.fromEntries([...files].map(([relative, content]) => [relative, hash(content)])),
      sources: sources.size, files: files.size, bytes, compilerVersion: ts.version, thirdParty: [...thirdParty].sort(),
      bindings: "explicit original-request/identity/policy/goal TEST metadata; not production Auth/Guard or PrismaClient",
      compilation: "original runtime source closure transpile; not a full selected-Prisma strict typecheck" };
    fs.writeFileSync(path.join(target, "scope.json"), JSON.stringify(scope, null, 2) + "\n", { flag: "wx" });
    return { root: target, scope, cleanup };
  } catch (error) { cleanup(); throw error; }
}
function loadPreparedMcpSourceFixture(value) {
  const root = fixtureTarget(value); ordinary(ROOT, root, "directory");
  const scope = JSON.parse(fs.readFileSync(ordinary(root, "scope.json")));
  assert.equal(scope.format, "mcp-native-source-fixture-1");
  assert.equal(JSON.parse(fs.readFileSync(ordinary(root, "owner.json"))).marker, scope.marker);
  assert.deepEqual(Object.keys(scope.selectors).sort(), Object.keys(SELECTORS).sort());
  for (const [relative, expected] of Object.entries(scope.sourceHashes))
    assert.equal(hash(fs.readFileSync(ordinary(root, relative))), expected, relative);
  const loader = createControllerSourceLoader(root, path.join(ROOT, "node_modules"));
  const identity = loader.load(ordinary(root, scope.identity)), shared = loader.load(ordinary(root, scope.shared));
  const source = selector => {
    assert.ok(Object.hasOwn(scope.selectors, selector), "Native smoke selected an undeclared original source");
    return loader.load(ordinary(root, scope.selectors[selector]));
  };
  const fixture = () => ({ run(consume) {
    const metadata = { tenantId: "tenant-a", workspaceId: "workspace-a", userId: "user-a", audience: "operator",
      permissions: ["rental-os:order:operate"], dataScope: "organization", locationScope: "all", organizationId: "organization-a" };
    return identity.runWithRequestIdentity(metadata, () => consume(identity.getRequestIdentity()));
  } });
  return { root, scope, source, shared, identity, fixture };
}
module.exports = { prepareMcpNativeSourceFixture, loadPreparedMcpSourceFixture };

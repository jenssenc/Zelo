"use strict";
/** Explicit Prisma5.22/PG17 platform bridge regression. Apply the exact
 * platform/bridge/CRM baselines in isolated schemas and use two app roles/pools.
 * Registration/release identities are fixture metadata; availability, Auth,
 * principals, grants, bindings and lease receipts use actual data and services.
 * Only generator.output changes in the copied platform schema. Every exit
 * disconnects clients, drops this run's marker-bound database/roles and client.
 * Run ZELO_BRIDGE_PG_SMOKE=1 node --test <this file>. Never print credentials. */
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { test } = require("node:test"), { createHash, generateKeyPairSync, randomBytes, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process"), { createRequire } = require("node:module");
const { createServer } = require("node:http"), { once } = require("node:events");
const root = fs.realpathSync(path.resolve(__dirname, "../../.."));
const task = path.join(root, `output/.tmp/pg10-bridge-${process.pid}`);
const defaultMacPsql = "/Applications/Postgres.app/Contents/Versions/17/bin/psql";
const psql = process.env.ZELO_PG_TEST_PSQL ?? (fs.existsSync(defaultMacPsql) ? defaultMacPsql : "psql");
const administrator = process.env.ZELO_PG_TEST_USER ?? process.env.PGUSER ?? process.env.USER ?? "postgres";
const pgHost = process.env.ZELO_PG_TEST_HOST ?? "127.0.0.1", pgPort = process.env.ZELO_PG_TEST_PORT ?? "5432";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const base = "403cc53650100c024e0e11ac99e0fb6efbc89988";
const quote = value => { assert.match(value, /^[a-z][a-z0-9_]{0,62}$/); return '"' + value + '"'; };

test("platform Bridge: actual Auth, original data plans and current lease validation with Prisma 5.22 on PG17", { timeout: 180000 }, async t => {
  assert.equal(process.env.ZELO_BRIDGE_PG_SMOKE, "1", "Explicit ZELO_BRIDGE_PG_SMOKE=1 is required");
  assert.equal(fs.existsSync(task), false);
  for (let parent = path.dirname(task); parent !== root; parent = path.dirname(parent))
    if (fs.existsSync(parent)) assert.equal(fs.lstatSync(parent).isSymbolicLink(), false);
  const roles = [], databases = [], clients = [], listeners = []; let directoryCreated = false, cleanupPromise;
  const empty = path.join(task, "no-user-config"), temporary = path.join(task, "tmp");
  const environment = { PATH: process.env.PATH, PGPASSWORD: process.env.ZELO_PG_TEST_PASSWORD ?? "", PGPASSFILE: empty, PGSERVICEFILE: empty, PGCONNECT_TIMEOUT: "5", PGOPTIONS: "-c TimeZone=UTC" };
  const adminArgs = ["-X", "-q", "-A", "-t", "-h", pgHost, "-p", pgPort, "-U", administrator, "--set=ON_ERROR_STOP=1"];
  const sql = (body, database = "postgres", schema = "public") => execFileSync(psql, [...adminArgs, "-d", database], {
    cwd: root, env: { ...environment, PGOPTIONS: "-c TimeZone=UTC -c search_path=" + schema + ",pg_catalog" },
    input: body, encoding: "utf8", timeout: 15000, maxBuffer: 4 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] }).trim();
  const readDatabase = record => {
    const value = sql("SELECT json_build_object('owner',pg_get_userbyid(datdba),'marker',shobj_description(oid,'pg_database'))::text"
      + " FROM pg_catalog.pg_database WHERE datname='" + record.name + "';"); return value ? JSON.parse(value) : null;
  };
  const readRole = record => sql("SELECT COALESCE(shobj_description(oid,'pg_authid'),'') FROM pg_catalog.pg_roles WHERE rolname='" + record.name + "';");
  const cleanup = () => cleanupPromise ??= (async () => {
    const failures = [];
    for (const listener of listeners) try {
      if (listener.listening) { listener.closeAllConnections(); await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve())); }
    } catch (error) { failures.push(error); }
    for (const client of clients) try { await client.$disconnect(); } catch (error) { failures.push(error); }
    for (const record of [...databases].reverse()) {
      try {
        const row = readDatabase(record);
        if (row?.owner === administrator && row.marker === record.marker) {
          record.claimed = true; sql("DROP DATABASE " + quote(record.name) + " WITH (FORCE);");
        } else if (record.claimed && row) throw Error("owned database marker changed");
      } catch (error) { failures.push(error); }
      try { assert.equal(readDatabase(record), null, "Owned bridge database remains"); } catch (error) { failures.push(error); }
    }
    for (const record of [...roles].reverse()) {
      try {
        if (readRole(record) === record.marker) { record.claimed = true; sql("DROP ROLE " + quote(record.name) + ";"); }
        else if (record.claimed && readRole(record)) throw Error("owned role marker changed");
      } catch (error) { failures.push(error); }
      try { assert.equal(sql("SELECT count(*) FROM pg_catalog.pg_roles WHERE rolname='" + record.name + "';"), "0"); }
      catch (error) { failures.push(error); }
    }
    if (directoryCreated) try {
      assert.equal(fs.realpathSync(task), task); fs.rmSync(task, { recursive: true }); assert.equal(fs.existsSync(task), false);
      for (const dir of [path.dirname(task), path.dirname(path.dirname(task))]) {
        if (dir !== root && fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
      }
    } catch (error) { failures.push(error); }
    if (failures.length) throw new AggregateError(failures, "Bridge test cleanup failed");
  })();
  const interrupt = () => { void cleanup().finally(() => process.exit(130)); };
  process.once("SIGINT", interrupt); process.once("SIGTERM", interrupt);
  try {
    fs.mkdirSync(task, { recursive: true }); directoryCreated = true; fs.mkdirSync(temporary); fs.writeFileSync(empty, "", { mode: 0o600 });
    fs.writeFileSync(path.join(task, "lifecycle.json"), JSON.stringify({ creator: "platform-bridge-postgres-test", pid: process.pid,
      scope: task, cleanup: "Disconnect all generated clients; verify markers then DROP only this run's database and roles; remove the client and task." }) + "\n");
    Object.assign(process.env, { TMPDIR: temporary, TEMP: temporary, TMP: temporary });
    const version = sql("SHOW server_version;"), major = Number(sql("SHOW server_version_num;")); assert.ok(major >= 170000 && major < 180000);
    const stem = "zelo_pg_pm_bridge_" + process.pid + "_" + randomBytes(6).toString("hex");
    const database = { name: stem, marker: "platform-bridge-test:" + randomUUID(), claimed: false }; quote(database.name);
    assert.equal(readDatabase(database), null); databases.push(database);
    execFileSync(psql, [...adminArgs, "-d", "postgres", "-c", "CREATE DATABASE " + quote(database.name) + " TEMPLATE template0;",
      "-c", "COMMENT ON DATABASE " + quote(database.name) + " IS '" + database.marker + "';"], { env: environment, stdio: ["ignore", "pipe", "pipe"], timeout: 15000 });
    database.claimed = readDatabase(database)?.marker === database.marker; assert.ok(database.claimed);
    for (const suffix of ["platform", "crm"]) {
      const role = { name: stem + "_" + suffix, marker: "platform-bridge-role:" + randomUUID(), claimed: false }; quote(role.name);
      assert.equal(sql("SELECT count(*) FROM pg_catalog.pg_roles WHERE rolname='" + role.name + "';"), "0"); roles.push(role);
      execFileSync(psql, [...adminArgs, "-d", "postgres", "-c", "CREATE ROLE " + quote(role.name) + " LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;",
        "-c", "COMMENT ON ROLE " + quote(role.name) + " IS '" + role.marker + "';"], { env: environment, stdio: ["ignore", "pipe", "pipe"], timeout: 15000 });
      role.claimed = readRole(role) === role.marker; assert.ok(role.claimed);
    }
    sql("CREATE SCHEMA platform; CREATE SCHEMA core_crm; REVOKE ALL ON SCHEMA public,platform,core_crm FROM PUBLIC;", database.name);
    const installed = createRequire(path.join(root, "package.json")), bridge = installed("@rental-os/platform-core-host/platform-bridge");
    const contracts = installed("@rental-os/core-contracts"), deployment = installed("@rental-os/core-contracts/deployment");
    const host = installed("@rental-os/core-host"), observation = installed("@rental-os/core-host/postgres-deployment");
    const outbox = installed("@rental-os/core-host/postgres-outbox");
    const { createControllerSourceLoader } = require("../../../scripts/controller-sources.cjs");
    const sourceLoader = createControllerSourceLoader(root, path.join(root, "node_modules"));
    const crmManifestModule = sourceLoader.load("packages/crm-core/src/manifest.ts"), crmData = sourceLoader.load("packages/crm-core/src/data-plan.ts");
    const crmRuntime = sourceLoader.load("packages/crm-core/src/server.ts"), crmRepository = sourceLoader.load("packages/crm-core/src/postgres.ts");
    const crmService = sourceLoader.load("packages/crm-core/src/service.ts"), bridgeContracts = installed("@rental-os/core-contracts/platform-bridge");
    const platformPlan = sourceLoader.load("apps/platform-api/src/platform-data.ts").createPublicPlatformDataPlan();
    const metadataSource = { repository: "https://github.com/JinPen-G/Zelo", commit: base };
    const manifest = crmManifestModule.createCrmManifest(metadataSource);
    const bridgePlan = bridge.createPlatformBridgeDataPlan(), bridgeMaterial = bridge.readPlatformBridgeMigration();
    const journal = 'CREATE TABLE "_prisma_migrations" ("id" TEXT PRIMARY KEY,"checksum" TEXT NOT NULL,"finished_at" TIMESTAMP(3),'
      + '"migration_name" TEXT NOT NULL,"logs" TEXT,"rolled_back_at" TIMESTAMP(3),"started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),"applied_steps_count" INTEGER NOT NULL DEFAULT 0);';
    const foundation = fs.readFileSync(path.join(root, "apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql"));
    const crmMaterials = manifest.data.migrations.map(item => ({ ...item, bytes: fs.readFileSync(path.join(root, "packages/crm-core", item.file)) }));
    assert.equal(hash(foundation), platformPlan.data.migrations[0].sha256);
    for (const item of crmMaterials) assert.equal(hash(item.bytes), item.sha256);
    const recordMigration = (name, checksum) => "INSERT INTO \"_prisma_migrations\" (id,checksum,migration_name,finished_at,applied_steps_count)"
      + " VALUES ('" + randomUUID() + "','" + checksum + "','" + name + "',CURRENT_TIMESTAMP(3),1);";
    // Fixtures record receipts only after the exact baseline DDL succeeds in
    // this same transaction; no checksum or ready observation is fabricated.
    sql("BEGIN;\n" + foundation + "\n" + bridgeMaterial.sql + "\n" + journal
      + recordMigration(platformPlan.migrationNames[0], hash(foundation)) + recordMigration(bridgePlan.migrationNames[0], bridgeMaterial.sha256) + "COMMIT;", database.name, "platform");
    const watermarkMigration = bridge.postgresCoreLeaseWatermarkMigration("crm");
    for (const match of watermarkMigration.matchAll(/(?:CREATE TABLE|CONSTRAINT) "([^"]+)"/gu)) assert.ok(Buffer.byteLength(match[1]) <= 63);
    const watermarkOperation = [...watermarkMigration.matchAll(/CREATE TABLE "([^"]+_lease_ops)"/gu)].map(match => match[1]);
    assert.equal(watermarkOperation.length, 1);
    sql("BEGIN;\n" + crmMaterials.map(item => item.bytes.toString()).join("\n") + "\n" + outbox.postgresCoreOutboxMigration("crm") + "\n" + watermarkMigration + "\n" + journal
      + crmMaterials.map(item => recordMigration(deployment.corePrismaMigrationName("crm", item.id), item.sha256)).join("\n") + "COMMIT;", database.name, "core_crm");
    for (const [index, schema] of ["platform", "core_crm"].entries()) {
      const role = roles[index];
      sql("GRANT CONNECT ON DATABASE " + quote(database.name) + " TO " + quote(role.name) + "; GRANT USAGE ON SCHEMA " + schema + " TO " + quote(role.name)
        + "; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA " + schema + " TO " + quote(role.name)
        + "; GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA " + schema + " TO " + quote(role.name) + ";", database.name);
      sql("ALTER ROLE " + quote(role.name) + " IN DATABASE " + quote(database.name) + " SET TimeZone='UTC';");
    }
    const schemaOriginal = fs.readFileSync(path.join(root, "apps/platform-api/prisma/schema.prisma"), "utf8"), clientDirectory = path.join(task, "client");
    const schemaCopy = schemaOriginal.replace(/(generator client\s*\{[\s\S]*?output\s*=\s*)"[^"]+"/u, (_all, prefix) => prefix + JSON.stringify(clientDirectory));
    assert.notEqual(schemaCopy, schemaOriginal);
    assert.equal(schemaCopy.replace(JSON.stringify(clientDirectory), '"../generated/client"'), schemaOriginal, "Only generator.output may change");
    const schemaFile = path.join(task, "schema.prisma"); fs.writeFileSync(schemaFile, schemaCopy);
    const roleUrl = (index, schema) => "postgresql://" + roles[index].name + "@" + pgHost + ":" + pgPort + "/" + database.name + "?schema=" + schema + "&connection_limit=1&connect_timeout=3";
    execFileSync(process.execPath, [path.join(root, "node_modules/prisma/build/index.js"), "generate", "--schema", schemaFile], {
      cwd: task, env: { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS, DATABASE_URL: roleUrl(0, "platform"),
        TMPDIR: temporary, TEMP: temporary, TMP: temporary, XDG_CACHE_HOME: path.join(task, "cache"), CHECKPOINT_DISABLE: "1",
        PRISMA_GENERATE_SKIP_AUTOINSTALL: "true", PRISMA_HIDE_UPDATE_MESSAGE: "true" },
      stdio: ["ignore", "pipe", "pipe"], timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
    const coreSchemaFile = path.join(task, "core.prisma"), coreClientDirectory = path.join(task, "core-client");
    fs.writeFileSync(coreSchemaFile, 'generator client {\n provider = "prisma-client-js"\n output = ' + JSON.stringify(coreClientDirectory)
      + '\n}\ndatasource db {\n provider = "postgresql"\n url = env("CORE_DATABASE_URL")\n}\n');
    const coreGenerationEnvironment = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS,
      CORE_DATABASE_URL: roleUrl(1, "core_crm"), TMPDIR: temporary, TEMP: temporary, TMP: temporary,
      XDG_CACHE_HOME: path.join(task, "cache"), CHECKPOINT_DISABLE: "1", PRISMA_GENERATE_SKIP_AUTOINSTALL: "true", PRISMA_HIDE_UPDATE_MESSAGE: "true" };
    const coreCli = command => execFileSync(process.execPath,
      [path.join(root, "node_modules/prisma/build/index.js"), ...command, "--schema", coreSchemaFile], {
        cwd: task, env: coreGenerationEnvironment, stdio: ["ignore", "pipe", "pipe"], timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
    coreCli(["db", "pull"]);
    const introspected = fs.readFileSync(coreSchemaFile, "utf8"), modelNames = new Set([...introspected.matchAll(/^model\s+(\w+)\s*\{/gmu)].map(match => match[1]));
    assert.ok(modelNames.size);
    let originalCoreGenerationFailure;
    try { coreCli(["generate"]); } catch (error) { originalCoreGenerationFailure = error; }
    assert.equal(originalCoreGenerationFailure?.status, 1, "Record the original complete ORM generation before the test-only raw SQL projection");
    const originalCoreGenerationDiagnostics = String(originalCoreGenerationFailure.stderr) + String(originalCoreGenerationFailure.stdout);
    assert.match(originalCoreGenerationDiagnostics, /crm_acquisition_admissions/u);
    assert.match(originalCoreGenerationDiagnostics, /crm_settings/u);
    // This client is exclusively for original Core raw SQL. Prisma5.22 cannot
    // generate two legal CRM relation projections (FK/index name collision and
    // inferred one-to-one compound key). Omit only ORM navigation properties;
    // retain all actual tables/scalars/keys/indexes and verify real FKs via the
    // complete physical plan. No database constraint or business rule changes.
    const coreRawSchema = introspected.replace(/(^model\s+\w+\s*\{\n)([\s\S]*?)(^\})/gmu, (_block, start, body, end) =>
      start + body.split("\n").filter(line => {
        const field = /^\s+(\w+)\s+(\w+)(?:\[\])?\??(?:\s|$)/u.exec(line);
        return !field || !modelNames.has(field[2]);
      }).join("\n") + end);
    fs.writeFileSync(coreSchemaFile, coreRawSchema); coreCli(["generate"]);
    const { PrismaClient } = require(clientDirectory);
    const { PrismaClient: CorePrismaClient } = require(coreClientDirectory);
    const platform = new PrismaClient({ datasourceUrl: roleUrl(0, "platform") }), core = new CorePrismaClient({ datasourceUrl: roleUrl(1, "core_crm") });
    clients.push(platform, core); await platform.$connect(); await core.$connect();
    const platformModels = Object.keys(platform._runtimeDataModel.models), coreModels = Object.keys(core._runtimeDataModel.models);
    assert.equal(platformModels.length, 75, "The complete original platform model set is generated unchanged");
    assert.ok(platformModels.includes("User") && platformModels.includes("AuthSession"));
    assert.ok(coreModels.length && ["User", "Tenant", "Role", "AuthSession", "OrganizationUnit"].every(name => !coreModels.includes(name)),
      "The Core-only client must not contain platform Auth models");
    const tenant = await platform.tenant.create({ data: { code: "bridge-native", name: "Bridge native" } });
    await platform.tenant.create({ data: { id: "tenant_platform", code: "platform-native", name: "Explicit platform admission metadata" } });
    await platform.systemParameterSet.create({ data: { tenantId: "tenant_platform", module: "core-deployment-admission:crm", versionNo: 1,
      status: "EFFECTIVE", content: { coreId: "crm", state: "accepting", revision: 1, operationId: "native-admission" } } });
    const permission = await platform.permission.create({ data: { code: "crm:settings:manage", name: "CRM settings", module: "crm", kind: "ACTION" } });
    const role = await platform.role.create({ data: { tenantId: tenant.id, code: "BRIDGE_OPERATOR", name: "Bridge operator", scope: "OPERATOR",
      enabledBusinessScopes: [], dataScope: "ALL", permissions: { create: { permissionId: permission.id } } } });
    const user = await platform.user.create({ data: { tenantId: tenant.id, roleId: role.id, account: "bridge-user", displayName: "Bridge user",
      passwordHash: "unused-explicit-JWT-test", isActive: true, isPlatformAdmin: false, mustChangePassword: false } });
    const scope = { tenantId: tenant.id, coreId: "crm" }, bindingHash = hash(host.coreBindingScopeKey(scope));
    await platform.$executeRaw`INSERT INTO platform_tenant_core_grants VALUES (${tenant.id},${"crm"},${"enabled"},${1},${"native-grant"})`;
    await platform.$executeRaw`INSERT INTO platform_member_core_assignments VALUES (${tenant.id},${"crm"},${user.id},${"assigned"},${1},${"native-assignment"})`;
    await platform.$executeRaw`INSERT INTO platform_core_bindings VALUES (${tenant.id},${"crm"},${bindingHash},NULL,NULL,${"native-binding"},${1},${manifest.data.version})`;
    const { PlatformIdentityRepository } = installed("@rental-os/platform-server/identity");
    const { PlatformAuthenticationRepository } = installed("@rental-os/platform-server/authentication");
    const { PlatformAuthService } = installed("@rental-os/platform-server/auth");
    const { TenantAppearanceProfileService } = installed("@rental-os/platform-server/tenant-appearance"), { AccountAppearanceService } = installed("@rental-os/platform-server/account-appearance");
    const { ConfigService } = installed("@nestjs/config");
    const identity = new PlatformIdentityRepository(platform), authentication = new PlatformAuthenticationRepository(platform);
    const auth = new PlatformAuthService(authentication, new ConfigService({ AUTH_TOKEN_SECRET: randomBytes(32).toString("hex") }),
      new TenantAppearanceProfileService(platform), new AccountAppearanceService(platform), platform);
    const sid = randomUUID(), expiresAt = Math.floor(Date.now() / 1000) + 1800;
    await authentication.createAuthSession({ id: sid, userId: user.id, refreshTokenHash: hash(randomBytes(32)), currentWorkspaceId: null,
      audience: "operator", expiresAt: new Date(expiresAt * 1000) });
    // Original signer with an explicitly seeded original session. Password
    // login and UI are outside this test; no token or secret enters diagnostics.
    const authorization = "Bearer " + auth.signAccessToken({ sub: user.id, tid: tenant.id, sid, aud: "operator", iat: Math.floor(Date.now() / 1000), exp: expiresAt });
    const withAuthorization = bridge.createPlatformBridgeAuthorization(auth);
    const bridgeContractFile = "src/platform-bridge.ts", bridgeContractSha256 = hash(fs.readFileSync(path.join(root, "packages/core-contracts", bridgeContractFile)));
    const capability = { id: "platform-bridge", version: "0.1.0", source: metadataSource, sha256: "c".repeat(64),
      compatibility: { platform: { minInclusive: "0.3.0", maxExclusive: "0.4.0" }, contract: { minInclusive: "0.1.1", maxExclusive: "0.2.0" } },
      runtime: { node: { minInclusive: "22.12.0", maxExclusive: "25.0.0" } }, schema: { file: bridgeContractFile, sha256: bridgeContractSha256 },
      files: [{ file: bridgeContractFile, sha256: bridgeContractSha256 }, { file: bridgeMaterial.file, sha256: bridgeMaterial.sha256 }], data: bridgePlan.data,
      prerequisites: { platform: { minInclusive: "0.2.0", maxExclusive: "0.3.0" }, cores: [] } };
    const lock = { lockVersion: 1, platform: { versions: { platform: "0.3.0", contract: "0.1.1", node: process.versions.node, capabilities: {} },
      source: metadataSource, sha256: "a".repeat(64), data: platformPlan.data },
      cores: [{ manifest, sha256: "b".repeat(64) }], dataCapabilities: [capability] };
    const corePlan = { coreId: "crm", data: manifest.data, migrationNames: manifest.data.migrations.map(item => deployment.corePrismaMigrationName("crm", item.id)), readPhysical: crmData.readCrmCurrentPhysicalData };
    const observe = reader => observation.createPostgresCoreDeploymentObservationByTarget({ lock, platform: platformPlan, cores: [corePlan],
      dataCapabilities: [{ ...bridgePlan, capabilityId: "platform-bridge" }], coreTargets: new Map([["crm", "core:crm"]]),
      databases: new Map([["platform", reader], ["core:crm", core]]) });
    let access;
    const server = crmRuntime.createCrmServer({
      resolveAuthorizedBinding: request => access.binding(platform, request.scope),
      async readConfiguration(binding) {
        const repository = crmRepository.createPostgresCrmRepository(core, binding.tenantId, async () => { throw Error("Readiness must not audit"); });
        const settings = await repository.settings(); return settings ? { settings, pipeline: await repository.pipeline(settings.pipelineVersion) } : undefined;
      }, initializationRepository() { throw Error("Core initialization is not selected in this signing test"); }
    });
    const catalogue = host.createCoreDeployedCatalogueFactory({ lock, registrations: [{ manifest, server }] });
    const { PlatformCoreAccess } = installed("@rental-os/platform-core-host/platform-core-access");
    const subscription = installed("@rental-os/platform-server/subscription-term");
    access = new PlatformCoreAccess({ async requireNewBusiness(tx, id) {
      const term = await subscription.readPublicSubscriptionTerm(tx, id); if (term.status === "expired") throw Error("Original term expired");
    } }, catalogue({ observations: observe(platform) }).availability, tx => catalogue({ observations: observe(tx) }).availability);
    const stats = { platformTransactions: 0, coreBusinessTransactions: 0, issueCalls: 0, revalidateCalls: 0,
      originalReads: 0, localPrepares: 0, localChecks: 0, businessWorks: 0, audits: 0, rpcDuringCoreTransaction: 0 };
    let coreBusinessDepth = 0, platformDepth = 0;
    const platformDatabase = { $transaction(work, options) {
      if (coreBusinessDepth) stats.rpcDuringCoreTransaction++;
      assert.equal(coreBusinessDepth, 0, "No platform transaction or bridge RPC while a Core business transaction is active");
      return platform.$transaction(async tx => { platformDepth++; stats.platformTransactions++;
        try { return await work(tx); } finally { platformDepth--; } }, options);
    } };
    const signing = generateKeyPairSync("ed25519"), keys = new Map([["native-key", signing.privateKey]]);
    const localNative = bridge.createPlatformLocalLeaseVerifier({ coreId: "crm", database: core,
      verificationKeys: new Map([["native-key", signing.publicKey]]) });
    const local = { async prepare(lease) { assert.equal(coreBusinessDepth, 0, "Local prepare precedes business locks");
      stats.localPrepares++; return localNative.prepare(lease); },
      async checkIn(tx, value, lease) { assert.ok(coreBusinessDepth > 0); stats.localChecks++; return localNative.checkIn(tx, value, lease); } };
    const originalIdentity = (value, lease) => ({ tenantId: value.tenantId, subjectId: value.subjectId, principalKind: value.principalKind,
      audience: value.audience, coreId: value.coreId, operationId: value.operationId, itemKey: value.itemKey, requestSha256: bridgeContracts.platformBridgeSha256(value),
      scopeSha256: bridgeContracts.platformBridgeSha256(value.scope), fencingToken: lease.fencingToken, observedAt: new Date().toISOString() });
    const originalReceipt = async (value, previous) => {
      assert.equal(platformDepth, 0, "Release platform locks before consulting the original Core"); stats.originalReads++;
      return bridge.observeCoreLeaseOriginalForRenewal({ database: core, request: value, lease: previous,
        async readOriginalIn(tx, request, lease) {
          const identity = originalIdentity(request, lease);
          const physical = await crmData.readCrmCurrentPhysicalData(tx);
          if (!physical) return { ...identity, state: "unknown" };
          const repository = crmRepository.createPostgresCrmRepository(tx, request.tenantId, async () => { throw Error("Original lookup must not audit"); });
          const receipt = await repository.receipt(request.operationId);
          if (!receipt) return { ...identity, state: "not_recorded" }; // Only after actual complete physical/original table reads; outer reader fences the writer and DB clock.
          if (request.itemKey !== "default") return { ...identity, state: "unknown" }; // Original CRM settings produce only their explicit single item.
          return { ...identity, state: receipt.actorId === request.subjectId && receipt.fingerprint === request.payloadHash ? "recorded" : "unknown" };
        } });
    };
    const makeBackend = (leaseMs, renewal = originalReceipt) => bridge.createPlatformBridgeDataSource({ database: platformDatabase, users: identity, access,
      facts: [{ coreId: "crm", targetVersion: manifest.version, fact: "current-user", permissionCodes: [permission.code],
        read: async (_tx, _request, current) => ({ userId: current.id, tenantId: current.tenantId, permissions: current.permissions }) },
        bridge.createPlatformOriginalReceiptFact({ coreId: "crm", targetVersion: manifest.version, permissionCodes: [permission.code] })],
      operations: ["settings.update", "native.lease.control"].map(kind => ({ coreId: "crm", targetVersion: manifest.version, kind, permissionCodes: [permission.code] })),
      leaseKeys: keys, signingKeyId: "native-key", ...(leaseMs ? { leaseMs } : {}), originalReceipt: renewal });
    const backend = makeBackend(), transport = bridge.createInProcessPlatformBridge(backend);
    const request = operationId => ({ principalKind: "operator", audience: "operator", tenantId: tenant.id, subjectId: user.id, coreId: "crm", operationId, itemKey: "default", kind: "settings.update",
      targetVersion: manifest.version, payloadHash: hash("native:" + operationId), scope, startsNewBusiness: false });
    const run = work => withAuthorization(authorization, work), denied = error => ["denied", "version_conflict"].includes(error.code);
    const authenticated = await auth.resolveAccessContext(authorization); assert.ok(authenticated?.user.id === user.id);
    const principal = { tenantId: authenticated.user.tenantId, subjectId: authenticated.user.id, audience: "operator" };
    await core.$transaction(async tx => {
      const repository = crmRepository.createPostgresCrmRepository(tx, principal.tenantId, async () => { throw Error("Initialization must not create an update audit"); });
      await crmService.initializeCrmConfiguration(repository, principal, { timeZone: "UTC", defaultCurrency: "CNY" });
    });
    const materialByOperation = new Map(), issued = new Map();
    const businessRequest = (operationId, expectedRevision, timeZone = "Asia/Shanghai") => {
      const material = { timeZone, defaultCurrency: "CNY", operationId, expectedRevision };
      materialByOperation.set(operationId, material);
      return { ...request(operationId), payloadHash: hash(JSON.stringify([tenant.id, user.id, "settings.update", material])) };
    };
    const proofIn = async (tx, value) => {
      const repository = crmRepository.createPostgresCrmRepository(tx, value.tenantId, async () => { throw Error("Proof must be read-only"); });
      const original = await repository.receipt(value.operationId); if (!original) return;
      if (original.actorId !== value.subjectId || original.fingerprint !== value.payloadHash)
        throw new bridgeContracts.PlatformBridgeError("operation_conflict", "Original CRM actor/fingerprint mismatch");
      return { tenantId: value.tenantId, coreId: value.coreId, operationId: value.operationId, payloadHash: original.fingerprint,
        targetVersion: manifest.version, receiptReference: "crm_setting_operations:" + value.operationId,
        receipt: { operationId: original.operationId, settings: original.settings } };
    };
    const eventFor = proof => {
      const eventId = "crm_settings_" + proof.operationId, settings = proof.receipt.settings;
      const payload = { sourceTenantId: proof.tenantId, actorId: settings.updatedBy, revision: settings.revision,
        timeZone: settings.timeZone, defaultCurrency: settings.defaultCurrency };
      return { eventId, tenantId: proof.tenantId, coreId: "crm", operationId: proof.operationId, kind: "crm.settings.updated", itemKey: "default",
        payloadHash: outbox.postgresCoreOutboxPayloadHash(payload), payload,
        causalityChain: { rootEventId: eventId, causeEventId: null, depth: 0, eventIds: [] } };
    };
    const kind = { kind: "crm.settings.updated", fields: ["sourceTenantId", "actorId", "timeZone", "defaultCurrency"].map(id =>
      ({ id, type: "text", required: true, nullable: false, maxLength: 191 })).concat([{ id: "revision", type: "number", required: true, nullable: false }]),
      async confirmIn(tx, event) {
        const material = materialByOperation.get(event.operationId); assert.ok(material, "Only registered test materials may produce a settings outbox");
        const value = { ...request(event.operationId), payloadHash: hash(JSON.stringify([tenant.id, user.id, "settings.update", material])) };
        const proof = await proofIn(tx, value); assert.ok(proof); const original = eventFor(proof);
        assert.deepEqual(original, event); return { ...original, receiptReference: proof.receiptReference };
      } };
    const localOutbox = outbox.createPostgresCoreOutbox({ coreId: "crm", database: core, kinds: [kind] });
    const guard = original => Object.fromEntries(["read", "revalidate", "issueLease", "revalidateLease"].map(method => [method, async (...args) => {
      if (coreBusinessDepth) stats.rpcDuringCoreTransaction++; assert.equal(coreBusinessDepth, 0);
      if (method === "issueLease") stats.issueCalls++; if (method === "revalidateLease") stats.revalidateCalls++;
      const result = await original[method](...args); if (method === "issueLease") issued.set(args[0].operationId, result); return result;
    }]));
    const makeExecution = (selected = transport, loseAcknowledgement = false) => {
      const database = { async $transaction(work, options) {
        const result = await core.$transaction(async tx => { coreBusinessDepth++; stats.coreBusinessTransactions++;
          try { return await work(tx); } finally { coreBusinessDepth--; } }, options);
        if (loseAcknowledgement) throw Error("Injected loss of an already committed Core acknowledgement"); return result;
      } };
      return bridge.createPlatformIsolatedCoreExecution({ coreId: "crm", database, bridge: guard(selected), local, outbox: localOutbox,
        readOriginalIn: proofIn, outboxForOriginal: eventFor });
    };
    const businessWork = value => async (tx, lease) => {
      stats.businessWorks++; assert.ok(coreBusinessDepth > 0);
      const repository = crmRepository.createPostgresCrmRepository(tx, value.tenantId, async receipt => {
        stats.audits++; const proof = await proofIn(tx, value); assert.ok(proof); assert.equal(proof.receipt.operationId, receipt.operationId);
        await localOutbox.appendIn(tx, eventFor(proof));
      });
      const service = new crmService.CrmSettingsService({ async run(originalRequest, work) {
        assert.deepEqual(originalRequest.principal, principal); assert.equal(originalRequest.permission, "manage");
        await localNative.checkIn(tx, value, lease); if (originalRequest.mutation) await repository.lockSettings();
        const result = await work(repository, { tenantId: lease.tenantId, userId: lease.subjectId });
        await localNative.checkIn(tx, value, lease); return result;
      } });
      await service.update(principal, materialByOperation.get(value.operationId));
    };
    const observed = await observe(platform).read();
    if (!observed.dataCapabilities.length) {
      const structure = installed("@rental-os/platform-core-host/postgres-structure"), expected = structure.postgresStructureFromMigrations([bridgeMaterial.sql.toString()]);
      const columns = await platform.$queryRaw`SELECT c.relname AS "tableName", a.attname AS name, pg_catalog.format_type(a.atttypid,a.atttypmod) AS type,
        NOT a.attnotnull AS nullable, pg_catalog.pg_get_expr(d.adbin,d.adrelid) AS "defaultValue" FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
        LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE n.nspname=current_schema()
        AND c.relname IN ('platform_execution_leases','platform_authority_epochs','platform_bridge_nonces') ORDER BY c.relname,a.attnum`;
      const checks = await platform.$queryRaw`SELECT t.relname AS "tableName", c.conname AS name, pg_catalog.pg_get_constraintdef(c.oid) AS clause
        FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_class t ON t.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
        WHERE n.nspname=current_schema() AND c.contype='c' AND t.relname IN ('platform_execution_leases','platform_authority_epochs','platform_bridge_nonces')`;
      for (const table of expected) {
        for (const field of table.columns) {
          const actual = columns.find(value => value.tableName === table.name && value.name === field.name);
          if (!actual || structure.postgresColumnType(actual.type) !== field.type || actual.nullable !== field.nullable
            || structure.postgresColumnDefault(field.type,actual.defaultValue) !== field.defaultValue)
            t.diagnostic(JSON.stringify({ physicalColumnMismatch: { table: table.name, column: field.name, expected: field, actual } }));
        }
        for (const check of table.checks) {
          const actual = checks.find(value => value.tableName === table.name && value.name === check.name);
          if (!actual || !structure.postgresCheckShape(check.clause) || structure.postgresCheckShape(actual.clause) !== structure.postgresCheckShape(check.clause))
            t.diagnostic(JSON.stringify({ physicalCheckMismatch: { table: table.name, expected: check, actual } }));
        }
      }
    }
    t.diagnostic(JSON.stringify({ observedOwners: { platform: Boolean(observed.platform), cores: observed.cores.map(value => value.coreId),
      capabilities: observed.dataCapabilities.map(value => value.capabilityId) }, directPhysical: {
      crm: Boolean(await crmData.readCrmCurrentPhysicalData(core)), bridge: Boolean(await bridgePlan.readPhysical(platform)) } }));
    assert.ok(observed.platform && observed.cores.length === 1 && observed.dataCapabilities.length === 1);
    await catalogue({ observations: observe(platform) }).availability.requireAvailable("crm", tenant.id);
    t.diagnostic(JSON.stringify({ serverVersion: version, prisma: "5.22.0", database: database.name,
      platformRole: roles[0].name, coreRole: roles[1].name, platformModels: platformModels.length, coreModels: coreModels.length,
      metadataRegistration: true, schemaChanged: "platform generator.output only; Core-only actual DDL scalars/keys/indexes, without ORM relation navigation",
      coreIntrospectionExit: 0, originalCoreOrmGenerationExit: originalCoreGenerationFailure.status, coreRawSqlProjectionGenerationExit: 0,
      platformSha256: hash(foundation), bridgeSha256: bridgeMaterial.sha256, crmSha256: crmMaterials.map(item => item.sha256),
      outboxMigrationSha256: hash(outbox.postgresCoreOutboxMigration("crm")), watermarkMigrationSha256: hash(watermarkMigration),
      availability: "actual original ledger and physical data plans" }));
    const expire = async lease => { const delay = Math.max(1, Date.parse(lease.expiresAt) - Date.now() + 20);
      assert.ok(delay <= 30020); await new Promise(resolve => setTimeout(resolve, delay)); };
    await t.test("two app roles/pools cannot read the other schema; original Auth resolves the real session", async () => {
      const context = await auth.resolveAccessContext(authorization); assert.ok(context?.accessSession && context.user.id === user.id && context.user.permissions.includes(permission.code));
      await assert.rejects(() => core.$queryRaw`SELECT id FROM platform."User"`, error => error.meta?.code === "42501");
      await assert.rejects(() => platform.$queryRaw`SELECT tenant_id FROM core_crm.crm_settings`, error => error.meta?.code === "42501");
    });
    await t.test("original lease receipt repeats unchanged and refuses a different payload", async () => {
      const value = request("lease.same"); const lease = await run(() => transport.issueLease(value)); await run(() => transport.revalidateLease(lease));
      const repeated = await run(() => transport.issueLease(value)); assert.ok(repeated.leaseId === lease.leaseId); assert.equal(repeated.fencingToken, lease.fencingToken);
      assert.equal(lease.signature.length, 128); assert.equal(lease.principalKind, "operator"); assert.equal(lease.audience, "operator");
      assert.ok(lease.authorityEpoch > 0); assert.equal(lease.scopeSha256, bridgeContracts.platformBridgeSha256(scope));
      await assert.rejects(() => run(() => transport.issueLease({ ...value, payloadHash: hash("changed") })), error => error.code === "operation_conflict");
    });
    await t.test("current permission revocation and account disable block lease validation and new issue", async () => {
      const lease = await run(() => transport.issueLease(request("lease.permission")));
      await platform.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: permission.id } });
      await assert.rejects(() => run(() => transport.revalidateLease(lease)), denied); await assert.rejects(() => run(() => transport.issueLease(request("lease.permission.denied"))), denied);
      await platform.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
      const active = await run(() => transport.issueLease(request("lease.disabled"))); await platform.user.update({ where: { id: user.id }, data: { isActive: false } });
      assert.equal(await auth.resolveAccessContext(authorization), undefined); await assert.rejects(() => run(() => transport.revalidateLease(active)), denied);
      await platform.user.update({ where: { id: user.id }, data: { isActive: true } });
    });
    await t.test("binding revision changes invalidate the original lease; expired receipts never renew", async () => {
      const lease = await run(() => transport.issueLease(request("lease.binding")));
      await platform.$executeRaw`UPDATE platform_core_bindings SET revision=revision+1 WHERE tenant_id=${tenant.id} AND core_id=${"crm"}`;
      await assert.rejects(() => run(() => transport.revalidateLease(lease)), error => error.code === "version_conflict");
      const short = bridge.createInProcessPlatformBridge(makeBackend(1000, async () => { throw Error("Explicit absent original receipt source"); }));
      const value = request("lease_expired"), timed = await run(() => short.issueLease(value)); await expire(timed);
      await assert.rejects(() => run(() => short.revalidateLease(timed)), error => error.code === "lease_expired");
      await assert.rejects(() => run(() => short.issueLease(value)), error => error.code === "unknown");
    });
    await t.test("platform pool failure is unavailable while the independent Core pool remains usable", async () => {
      await platform.$disconnect(); sql("ALTER ROLE " + quote(roles[0].name) + " NOLOGIN;");
      try { await assert.rejects(() => run(() => transport.issueLease(request("lease.platform.offline"))), error => error.code === "unavailable");
        assert.ok(Array.isArray(await core.$queryRaw`SELECT tenant_id FROM crm_settings`));
      } finally { sql("ALTER ROLE " + quote(roles[0].name) + " LOGIN;"); await platform.$connect(); }
    });
    await t.test("actual migration ledger drift closes deployment availability", async () => {
      const migration = crmMaterials[0], name = deployment.corePrismaMigrationName("crm", migration.id);
      await core.$executeRaw`UPDATE "_prisma_migrations" SET checksum=${"0".repeat(64)} WHERE migration_name=${name}`;
      try { await assert.rejects(() => catalogue({ observations: observe(platform) }).availability.requireAvailable("crm", tenant.id),
        error => error.code === "core_unavailable"); }
      finally { await core.$executeRaw`UPDATE "_prisma_migrations" SET checksum=${migration.sha256} WHERE migration_name=${name}`; }
      await catalogue({ observations: observe(platform) }).availability.requireAvailable("crm", tenant.id);
    });
    const { sqltag } = installed("@prisma/client/runtime/library");
    const nativeSql = (parts, ...values) => sqltag(Object.assign(parts, { raw: [...parts] }), ...values);
    const watermarkQuery = (value, suffix = "") => nativeSql(['SELECT "requestSha256","scopeSha256","fencingToken","leaseSha256" FROM '
      + quote(watermarkOperation[0]) + ' WHERE "tenantId"=', ' AND "subjectId"=', ' AND "principalKind"=', ' AND "audience"=',
      ' AND "operationId"=', ' AND "itemKey"=', suffix], value.tenantId, value.subjectId, value.principalKind, value.audience, value.operationId, value.itemKey);
    await t.test("expired original operation renews with a trusted negative, including expiry before local prepare", async () => {
      const selected = bridge.createInProcessPlatformBridge(makeBackend(1200)), value = request("renew_prepared");
      const first = await run(() => selected.issueLease(value)); await localNative.prepare(first); await expire(first);
      const renewed = await run(() => selected.issueLease(value));
      assert.equal(renewed.requestSha256, first.requestSha256); assert.equal(renewed.scopeSha256, first.scopeSha256);
      assert.ok(renewed.fencingToken > first.fencingToken); assert.notEqual(renewed.leaseId, first.leaseId);
      await localNative.prepare(renewed); await core.$transaction(tx => localNative.checkIn(tx, value, renewed));
      await assert.rejects(() => core.$transaction(tx => localNative.checkIn(tx, value, first)), error => error.code === "version_conflict");
      await assert.rejects(() => run(() => selected.revalidateLease(first)), error => error.code === "lease_expired");
      const unprepared = request("renew_never_prepared"), issuedOnly = await run(() => selected.issueLease(unprepared));
      assert.deepEqual(await core.$queryRaw(watermarkQuery(unprepared)), []); await expire(issuedOnly);
      const next = await run(() => selected.issueLease(unprepared)); assert.ok(next.fencingToken > issuedOnly.fencingToken);
      assert.equal(next.requestSha256, issuedOnly.requestSha256); assert.equal(next.operationId, issuedOnly.operationId);
      await assert.rejects(() => localNative.prepare(issuedOnly), error => error.code === "lease_expired");
      await localNative.prepare(next); await core.$transaction(tx => localNative.checkIn(tx, unprepared, next));
    });
    await t.test("a live original writer yields unknown; revoked current permission never renews", async () => {
      const selected = bridge.createInProcessPlatformBridge(makeBackend(1200)), value = request("renew_writer_unknown");
      const first = await run(() => selected.issueLease(value)); await localNative.prepare(first); await expire(first);
      const secondCore = new CorePrismaClient({ datasourceUrl: roleUrl(1, "core_crm") }); clients.push(secondCore); await secondCore.$connect();
      let unlock, locked;
      const ready = new Promise(resolve => { locked = resolve; });
      const holder = secondCore.$transaction(async tx => {
        const rows = await tx.$queryRaw(watermarkQuery(value, " FOR UPDATE")); assert.equal(rows.length, 1);
        await new Promise(resolve => { unlock = resolve; locked(); });
      }, { timeout: 10000 });
      try {
        await Promise.race([ready, holder.then(() => { throw Error("Original writer ended before locking"); })]);
        await assert.rejects(() => run(() => selected.issueLease(value)), error => error.code === "unknown");
        const rows = await platform.$queryRaw`SELECT lease FROM platform_execution_leases WHERE "tenantId"=${tenant.id} AND "coreId"=${"crm"} AND "operationId"=${value.operationId} AND "itemKey"=${value.itemKey}`;
        assert.equal(rows[0].lease.leaseId, first.leaseId); assert.equal(rows[0].lease.fencingToken, first.fencingToken);
      } finally { if (unlock) unlock(); await holder; }
      const revoked = request("renew_revoked"), original = await run(() => selected.issueLease(revoked)); await expire(original);
      await platform.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: permission.id } });
      const reads = stats.originalReads;
      try { await assert.rejects(() => run(() => selected.issueLease(revoked)), denied); assert.equal(stats.originalReads, reads);
        const rows = await platform.$queryRaw`SELECT lease FROM platform_execution_leases WHERE "tenantId"=${tenant.id} AND "coreId"=${"crm"} AND "operationId"=${revoked.operationId} AND "itemKey"=${revoked.itemKey}`;
        assert.equal(rows[0].lease.leaseId, original.leaseId); }
      finally { await platform.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } }); }
    });
    await t.test("same operation independently signs distinct items/materials/scopes; only the expired item renews and wrong-item negative is rejected", async () => {
      // Scope/operation declarations here are control-only test metadata. The
      // real CRM settings service below remains tenant scoped and single item.
      const scoped = { tenantId: tenant.id, coreId: "crm", container: { type: "workspace", id: "native-lease-scope" } };
      const scopedHash = hash(host.coreBindingScopeKey(scoped));
      await platform.$executeRaw`INSERT INTO platform_core_bindings VALUES (${tenant.id},${"crm"},${scopedHash},
        ${scoped.container.type},${scoped.container.id},${"native-item-binding"},${1},${manifest.data.version})`;
      const one = { ...request("native_item_fanout"), kind: "native.lease.control", itemKey: "mapping-one:step.one", payloadHash: hash("native-item-one") };
      const two = { ...one, itemKey: "mapping-one:step.two", payloadHash: hash("native-item-two"), scope: scoped };
      const short = bridge.createInProcessPlatformBridge(makeBackend(1500)), long = bridge.createInProcessPlatformBridge(makeBackend(10000));
      const first = await run(() => short.issueLease(one)), second = await run(() => long.issueLease(two));
      assert.notEqual(first.requestSha256, second.requestSha256); assert.notEqual(first.scopeSha256, second.scopeSha256);
      assert.equal(first.itemKey, one.itemKey); assert.equal(second.itemKey, two.itemKey); assert.ok(second.fencingToken > first.fencingToken);
      await localNative.prepare(first); await localNative.prepare(second);
      await core.$transaction(async tx => { await localNative.checkIn(tx, one, first); await localNative.checkIn(tx, two, second); });
      assert.deepEqual(await run(() => short.issueLease(one)), first); assert.deepEqual(await run(() => long.issueLease(two)), second);
      await assert.rejects(() => run(() => short.issueLease({ ...one, payloadHash: hash("changed-one-item") })), error => error.code === "operation_conflict");
      await expire(first); const beforeSecond = await core.$queryRaw(watermarkQuery(two)); assert.equal(beforeSecond.length, 1);
      const wrong = bridge.createInProcessPlatformBridge(makeBackend(1500, async (value, previous) => {
        const original = await originalReceipt(value, previous); assert.equal(original.state, "not_recorded");
        return { ...original, itemKey: two.itemKey }; // Tamper only the returned item after a real fenced PG negative observation.
      }));
      await assert.rejects(() => run(() => wrong.issueLease(one)), error => error.code === "unknown");
      const unchanged = await platform.$queryRaw`SELECT lease FROM platform_execution_leases WHERE "tenantId"=${tenant.id}
        AND "coreId"=${"crm"} AND "operationId"=${one.operationId} AND "itemKey"=${one.itemKey}`;
      assert.deepEqual(unchanged[0].lease, first);
      const renewed = await run(() => short.issueLease(one)); assert.ok(renewed.fencingToken > second.fencingToken);
      assert.equal(renewed.itemKey, one.itemKey); assert.equal(renewed.requestSha256, first.requestSha256); assert.equal(renewed.scopeSha256, first.scopeSha256);
      await localNative.prepare(renewed); await core.$transaction(async tx => {
        await localNative.checkIn(tx, one, renewed); await localNative.checkIn(tx, two, second);
      });
      assert.deepEqual(await run(() => long.issueLease(two)), second); await run(() => long.revalidateLease(second));
      assert.deepEqual(await core.$queryRaw(watermarkQuery(two)), beforeSecond);
      await assert.rejects(() => core.$transaction(tx => localNative.checkIn(tx, { ...one, itemKey: two.itemKey }, renewed)), error => error.code === "operation_conflict");
      await assert.rejects(() => core.$transaction(tx => localNative.checkIn(tx, one, first)), error => error.code === "version_conflict");
      const items = await platform.$queryRaw`SELECT "itemKey",lease FROM platform_execution_leases WHERE "tenantId"=${tenant.id}
        AND "coreId"=${"crm"} AND "operationId"=${one.operationId} ORDER BY "itemKey"`;
      assert.deepEqual(items, [{ itemKey: one.itemKey, lease: renewed }, { itemKey: two.itemKey, lease: second }]);
    });
    const originalReader = selected => bridge.createPlatformCoreOriginalReader({ coreId: "crm", targetVersion: manifest.version, database: core, bridge: guard(selected) });
    const originalKey = value => ({ tenantId: value.tenantId, subjectId: value.subjectId, coreId: value.coreId, operationId: value.operationId });
    const eventKey = value => ({ eventId: "crm_settings_" + value.operationId, tenantId: value.tenantId, coreId: value.coreId,
      operationId: value.operationId, kind: kind.kind, itemKey: "default" });
    await t.test("original CRM service saves settings, operations and item outbox in one Core transaction; repeat is read-only and rollback is atomic", async () => {
      const value = businessRequest("native_settings_commit", 1), execution = makeExecution(), works = stats.businessWorks;
      const result = await run(() => execution.run(value, businessWork(value)));
      assert.equal(result.state, "committed"); assert.equal(result.delivery, "pending"); assert.equal(result.duplicate, false);
      assert.equal(result.receipt.settings.revision, 2); assert.equal(stats.businessWorks, works + 1);
      const original = await proofIn(core, value), event = await localOutbox.read(eventKey(value));
      assert.deepEqual(result.receipt, original.receipt); assert.equal(event.state, "pending"); assert.equal(event.itemKey, "default");
      assert.equal(event.operationReceiptReference, original.receiptReference);
      const repeated = await run(() => execution.run(value, async () => { throw Error("Duplicate must not invoke original business work"); }));
      assert.equal(repeated.duplicate, true); assert.deepEqual(repeated.receipt, result.receipt); assert.equal(stats.businessWorks, works + 1);
      await assert.rejects(() => run(() => execution.run({ ...value, payloadHash: hash("different-native-material") }, businessWork(value))),
        error => error.code === "operation_conflict");
      const failed = businessRequest("native_settings_rollback", 2, "UTC");
      await assert.rejects(() => run(() => execution.run(failed, async (tx, lease) => {
        await businessWork(failed)(tx, lease); throw Error("Explicit rollback after the original audit appended the outbox");
      })), error => error.message === "Explicit rollback after the original audit appended the outbox");
      assert.equal(await proofIn(core, failed), undefined); assert.equal(await localOutbox.read(eventKey(failed)), null);
      const repository = crmRepository.createPostgresCrmRepository(core, tenant.id, async () => { throw Error("Read must not audit"); });
      assert.equal((await repository.settings()).revision, 2); assert.equal(stats.rpcDuringCoreTransaction, 0);
      assert.ok(stats.localPrepares >= 3 && stats.localChecks >= 4 && stats.audits >= 2);
    });
    await t.test("lost Core COMMIT acknowledgement is unknown; original read remains available after Core disable and never renews recorded work", async () => {
      const selected = bridge.createInProcessPlatformBridge(makeBackend(1800)), value = businessRequest("native_settings_ack_loss", 2, "UTC");
      await assert.rejects(() => run(() => makeExecution(selected, true).run(value, businessWork(value))), error => error.code === "unknown");
      const works = stats.businessWorks, reader = originalReader(selected);
      const read = () => run(() => reader.read(originalKey(value), async (tx, key) => {
        assert.equal(key.operationId, value.operationId); const proof = await proofIn(tx, value); assert.ok(proof);
        const rows = await tx.$queryRaw`SELECT "eventId","state","itemKey","operationReceiptReference" FROM crm_outbox
          WHERE "tenantId"=${tenant.id} AND "coreId"=${"crm"} AND "operationId"=${value.operationId} AND "kind"=${kind.kind} AND "itemKey"=${"default"}`;
        assert.equal(rows.length, 1); assert.equal(rows[0].operationReceiptReference, proof.receiptReference);
        return { receipt: proof.receipt, event: rows[0] };
      }));
      const recovered = await read(); assert.equal(recovered.receipt.settings.revision, 3); assert.equal(recovered.event.state, "pending");
      await platform.$executeRaw`UPDATE platform_tenant_core_grants SET state=${"disabled"},revision=revision+1 WHERE tenant_id=${tenant.id} AND core_id=${"crm"}`;
      try { assert.deepEqual(await read(), recovered); }
      finally { await platform.$executeRaw`UPDATE platform_tenant_core_grants SET state=${"enabled"},revision=revision+1 WHERE tenant_id=${tenant.id} AND core_id=${"crm"}`; }
      await assert.rejects(() => run(() => reader.read(originalKey(value), tx => tx.$queryRaw`UPDATE crm_settings SET revision=revision
        WHERE tenant_id=${tenant.id} RETURNING revision`)), error => error.meta?.code === "25006");
      await platform.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: permission.id } });
      try { await assert.rejects(read, denied); }
      finally { await platform.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } }); }
      const originalLease = issued.get(value.operationId); assert.ok(originalLease); await expire(originalLease);
      await assert.rejects(() => run(() => selected.issueLease(value)), error => error.code === "operation_conflict");
      assert.equal(stats.businessWorks, works); assert.equal((await localOutbox.read(eventKey(value))).state, "pending");
    });
    await t.test("native signed HTTP lost lease response is unknown and recovery reads only the original operation key", async () => {
      const selectedBackend = makeBackend(1800), node = { nodeId: "native-core-crm", keyId: "native-wire-key", secret: randomBytes(32), coreIds: ["crm"] };
      const endpoint = bridge.createPlatformBridgeEndpoint({ backend: selectedBackend, nodes: [node],
        replay: bridge.createPostgresPlatformBridgeReplayStore(platform), withAuthorization });
      const listener = createServer(bridge.createPlatformBridgeHttpHandler(endpoint)); listeners.push(listener);
      listener.listen(0, "127.0.0.1"); await once(listener, "listening");
      let issueRequests = 0;
      const remote = bridge.createRemotePlatformBridge({ endpoint: "http://127.0.0.1:" + listener.address().port + "/internal/platform/bridge",
        allowLoopbackHttp: true, node, authorization: () => authorization, timeoutMs: 5000,
        async fetcher(url, init) { const response = await fetch(url, init);
          if (JSON.parse(init.body).operation === "issueLease") { issueRequests++; await response.arrayBuffer(); throw Error("Injected lost response after real HTTP/PG lease commit"); }
          return response;
        } });
      try {
        const value = request("native_http_lost_lease"), works = stats.businessWorks;
        await assert.rejects(() => makeExecution(remote).run(value, async () => { throw Error("Unknown lease cannot start a Core write"); }), error => error.code === "unknown");
        const rows = await platform.$queryRaw`SELECT lease,"requestSha256" FROM platform_execution_leases WHERE "tenantId"=${tenant.id} AND "coreId"=${"crm"} AND "operationId"=${value.operationId} AND "itemKey"=${value.itemKey}`;
        assert.equal(rows.length, 1); assert.equal(rows[0].requestSha256, bridgeContracts.platformBridgeSha256(value));
        const receipt = await originalReader(remote).read(originalKey(value), tx => proofIn(tx, value)); assert.equal(receipt, undefined);
        assert.equal(await localOutbox.read(eventKey(value)), null); assert.equal(issueRequests, 1); assert.equal(stats.businessWorks, works);
      } finally { listener.closeAllConnections(); await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve())); }
    });
    assert.equal(stats.rpcDuringCoreTransaction, 0);
    t.diagnostic(JSON.stringify({ ...stats, signing: "Ed25519 public local verifier / original private platform key, 128-hex",
      renewal: "actual CRM receipt and complete physical data; Core writer NOWAIT exclusion and PG clock",
      driver: "PrismaClient 5.22.0: complete 75-model platform client and Core-only scalar/index client; distinct restricted roles/pools",
      faultInjection: "after actual Core commit / after actual native HTTP lease response; no SQL result simulation" }));
  } finally {
    try { await cleanup(); t.diagnostic(JSON.stringify({ databasesRemoved: databases.map(item => item.name), rolesRemoved: roles.map(item => item.name), generatedClientRemoved: true, temporaryRemoved: true })); }
    finally { process.removeListener("SIGINT", interrupt); process.removeListener("SIGTERM", interrupt); }
  }
});

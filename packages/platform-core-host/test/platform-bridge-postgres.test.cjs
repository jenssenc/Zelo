"use strict";
/** Explicit Prisma5.22/PG17 platform bridge regression. Apply the exact
 * platform/bridge/CRM baselines in isolated schemas and use two app roles/pools.
 * Registration/release identities are fixture metadata; availability, Auth,
 * principals, grants, bindings and lease receipts use actual data and services.
 * Only generator.output changes in the copied platform schema. Every exit
 * disconnects clients, drops this run's marker-bound database/roles and client.
 * Run ZELO_BRIDGE_PG_SMOKE=1 node --test <this file>. Never print credentials. */
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { test } = require("node:test"), { createHash, randomBytes, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process"), { createRequire } = require("node:module");
const root = fs.realpathSync(path.resolve(__dirname, "../../.."));
const task = path.join(root, "output/.tmp/pg-10-dnd-boundaries/bridge-tests");
const psql = "/Applications/Postgres.app/Contents/Versions/17/bin/psql", administrator = "xiaojinpeng";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const base = "403cc53650100c024e0e11ac99e0fb6efbc89988";
const quote = value => { assert.match(value, /^[a-z][a-z0-9_]{0,62}$/); return '"' + value + '"'; };

test("platform Bridge: actual Auth, original data plans and current lease validation with Prisma 5.22 on PG17", { timeout: 180000 }, async t => {
  assert.equal(process.env.ZELO_BRIDGE_PG_SMOKE, "1", "Explicit ZELO_BRIDGE_PG_SMOKE=1 is required");
  assert.equal(fs.existsSync(task), false); assert.equal(fs.realpathSync(path.dirname(task)), path.dirname(task));
  const roles = [], databases = [], clients = []; let directoryCreated = false, cleanupPromise;
  const empty = path.join(task, "no-user-config"), temporary = path.join(task, "tmp");
  const environment = { PATH: process.env.PATH, PGPASSFILE: empty, PGSERVICEFILE: empty, PGCONNECT_TIMEOUT: "5", PGOPTIONS: "-c TimeZone=UTC" };
  const adminArgs = ["-X", "-q", "-A", "-t", "-h", "127.0.0.1", "-p", "5432", "-U", administrator, "--set=ON_ERROR_STOP=1"];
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
    } catch (error) { failures.push(error); }
    if (failures.length) throw new AggregateError(failures, "Bridge test cleanup failed");
  })();
  const interrupt = () => { void cleanup().finally(() => process.exit(130)); };
  process.once("SIGINT", interrupt); process.once("SIGTERM", interrupt);
  try {
    fs.mkdirSync(task); directoryCreated = true; fs.mkdirSync(temporary); fs.writeFileSync(empty, "", { mode: 0o600 });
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
    sql("BEGIN;\n" + crmMaterials.map(item => item.bytes.toString()).join("\n") + "\n" + outbox.postgresCoreOutboxMigration("crm") + "\n" + journal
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
    const roleUrl = (index, schema) => "postgresql://" + roles[index].name + "@127.0.0.1:5432/" + database.name + "?schema=" + schema + "&connection_limit=1&connect_timeout=3";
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
    assert.ok(platformModels.includes("User") && platformModels.includes("AuthSession"));
    assert.ok(coreModels.length && ["User", "Tenant", "Role", "AuthSession", "OrganizationUnit"].every(name => !coreModels.includes(name)),
      "The Core-only client must not contain platform Auth models");
    const tenant = await platform.tenant.create({ data: { code: "bridge-native", name: "Bridge native" } });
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
    const makeBackend = leaseMs => bridge.createPlatformBridgeDataSource({ database: platform, users: identity, access,
      facts: [{ coreId: "crm", targetVersion: manifest.version, fact: "current-user", permissionCodes: [permission.code],
        read: async (_tx, _request, current) => ({ userId: current.id, tenantId: current.tenantId, permissions: current.permissions }) }],
      operations: [{ coreId: "crm", targetVersion: manifest.version, kind: "settings.update", permissionCodes: [permission.code] }],
      leaseKeys: new Map([["native-key", randomBytes(32)]]), signingKeyId: "native-key", ...(leaseMs ? { leaseMs } : {}) });
    const backend = makeBackend(), transport = bridge.createInProcessPlatformBridge(backend);
    const request = operationId => ({ tenantId: tenant.id, subjectId: user.id, coreId: "crm", operationId, kind: "settings.update",
      targetVersion: manifest.version, payloadHash: hash("native:" + operationId), scope, startsNewBusiness: false });
    const run = work => withAuthorization(authorization, work), denied = error => ["denied", "version_conflict"].includes(error.code);
    const observed = await observe(platform).read(); assert.ok(observed.platform && observed.cores.length === 1 && observed.dataCapabilities.length === 1);
    await catalogue({ observations: observe(platform) }).availability.requireAvailable("crm", tenant.id);
    t.diagnostic(JSON.stringify({ serverVersion: version, prisma: "5.22.0", database: database.name,
      platformRole: roles[0].name, coreRole: roles[1].name, platformModels: platformModels.length, coreModels: coreModels.length,
      metadataRegistration: true, schemaChanged: "platform generator.output only; Core-only actual DDL scalars/keys/indexes, without ORM relation navigation",
      coreIntrospectionExit: 0, originalCoreOrmGenerationExit: originalCoreGenerationFailure.status, coreRawSqlProjectionGenerationExit: 0,
      platformSha256: hash(foundation), bridgeSha256: bridgeMaterial.sha256, crmSha256: crmMaterials.map(item => item.sha256), availability: "actual original ledger and physical data plans" }));
    await t.test("two app roles/pools cannot read the other schema; original Auth resolves the real session", async () => {
      const context = await auth.resolveAccessContext(authorization); assert.ok(context?.accessSession && context.user.id === user.id && context.user.permissions.includes(permission.code));
      await assert.rejects(() => core.$queryRaw`SELECT id FROM platform."User"`, error => error.meta?.code === "42501");
      await assert.rejects(() => platform.$queryRaw`SELECT tenant_id FROM core_crm.crm_settings`, error => error.meta?.code === "42501");
    });
    await t.test("original lease receipt repeats unchanged and refuses a different payload", async () => {
      const value = request("lease.same"); const lease = await run(() => transport.issueLease(value)); await run(() => transport.revalidateLease(lease));
      const repeated = await run(() => transport.issueLease(value)); assert.ok(repeated.leaseId === lease.leaseId); assert.equal(repeated.fencingToken, lease.fencingToken);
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
      const short = bridge.createInProcessPlatformBridge(makeBackend(150)); const value = request("lease.expired"), timed = await run(() => short.issueLease(value));
      await new Promise(resolve => setTimeout(resolve, 220));
      await assert.rejects(() => run(() => short.revalidateLease(timed)), error => error.code === "lease_expired");
      await assert.rejects(() => run(() => short.issueLease(value)), error => error.code === "lease_expired");
    });
    await t.test("platform pool failure is unavailable while the independent Core pool remains usable", async () => {
      await platform.$disconnect(); sql("ALTER ROLE " + quote(roles[0].name) + " NOLOGIN;");
      try { await assert.rejects(() => run(() => transport.issueLease(request("lease.platform.offline"))), error => error.code === "unavailable");
        assert.ok(Array.isArray(await core.$queryRaw`SELECT tenant_id FROM crm_settings`));
      } finally { sql("ALTER ROLE " + quote(roles[0].name) + " LOGIN;"); await platform.$connect(); }
    });
  } finally {
    try { await cleanup(); t.diagnostic(JSON.stringify({ databasesRemoved: databases.map(item => item.name), rolesRemoved: roles.map(item => item.name), generatedClientRemoved: true, temporaryRemoved: true })); }
    finally { process.removeListener("SIGINT", interrupt); process.removeListener("SIGTERM", interrupt); }
  }
});

"use strict";
/** Explicit PG17 outbox regression. Original source is strictly emitted in
 * memory, Core/target stores use real PREPARE and separate owned databases.
 * Bridge mappings/permissions and probe business tables are TEST metadata,
 * not production Auth or a remote Core implementation. No SQL result is faked.
 * Run ZELO_OUTBOX_PG_SMOKE=1 node --test <this file>. Every exit drops only
 * this run's marker-bound zelo_pg_pm_* databases and removes its task directory. */
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { test } = require("node:test"), { createHash, randomBytes, randomUUID } = require("node:crypto");
const { createRequire } = require("node:module"), { execFileSync } = require("node:child_process");
const root = fs.realpathSync(path.resolve(__dirname, "../../.."));
const task = path.join(root, `output/.tmp/pg10-outbox-${process.pid}`);
const options = { isolationLevel: "Serializable", maxWait: 2500, timeout: 5000 };
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const defaultMacPsql = "/Applications/Postgres.app/Contents/Versions/17/bin/psql";
const psql = process.env.ZELO_PG_TEST_PSQL ?? (fs.existsSync(defaultMacPsql) ? defaultMacPsql : "psql");
const user = process.env.ZELO_PG_TEST_USER ?? process.env.PGUSER ?? process.env.USER ?? "postgres";
const pgHost = process.env.ZELO_PG_TEST_HOST ?? "127.0.0.1";
const pgPort = process.env.ZELO_PG_TEST_PORT ?? "5432";
const coreId = "probe", tenantId = "tenant-one";
const sourceFile = path.join(root, "packages/core-host/src/postgres-outbox.ts");

function compile() {
  const installed = createRequire(path.join(root, "node_modules/typescript/package.json")), ts = installed("typescript");
  assert.ok(fs.realpathSync(installed.resolve("typescript")).startsWith(root + path.sep));
  const { createControllerSourceLoader } = require("../../../scripts/controller-sources.cjs");
  const loader = createControllerSourceLoader(root, path.join(root, "node_modules"));
  const compiler = { strict: true, skipLibCheck: true, esModuleInterop: true, experimentalDecorators: true,
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10,
    types: ["node"], typeRoots: [path.join(root, "node_modules/@types")], rootDir: root, outDir: path.join(task, "memory"),
    paths: { "@rental-os/core-contracts": [path.join(root, "packages/core-contracts/src/index.ts")],
      "@rental-os/core-contracts/events": [path.join(root, "packages/core-contracts/src/events.ts")] } };
  const emitted = new Map(), host = ts.createCompilerHost(compiler); host.writeFile = (file, content) => emitted.set(file, content);
  const program = ts.createProgram([sourceFile], compiler, host), diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(diagnostics.length, 0, diagnostics.map(item => ts.flattenDiagnosticMessageText(item.messageText, "\n")).join("\n"));
  const result = program.emit(); assert.equal(result.emitSkipped, false); assert.equal(result.diagnostics.length, 0);
  const javascript = emitted.get(path.join(task, "memory/packages/core-host/src/postgres-outbox.js")); assert.ok(javascript);
  const module = { exports: {} };
  const requireSource = specifier => {
    const selected = loader.resolveSource(sourceFile, specifier, true);
    return selected ? loader.load(selected) : installed(specifier);
  };
  new Function("require", "module", "exports", javascript)(requireSource, module, module.exports);
  return { api: module.exports, compiler: ts.version, sourceSha256: hash(fs.readFileSync(sourceFile)), diskCompilerOutputs: 0 };
}

test("Core outbox: original local transaction, fenced dispatch and receipt-only recovery on PostgreSQL 17", { timeout: 180000 }, async t => {
  assert.equal(process.env.ZELO_OUTBOX_PG_SMOKE, "1", "Real PostgreSQL test requires explicit ZELO_OUTBOX_PG_SMOKE=1");
  assert.equal(fs.existsSync(task), false, "Do not overwrite another task directory");
  for (let parent = path.dirname(task); parent !== root; parent = path.dirname(parent))
    if (fs.existsSync(parent)) assert.equal(fs.lstatSync(parent).isSymbolicLink(), false);
  fs.mkdirSync(task, { recursive: true });
  const empty = path.join(task, "no-user-config"), temporary = path.join(task, "tmp");
  const environment = { PATH: process.env.PATH, PGPASSWORD: process.env.ZELO_PG_TEST_PASSWORD ?? "", PGPASSFILE: empty, PGSERVICEFILE: empty, PGCONNECT_TIMEOUT: "5", PGOPTIONS: "-c TimeZone=UTC" };
  const args = ["-X", "-q", "-A", "-t", "-h", pgHost, "-p", pgPort, "-U", user, "--set=ON_ERROR_STOP=1", "--set=VERBOSITY=sqlstate"];
  const execute = (sql, database = "postgres", schema = "public") => execFileSync(psql, [...args, "-d", database], {
    cwd: root, env: { ...environment, PGOPTIONS: "-c TimeZone=UTC -c search_path=" + schema + ",pg_catalog" },
    input: sql, encoding: "utf8", timeout: 15000, maxBuffer: 1048576 }).trim();
  const records = [];
  const readDatabase = record => {
    const json = execute("SELECT json_build_object('owner',pg_get_userbyid(datdba),'marker',shobj_description(oid,'pg_database'))::text"
      + " FROM pg_catalog.pg_database WHERE datname='" + record.name + "';"); return json ? JSON.parse(json) : null;
  };
  const owns = (record, row) => row?.owner === user && row.marker === record.marker;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    const failures = [];
    try {
      for (const record of [...records].reverse()) {
        try {
          const row = readDatabase(record); if (owns(record, row)) record.claimed = true;
          if (record.claimed && row) {
            assert.ok(owns(record, row), "Database ownership changed"); execute('DROP DATABASE "' + record.name + '" WITH (FORCE);');
          }
        } catch (error) { failures.push(error); }
        try { assert.equal(readDatabase(record), null, "Owned database remains: " + record.name); }
        catch (error) { failures.push(error); }
      }
    } finally {
      try {
        if (fs.existsSync(task)) { assert.equal(fs.realpathSync(task), task); fs.rmSync(task, { recursive: true }); }
        assert.equal(fs.existsSync(task), false);
        for (const dir of [path.dirname(task), path.dirname(path.dirname(task))]) {
          if (dir !== root && fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
        }
      }
      catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, "Outbox test cleanup failed"); cleaned = true;
  };
  const interrupt = () => { try { cleanup(); } finally { process.exit(130); } };
  process.once("exit", cleanup); process.once("SIGINT", interrupt); process.once("SIGTERM", interrupt);
  try {
    fs.writeFileSync(empty, "", { mode: 0o600 }); fs.mkdirSync(temporary);
    Object.assign(process.env, { TMPDIR: temporary, TEMP: temporary, TMP: temporary });
    fs.writeFileSync(path.join(task, "lifecycle.json"), JSON.stringify({ creator: "pg10-outbox-test", pid: process.pid,
      scope: task, cleanup: "Wait for owned SQL sessions; finally verify each database marker, DROP original names and remove this task directory." }) + "\n");
    const compiled = compile(), api = compiled.api;
    const serverVersion = execute("SHOW server_version;"), version = Number(execute("SHOW server_version_num;"));
    assert.ok(version >= 170000 && version < 180000); assert.equal(execute("SHOW TimeZone;"), "UTC");
    const stem = "zelo_pg_pm_outbox_" + process.pid + "_" + randomBytes(6).toString("hex");
    for (const suffix of ["source", "target"]) {
      const record = { name: stem + "_" + suffix, marker: "core-outbox-test:" + randomUUID(), claimed: false };
      assert.match(record.name, /^zelo_pg_pm_outbox_[0-9]+_[a-f0-9]{12}_(?:source|target)$/); assert.ok(Buffer.byteLength(record.name) <= 63);
      assert.equal(readDatabase(record), null); records.push(record);
      // ON_ERROR_STOP cannot overwrite another database's marker after a duplicate CREATE.
      execFileSync(psql, [...args, "-d", "postgres", "-c", 'CREATE DATABASE "' + record.name + '" TEMPLATE template0 ENCODING \'UTF8\';',
        "-c", 'COMMENT ON DATABASE "' + record.name + '" IS \'' + record.marker + '\';'], { cwd: root, env: environment, encoding: "utf8", timeout: 15000 });
      record.claimed = owns(record, readDatabase(record)); assert.ok(record.claimed);
    }
    const sourceDatabase = records[0].name, targetDatabase = records[1].name;
    const sourceSchema = "core_outbox_verify", targetSchema = "platform_outbox_verify";
    execute('CREATE SCHEMA "' + sourceSchema + '";', sourceDatabase); execute('CREATE SCHEMA "' + targetSchema + '";', targetDatabase);
    const migration = api.postgresCoreOutboxMigration(coreId); assert.doesNotMatch(migration, /\bpublic\./u);
    for (const name of migration.matchAll(/(?:CREATE TABLE|CREATE INDEX|CONSTRAINT) "([^"]+)"/gu)) assert.ok(Buffer.byteLength(name[1]) <= 63);
    const longCoreId = 'a' + 'b'.repeat(63), longMigration = api.postgresCoreOutboxMigration(longCoreId);
    const longNames = [...longMigration.matchAll(/(?:CREATE TABLE|CREATE INDEX|CONSTRAINT) "([^"]+)"/gu)].map(match => match[1]);
    assert.equal(new Set(longNames).size, longNames.length);
    for (const name of longNames) { assert.match(name, /^[\x20-\x7e]+$/u); assert.ok(Buffer.byteLength(name, 'ascii') <= 63); }
    execute('BEGIN;\n' + longMigration + '\nCOMMIT;', sourceDatabase, sourceSchema);
    const expectedConstraints = [...longMigration.matchAll(/CONSTRAINT "([^"]+)"/gu)].map(match => match[1]).sort();
    const actualConstraints = JSON.parse(execute("SELECT COALESCE(json_agg(c.conname ORDER BY c.conname),'[]'::json) FROM pg_catalog.pg_constraint c"
      + " JOIN pg_catalog.pg_class t ON t.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace"
      + " WHERE n.nspname='" + sourceSchema + "' AND t.relname='" + api.postgresCoreOutboxTable(longCoreId) + "';", sourceDatabase, sourceSchema));
    assert.deepEqual(actualConstraints, expectedConstraints, 'No implicit/truncated PostgreSQL constraint name');
    execute("BEGIN;\n" + migration + '\nCREATE TABLE probe_objects ("tenantId" TEXT,"id" TEXT,"contentHash" TEXT,PRIMARY KEY("tenantId","id"));'
      + '\nCREATE TABLE probe_operations ("tenantId" TEXT,"operationId" TEXT,"events" JSONB,PRIMARY KEY("tenantId","operationId"));\nCOMMIT;', sourceDatabase, sourceSchema);
    execute('CREATE TABLE bridge_mappings ("id" TEXT PRIMARY KEY,"revision" INTEGER,"targetVersion" TEXT,"enabled" BOOLEAN);'
      + 'CREATE TABLE bridge_principals ("tenantId" TEXT,"subjectId" TEXT,"mayWrite" BOOLEAN,"mayRead" BOOLEAN,PRIMARY KEY("tenantId","subjectId"));'
      + 'CREATE TABLE target_receipts ("eventId" TEXT,"stepId" TEXT,"receipt" JSONB,PRIMARY KEY("eventId","stepId"));'
      + 'CREATE TABLE target_objects ("eventId" TEXT PRIMARY KEY,"sourceObjectId" TEXT);'
      + "INSERT INTO bridge_mappings VALUES ('mapping-one',2,'1.0.0',TRUE);"
      + "INSERT INTO bridge_principals VALUES ('tenant-one','user-one',TRUE,TRUE);", targetDatabase, targetSchema);
    const { createNativeSqlDatabase } = require("../../../tests/helpers/mcp-native-sql.cjs");
    const database = (name, schema) => createNativeSqlDatabase({ executable: psql, args: [...args, "-d", name], cwd: root,
      env: { ...environment, PGOPTIONS: "-c TimeZone=UTC -c search_path=" + schema + ",pg_catalog" }, assertOwned() {
        assert.ok(records.find(record => record.name === name)?.claimed && fs.existsSync(task));
      } });
    const source = database(sourceDatabase, sourceSchema), second = database(sourceDatabase, sourceSchema), target = database(targetDatabase, targetSchema);
    let confirms = 0;
    const fields = ["mappingId", "subjectId", "objectId", "contentHash", "sourceTenantId", "status"].map(id => ({ id, type: "text", required: true, nullable: false, maxLength: 128 }));
    const kind = { kind: "probe.recorded", fields, async confirmIn(tx, event) {
      confirms++;
      const operations = await tx.$queryRaw`SELECT "events" FROM probe_operations WHERE "tenantId"=${event.tenantId} AND "operationId"=${event.operationId}`;
      const objects = await tx.$queryRaw`SELECT "contentHash" FROM probe_objects WHERE "tenantId"=${event.tenantId} AND "id"=${event.payload.objectId}`;
      assert.equal(operations.length, 1); assert.equal(objects.length, 1); assert.equal(objects[0].contentHash, event.payload.contentHash);
      const items = operations[0].events.filter(item => item.eventId === event.eventId && item.kind === event.kind && item.itemKey === event.itemKey);
      assert.equal(items.length, 1, "Confirm only this item from the original operation's immutable items");
      assert.equal(api.postgresCoreOutboxPayloadHash(items[0].payload), event.payloadHash);
      return { ...items[0], receiptReference: "probe.operation:" + event.operationId };
    } };
    const outbox = api.createPostgresCoreOutbox({ coreId, database: source, kinds: [kind], backoffMs: 1 });
    const other = api.createPostgresCoreOutbox({ coreId, database: second, kinds: [kind], backoffMs: 1 });
    const input = id => {
      const payload = { mappingId: "mapping-one", subjectId: "user-one", objectId: "object-" + id,
        contentHash: hash("object:" + id), sourceTenantId: tenantId, status: "recorded" };
      return { eventId: id, tenantId, coreId, operationId: "operation-" + id, kind: kind.kind, itemKey: "default", payload,
        payloadHash: api.postgresCoreOutboxPayloadHash(payload), causalityChain: { rootEventId: id, causeEventId: null, depth: 0, eventIds: [] } };
    };
    const saveItems = (events, store = outbox, abort = false) => source.$transaction(async tx => {
      assert.ok(events.length); assert.ok(events.every(event => event.tenantId === events[0].tenantId && event.operationId === events[0].operationId));
      for (const event of events) await tx.$executeRaw`INSERT INTO probe_objects VALUES (${event.tenantId},${event.payload.objectId},${event.payload.contentHash})`;
      await tx.$executeRaw`INSERT INTO probe_operations VALUES (${events[0].tenantId},${events[0].operationId},CAST(${JSON.stringify(events)} AS JSONB))`;
      const receipts = [];
      for (const event of events) {
        const receipt = await store.appendIn(tx, event); assert.equal(receipt.commit, "not_observed"); receipts.push(receipt);
      }
      if (abort) throw Error("probe original transaction rollback"); return receipts;
    }, options);
    const save = async (event, store = outbox, abort = false) => (await saveItems([event], store, abort))[0];
    const signal = () => new AbortController().signal;
    const bridgeState = { reachable: true, sends: 0, observes: 0, loseAcknowledgement: false, expireAfterCommit: false };
    const bridge = {
      async prepare(event) {
        if (!bridgeState.reachable) return { state: "pending", code: "target_unavailable" };
        const mappings = await target.$queryRaw`SELECT * FROM bridge_mappings WHERE "id"=${event.payload.mappingId}`;
        const principals = await target.$queryRaw`SELECT * FROM bridge_principals WHERE "tenantId"=${event.tenantId} AND "subjectId"=${event.payload.subjectId}`;
        if (mappings.length !== 1 || principals.length !== 1 || !mappings[0].enabled || !principals[0].mayWrite) return { state: "rejected", code: "current_permission_denied" };
        return { state: "ready", lease: { tenantId: event.tenantId, subjectId: event.payload.subjectId,
          bindingRevision: mappings[0].revision, targetVersion: mappings[0].targetVersion, payloadHash: event.payloadHash } };
      },
      async revalidate(event, lease) {
        const current = await this.prepare(event); assert.equal(current.state, "ready"); assert.deepEqual(current.lease, lease);
      },
      async send(event, lease) {
        bridgeState.sends++;
        const receipt = { eventId: event.eventId, tenantId: event.tenantId, coreId: event.coreId, operationId: event.operationId,
          kind: event.kind, itemKey: event.itemKey, payloadHash: event.payloadHash, receiptReference: "target.step:" + event.eventId, committedAt: new Date().toISOString() };
        let originalReceipt = receipt;
        await target.$transaction(async tx => {
          const mappings = await tx.$queryRaw`SELECT * FROM bridge_mappings WHERE "id"=${event.payload.mappingId} FOR SHARE`;
          const principals = await tx.$queryRaw`SELECT * FROM bridge_principals WHERE "tenantId"=${event.tenantId} AND "subjectId"=${lease.subjectId} FOR SHARE`;
          assert.equal(mappings[0].revision, lease.bindingRevision); assert.equal(mappings[0].targetVersion, lease.targetVersion);
          assert.equal(principals[0].mayWrite, true); assert.equal(lease.payloadHash, event.payloadHash); assert.equal(event.state, "dispatching");
          const existing = await tx.$queryRaw`SELECT "receipt" FROM target_receipts WHERE "eventId"=${event.eventId} AND "stepId"=${"step.one"}`;
          if (existing.length) {
            for (const key of ["eventId", "tenantId", "coreId", "operationId", "kind", "itemKey", "payloadHash"]) assert.equal(existing[0].receipt[key], receipt[key]);
            originalReceipt = existing[0].receipt;
          }
          else {
            await tx.$executeRaw`INSERT INTO target_objects VALUES (${event.eventId},${event.payload.objectId})`;
            await tx.$executeRaw`INSERT INTO target_receipts VALUES (${event.eventId},${"step.one"},CAST(${JSON.stringify(receipt)} AS JSONB))`;
          }
        }, options);
        if (bridgeState.expireAfterCommit) await source.$executeRaw`UPDATE probe_outbox SET "leaseUntil"=clock_timestamp()-INTERVAL '1 millisecond' WHERE "eventId"=${event.eventId}`;
        if (bridgeState.loseAcknowledgement) throw Error("probe lost acknowledgement after target commit");
        return { state: "delivered", receipt: originalReceipt };
      },
      async readOriginal(event) {
        bridgeState.observes++;
        const principals = await target.$queryRaw`SELECT "mayRead" FROM bridge_principals WHERE "tenantId"=${event.tenantId} AND "subjectId"=${event.payload.subjectId}`;
        if (principals.length !== 1 || !principals[0].mayRead) return { state: "unavailable" };
        const rows = await target.$queryRaw`SELECT "receipt" FROM target_receipts WHERE "eventId"=${event.eventId} AND "stepId"=${"step.one"}
          AND ("receipt"->>'tenantId')=${event.tenantId} AND ("receipt"->>'coreId')=${event.coreId}
          AND ("receipt"->>'operationId')=${event.operationId} AND ("receipt"->>'kind')=${event.kind}
          AND ("receipt"->>'itemKey')=${event.itemKey} AND ("receipt"->>'payloadHash')=${event.payloadHash}`;
        return rows.length === 1 ? { state: "recorded", receipt: rows[0].receipt } : { state: "not_observed" };
      }
    };
    const dispatch = api.createPostgresCoreOutboxDispatcher(outbox, bridge), recovered = api.createPostgresCoreOutboxDispatcher(other, bridge);
    await t.test("local facts + operations + outbox roll back together; duplicate reads only original receipt", async () => {
      const aborted = input("atomic.aborted"); await assert.rejects(() => save(aborted, outbox, true), error => error.message === "probe original transaction rollback");
      assert.deepEqual(await source.$queryRaw`SELECT "id" FROM probe_objects WHERE "id"=${aborted.payload.objectId}`, []);
      assert.deepEqual(await source.$queryRaw`SELECT "operationId" FROM probe_operations WHERE "operationId"=${aborted.operationId}`, []);
      assert.equal(await outbox.read(aborted), null);
      const empty = api.createPostgresCoreOutbox({ coreId, database: source, kinds: [{ ...kind, confirmIn: async () => undefined }] });
      const missing = input("atomic.no.proof"); await assert.rejects(() => save(missing, empty), error => error.code === "invalid"); assert.equal(await outbox.read(missing), null);
      const wrongItemProof = api.createPostgresCoreOutbox({ coreId, database: source,
        kinds: [{ ...kind, async confirmIn(tx, event) { return { ...await kind.confirmIn(tx, event), itemKey: "another-item" }; } }] });
      const wrongItem = input("atomic.wrong.item.proof"); await assert.rejects(() => save(wrongItem, wrongItemProof), error => error.code === "conflict");
      assert.equal(await outbox.read(wrongItem), null);
      const event = input("atomic.recorded"); await save(event); const before = confirms; let writes = 0;
      const duplicate = await source.$transaction(tx => outbox.appendIn({ $queryRaw: tx.$queryRaw.bind(tx),
        $executeRaw: (...args) => { writes++; return tx.$executeRaw(...args); } }, event), options);
      assert.equal(duplicate.duplicate, true); assert.equal(duplicate.event.state, "pending"); assert.equal(confirms, before); assert.equal(writes, 0);
      await assert.rejects(() => outbox.appendIn(source, event), error => error.code === "invalid");
      await assert.rejects(() => source.$transaction(tx => outbox.appendIn(tx, { ...event, eventId: "different.id",
        causalityChain: { rootEventId: "different.id", causeEventId: null, depth: 0, eventIds: [] } }), options), error => error.code === "conflict");
    });
    await t.test("registered projection/hash/tenant/causality reject unsafe input before insertion", async () => {
      const event = input("invalid.fields");
      for (const changed of [{ ...event, payload: { ...event.payload, token: "synthetic-never-stored" } },
        { ...event, itemKey: undefined }, { ...event, itemKey: "" }, { ...event, payloadHash: "0".repeat(64) }, { ...event, payload: { ...event.payload, sourceTenantId: "tenant-two" } },
        { ...event, causalityChain: { rootEventId: event.eventId, causeEventId: event.eventId, depth: 1, eventIds: [event.eventId] } }])
        await assert.rejects(() => source.$transaction(tx => outbox.appendIn(tx, changed), options));
      assert.equal(await outbox.read(event), null);
      assert.throws(() => api.createPostgresCoreOutbox({ coreId, database: source, kinds: [{ ...kind, fields: [...fields, { id: "token", type: "text", required: false, nullable: false }] }] }));
      const otherTenant = { ...event, tenantId: "tenant-two", payload: { ...event.payload, sourceTenantId: "tenant-two" } };
      otherTenant.payloadHash = api.postgresCoreOutboxPayloadHash(otherTenant.payload);
      await save(otherTenant); assert.equal(await outbox.read(event), null, "Cannot read another tenant by the same global event ID");
    });
    await t.test("known offline remains pending; lost target acknowledgement recovers by original receipt with no new send", async () => {
      const event = input("transport.original"); await save(event); bridgeState.reachable = false;
      const pending = await dispatch.deliverOnce(event, "worker-one", signal()); assert.equal(pending.state, "pending"); assert.equal(bridgeState.sends, 0);
      await source.$executeRaw`UPDATE probe_outbox SET "nextAttemptAt"=clock_timestamp()-INTERVAL '1 second' WHERE "eventId"=${event.eventId}`;
      bridgeState.reachable = true; bridgeState.loseAcknowledgement = true;
      const uncertain = await dispatch.deliverOnce(event, "worker-one", signal()); assert.equal(uncertain.state, "unknown"); assert.equal(bridgeState.sends, 1);
      assert.equal((await dispatch.deliverOnce(event, "worker-two", signal())).state, "unknown"); assert.equal(bridgeState.sends, 1);
      bridgeState.loseAcknowledgement = false;
      await target.$executeRaw`UPDATE bridge_principals SET "mayWrite"=FALSE WHERE "tenantId"=${tenantId}`;
      await target.$executeRaw`UPDATE bridge_mappings SET "revision"=3 WHERE "id"=${"mapping-one"}`;
      const observed = await recovered.reconcile(event, "worker-two", signal()); assert.equal(observed.state, "delivered"); assert.equal(observed.attempt, uncertain.attempt);
      assert.equal(bridgeState.sends, 1); assert.equal(bridgeState.observes, 1);
      const refused = input("transport.revoked"); await save(refused); assert.equal((await dispatch.deliverOnce(refused, "worker-three", signal())).state, "rejected");
      assert.equal(bridgeState.sends, 1); await target.$executeRaw`UPDATE bridge_principals SET "mayWrite"=TRUE WHERE "tenantId"=${tenantId}`;
    });
    await t.test("expired unsent lease can be reclaimed; stale changes are fenced and late committed receipt is retained", async () => {
      const event = input("fencing.unsent"); await save(event); const first = await outbox.claim(event, "old-worker"); assert.ok(first);
      await source.$executeRaw`UPDATE probe_outbox SET "leaseUntil"=clock_timestamp()-INTERVAL '1 second' WHERE "eventId"=${event.eventId}`;
      const next = await other.claim(event, "new-worker"); assert.equal(next.fencingToken, first.fencingToken + 1);
      await assert.rejects(() => outbox.startDispatch(first), error => error.code === "fenced"); assert.equal((await other.read(event)).fencingToken, next.fencingToken);
      const reserved = await other.startDispatch(next); await other.unknown(reserved, "probe_dispatch_unknown");
      const sendsBeforeMissing = bridgeState.sends, missing = await recovered.reconcile(event, "missing-receipt-reader", signal());
      assert.equal(missing.state, "unknown"); assert.equal(missing.lastErrorCode, "original_receipt_not_observed");
      assert.equal(bridgeState.sends, sendsBeforeMissing, "A missing original target receipt never permits sending");
      const late = input("fencing.late.commit"); await save(late); bridgeState.expireAfterCommit = true;
      const confirmed = await dispatch.deliverOnce(late, "expired-worker", signal()); assert.equal(confirmed.state, "delivered");
      const armed = await outbox.read(late); assert.equal(armed.state, "delivered"); const sends = bridgeState.sends;
      assert.deepEqual(await dispatch.deliverOnce(late, "another-worker", signal()), confirmed); assert.equal(bridgeState.sends, sends);
      bridgeState.expireAfterCommit = false;
      const observed = await recovered.reconcile(late, "receipt-reader", signal()); assert.equal(observed.state, "delivered"); assert.equal(bridgeState.sends, sends);
      assert.equal(observed.fencingToken, armed.fencingToken); assert.deepEqual(observed.deliveryReceipt, armed.deliveryReceipt);
      assert.equal((await target.$queryRaw`SELECT "eventId" FROM target_objects WHERE "eventId"=${late.eventId}`).length, 1);
    });
    await t.test("one original operation fans out same-kind items atomically; each item is independently idempotent", async () => {
      const one = { ...input("fanout.one"), operationId: "operation-fanout", itemKey: "mapping-one:step.one" };
      const two = { ...input("fanout.two"), operationId: one.operationId, itemKey: "mapping-one:step.two" };
      const receipts = await saveItems([one, two]); assert.equal(receipts.length, 2); assert.ok(receipts.every(receipt => receipt.event.state === "pending"));
      const original = await source.$queryRaw`SELECT "events" FROM probe_operations WHERE "tenantId"=${tenantId} AND "operationId"=${one.operationId}`;
      assert.equal(original.length, 1); assert.deepEqual(original[0].events.map(item => item.itemKey), [one.itemKey, two.itemKey]);
      const stored = await source.$queryRaw`SELECT "eventId","itemKey" FROM probe_outbox WHERE "tenantId"=${tenantId} AND "coreId"=${coreId}
        AND "operationId"=${one.operationId} AND "kind"=${kind.kind} ORDER BY "itemKey"`;
      assert.deepEqual(stored, [{ eventId: one.eventId, itemKey: one.itemKey }, { eventId: two.eventId, itemKey: two.itemKey }]);
      const ready = await outbox.ready(tenantId); assert.ok([one, two].every(event => ready.some(key => key.eventId === event.eventId && key.itemKey === event.itemKey)));
      const before = confirms; let writes = 0;
      for (const event of [one, two]) {
        const duplicate = await source.$transaction(tx => outbox.appendIn({ $queryRaw: tx.$queryRaw.bind(tx),
          $executeRaw: (...args) => { writes++; return tx.$executeRaw(...args); } }, event), options);
        assert.equal(duplicate.duplicate, true); assert.deepEqual(duplicate.event, receipts.find(receipt => receipt.event.eventId === event.eventId).event);
      }
      assert.equal(confirms, before); assert.equal(writes, 0);
      const alias = { ...one, eventId: "fanout.alias", causalityChain: { rootEventId: "fanout.alias", causeEventId: null, depth: 0, eventIds: [] } };
      const changedPayload = { ...one.payload, status: "changed" };
      for (const changed of [alias, { ...one, itemKey: two.itemKey },
        { ...one, payload: changedPayload, payloadHash: api.postgresCoreOutboxPayloadHash(changedPayload) }])
        await assert.rejects(() => source.$transaction(tx => outbox.appendIn(tx, changed), options), error => error.code === "conflict");
      await assert.rejects(() => outbox.read({ ...one, itemKey: two.itemKey }), error => error.code === "conflict");
      const sends = bridgeState.sends;
      assert.equal((await dispatch.deliverOnce(one, "fanout-worker-one", signal())).state, "delivered");
      assert.equal((await outbox.read(two)).state, "pending", "Delivering one item cannot claim or change another item");
      assert.equal((await dispatch.deliverOnce(two, "fanout-worker-two", signal())).state, "delivered");
      assert.equal(bridgeState.sends, sends + 2);
      for (const event of [one, two]) {
        const delivered = await dispatch.deliverOnce(event, "fanout-repeat", signal()); assert.equal(delivered.deliveryReceipt.itemKey, event.itemKey);
      }
      assert.equal(bridgeState.sends, sends + 2); assert.equal((await target.$queryRaw`SELECT "eventId" FROM target_objects
        WHERE "eventId" IN (${one.eventId},${two.eventId})`).length, 2);
    });
    await t.test("late original receipt wins after a newer observation fence; identical terminal receipt is read-only and conflicts are rejected", async () => {
      const event = { ...input("receipt.late.observer"), itemKey: "mapping-one:step.late" }; await save(event);
      const leased = await outbox.claim(event, "old-delivery-worker"), armed = await outbox.startDispatch(leased);
      const prepared = await bridge.prepare(armed); assert.equal(prepared.state, "ready"); await bridge.revalidate(armed, prepared.lease);
      bridgeState.expireAfterCommit = true;
      let result;
      try { result = await bridge.send(armed, prepared.lease); } finally { bridgeState.expireAfterCommit = false; }
      assert.equal(result.state, "delivered");
      const expired = await source.$queryRaw`SELECT "leaseUntil"<=clock_timestamp() AS "expired" FROM probe_outbox WHERE "eventId"=${event.eventId}`;
      assert.equal(expired[0].expired, true);
      assert.ok((await outbox.unresolved(tenantId)).some(key => key.eventId === event.eventId && key.itemKey === event.itemKey));
      const observer = await other.claim(event, "new-receipt-reader", true); assert.equal(observer.state, "unknown");
      assert.equal(observer.fencingToken, armed.fencingToken + 1); assert.ok((await outbox.unresolved(tenantId)).every(key => typeof key.itemKey === "string"));
      for (const key of ["eventId", "tenantId", "coreId", "operationId", "kind", "itemKey", "payloadHash"]) {
        const changed = { ...result.receipt, [key]: key === "payloadHash" ? "0".repeat(64) : "other" };
        await assert.rejects(async () => outbox.delivered(armed, changed), error => ["invalid", "conflict"].includes(error.code));
      }
      assert.equal((await other.read(event)).state, "unknown", "A mismatched receipt must not mutate the original item");
      const confirmed = await outbox.delivered(armed, result.receipt); assert.equal(confirmed.state, "delivered");
      assert.equal(confirmed.fencingToken, observer.fencingToken); assert.equal(confirmed.leaseOwner, null); assert.equal(confirmed.leaseUntil, null);
      assert.deepEqual(confirmed.deliveryReceipt, result.receipt);
      let writes = 0;
      const counted = api.createPostgresCoreOutbox({ coreId, kinds: [kind], database: { $transaction(work, transactionOptions) {
        return source.$transaction(tx => work({ $queryRaw: tx.$queryRaw.bind(tx),
          $executeRaw: (...args) => { writes++; return tx.$executeRaw(...args); } }), transactionOptions);
      } } });
      assert.deepEqual(await counted.delivered(armed, result.receipt), confirmed);
      assert.deepEqual(await counted.delivered(confirmed, result.receipt), confirmed); assert.equal(writes, 0);
      for (const changed of [{ ...result.receipt, receiptReference: "another.immutable.receipt" },
        { ...result.receipt, committedAt: new Date(Date.parse(result.receipt.committedAt) + 1).toISOString() },
        { ...result.receipt, itemKey: "mapping-one:another" }])
        await assert.rejects(async () => counted.delivered(armed, changed), error => error.code === "conflict");
      assert.equal(writes, 0); assert.deepEqual(await other.read(event), confirmed);
      for (const change of [() => outbox.unknown(armed, "stale_worker"), () => outbox.defer(armed, "stale_worker"),
        () => outbox.reject(armed, "stale_worker"), () => outbox.startDispatch(leased)])
        await assert.rejects(change, error => error.code === "fenced");
      const sends = bridgeState.sends; assert.equal(await other.claim(event, "new-worker"), null);
      assert.deepEqual(await recovered.reconcile(event, "repeat-observer", signal()), confirmed); assert.equal(bridgeState.sends, sends);
      assert.equal((await target.$queryRaw`SELECT "receipt" FROM target_receipts WHERE "eventId"=${event.eventId}`).length, 1);
    });
    await t.test("a receipt still settles when an observation claim commits during finalization", async () => {
      const event = input("receipt.concurrent.observer"); await save(event);
      const armed = await outbox.startDispatch(await outbox.claim(event, "dispatch-worker"));
      const prepared = await bridge.prepare(armed); assert.equal(prepared.state, "ready");
      bridgeState.expireAfterCommit = true;
      let result;
      try { result = await bridge.send(armed, prepared.lease); } finally { bridgeState.expireAfterCommit = false; }
      assert.equal(result.state, "delivered");

      let attempts = 0, observed;
      const contended = api.createPostgresCoreOutbox({ coreId, kinds: [kind], database: { $transaction(work, transactionOptions) {
        return source.$transaction(async tx => {
          if (++attempts === 1) {
            // Take the receipt writer's snapshot before committing a new observer fence.
            const snapshot = await tx.$queryRaw`SELECT "state" FROM probe_outbox WHERE "eventId"=${event.eventId}`;
            assert.deepEqual(snapshot, [{ state: "dispatching" }]);
            observed = await other.claim(event, "receipt-reader", true);
            assert.equal(observed.state, "unknown");
          }
          return work(tx);
        }, transactionOptions);
      } } });
      const conflicts = source.stats().sqlstates.filter(code => code === "40001").length;
      const settled = await contended.delivered(armed, result.receipt);
      assert.equal(source.stats().sqlstates.filter(code => code === "40001").length - conflicts, 1);
      assert.equal(attempts, 2);
      assert.equal(settled.state, "delivered");
      assert.deepEqual(settled.deliveryReceipt, result.receipt);
      assert.equal(settled.fencingToken, observed.fencingToken);
      assert.deepEqual(await other.read(event), settled);
    });
    t.diagnostic(JSON.stringify({ ...compiled, api: undefined, serverVersion, sourceDatabase, targetDatabase, sourceSchema, targetSchema,
      migrationSha256: hash(migration), sourceTransactions: source.stats().transactions, secondTransactions: second.stats().transactions,
      targetTransactions: target.stats().transactions, confirms, sends: bridgeState.sends, observes: bridgeState.observes,
      driver: "real PostgreSQL PREPARE; separate source/target databases; not PrismaClient", bridge: "explicit mapping/permission metadata fixture" }));
  } finally {
    try { cleanup(); t.diagnostic(JSON.stringify({ databasesRemoved: records.map(record => record.name), temporaryRemoved: true })); }
    finally { process.removeListener("exit", cleanup); process.removeListener("SIGINT", interrupt); process.removeListener("SIGTERM", interrupt); }
  }
});

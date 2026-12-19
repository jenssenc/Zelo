"use strict";
/** Original traffic SQL/Date regression, without an identity or policy producer.
 * Default: offline parameter capture. MCP_TRAFFIC_PG_NATIVE=1 explicitly enables
 * local PG17 and the installed official Prisma 5.22 fixture generator.
 * Native mode removes its new database and generated files in finally.
 * This covers source SQL/counter behavior, not an authorized MCP request. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const root = fs.realpathSync(path.join(__dirname, '..'));
const temporaryRoot = path.join(root, 'output/.tmp');
function within(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}
function noOutputLinks(file) {
  assert.ok(within(temporaryRoot, file), 'traffic output must stay in this worktree');
  for (let current = file; current !== root; current = path.dirname(current)) {
    if (fs.existsSync(current)) assert.equal(fs.lstatSync(current).isSymbolicLink(), false, 'traffic output must not follow links');
  }
}
function installedFile(packageName, relative) {
  const directory = path.join(root, 'node_modules', packageName), file = path.join(directory, relative);
  assert.ok(fs.existsSync(path.join(directory, 'package.json')), 'missing local prerequisite ' + packageName);
  assert.ok(within(root, fs.realpathSync(file)), packageName + ' must belong to this worktree');
  return file;
}
const compiler = createRequire(path.join(root, 'packages/mcp-server/package.json')).resolve('typescript');
assert.ok(within(root, fs.realpathSync(compiler)), 'traffic compiler must belong to this worktree');
const ts = require(compiler);
const sourcePath = process.env.MCP_TRAFFIC_TEST_SOURCE
  ? path.resolve(process.env.MCP_TRAFFIC_TEST_SOURCE)
  : path.join(root, 'packages/mcp-server/src/original-traffic-meter.ts');
// A Git baseline/candidate override must be materialized in task output only.
if (process.env.MCP_TRAFFIC_TEST_SOURCE) {
  noOutputLinks(sourcePath);
  assert.equal(path.extname(sourcePath), '.ts');
}
const sourceText = fs.readFileSync(sourcePath, 'utf8');
const source = ts.createSourceFile(sourcePath, sourceText, ts.ScriptTarget.ES2022, true);
const sql = { $executeRaw: [], $queryRaw: [] }, gates = [];
function visit(node) {
  if (ts.isTaggedTemplateExpression(node) && ts.isPropertyAccessExpression(node.tag)
    && node.tag.expression.getText(source) === 'native' && Object.hasOwn(sql, node.tag.name.text)) sql[node.tag.name.text].push(node);
  if (ts.isIfStatement(node) && node.expression.getText(source).includes('count > policy.limit')) gates.push(node);
  ts.forEachChild(node, visit);
}
visit(source);
assert.equal(sql.$executeRaw.length, 1); assert.equal(sql.$queryRaw.length, 1); assert.equal(gates.length, 1);
function declaration(name) {
  const statement = source.statements.find(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(d => ts.isIdentifier(d.name) && d.name.text === name));
  assert.ok(statement, 'missing original ' + name + ' declaration');
  return statement.getText(source);
}
// Compile the exact two tagged expressions and original numeric/window gate.
// No createOriginalMcpTrafficMeter provider is fabricated for this engine test.
const wrapper = [declaration('fail'), declaration('integer'), 'const engine = {',
  'async write(native, scopeKey, bucketStart) { return ' + sql.$executeRaw[0].getText(source) + '; },',
  'async read(native, scopeKey, bucketStart) { return ' + sql.$queryRaw[0].getText(source) + '; },',
  'check(count, policy, bucketStart, windowMs) { ' + gates[0].getText(source) + ' return count; }', '};'].join('\n');
const emitted = ts.transpileModule(wrapper, { reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
assert.equal(emitted.diagnostics.length, 0);
const engine = new Function('randomUUID', emitted.outputText + '\nreturn engine;')(randomUUID);
const windowMs = 3600000;
const bucketStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
const scopeKey = createHash('sha256').update('mcp-traffic-utc-engine-fixture').digest('hex');
const policy = Object.freeze({ limit: 3 }); // Scalar counter fixture, not approved MCP authority.

test('original traffic INSERT and lookup preserve Date parameters with explicit UTC projection', async () => {
  const calls = [], capture = method => async (parts, ...values) => { calls.push({ method, parts, values }); };
  const native = { $executeRaw: capture('write'), $queryRaw: capture('read') };
  await engine.write(native, scopeKey, bucketStart); await engine.read(native, scopeKey, bucketStart);
  assert.equal(calls.length, 2);
  const [write, read] = calls;
  assert.equal(write.values.length, 3); assert.equal(read.values.length, 2);
  assert.equal(write.values[1], scopeKey); assert.equal(read.values[0], scopeKey);
  assert.equal(write.values[2], bucketStart); assert.equal(read.values[1], bucketStart);
  for (const call of calls) {
    assert.ok(Array.isArray(call.parts.raw));
    assert.match(call.parts.join('?'), /\(CAST\(\? AS TIMESTAMPTZ\) AT TIME ZONE 'UTC'\)/);
    assert.equal(call.values.filter(value => value instanceof Date).length, 1);
  }
});

test('original traffic counter accepts its limit and rejects the next count', () => {
  assert.equal(engine.check(3, policy, bucketStart, windowMs), 3);
  assert.throws(() => engine.check(4, policy, bucketStart, windowMs), /Original MCP traffic metering unavailable/);
});

if (process.env.MCP_TRAFFIC_PG_NATIVE === '1') test('Prisma Native UTC and Asia/Shanghai share one traffic bucket in public and custom Schema', { timeout: 60000 }, async t => {
  const outputParent = path.resolve(process.env.MCP_TEST_OUTPUT_ROOT || path.join(temporaryRoot, 'mcp-traffic-utc'));
  const output = path.join(outputParent, 'native-' + process.pid);
  noOutputLinks(output);
  assert.equal(fs.existsSync(output), false, 'native output must be exclusively new');
  const user = process.env.MCP_TRAFFIC_PGUSER || os.userInfo().username;
  assert.match(user, /^[A-Za-z_][A-Za-z0-9_-]*$/);
  const executable = process.env.MCP_TRAFFIC_PSQL || (process.platform === 'darwin' ? '/Applications/Postgres.app/Contents/Versions/17/bin/psql' : 'psql');
  const clients = new Set();
  let ownsOutput = false, ownsParent = false, cleanupPromise;
  function prepareParent() {
    fs.mkdirSync(path.dirname(outputParent), { recursive: true });
    try { fs.mkdirSync(outputParent); return true; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      noOutputLinks(outputParent); assert.equal(fs.lstatSync(outputParent).isDirectory(), true);
      return false;
    }
  }
  function createOutput(directory, beforeMkdir) {
    noOutputLinks(directory);
    assert.equal(fs.existsSync(directory), false, 'native output must be exclusively new');
    beforeMkdir?.(); // Deterministic competing-owner fixture only; absent on the Native path.
    fs.mkdirSync(directory); // Atomic, nonrecursive creation is the ownership evidence.
    return true;
  }
  const pgEnvironment = { PATH: process.env.PATH, LANG: 'C', LC_ALL: 'C', PGAPPNAME: 'mcp-traffic-utc-fixture',
    PGPASSFILE: path.join(output, 'no-pgpass'), PGSERVICEFILE: path.join(output, 'no-pgservice') };
  const psqlArguments = database => ['-X', '-w', '-h', '127.0.0.1', '-p', '5432', '-U', user, '-d', database,
    '-At', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate'];
  const psqlOptions = { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'], env: pgEnvironment };
  const psql = (statement, selectedDatabase = 'postgres') => execFileSync(executable,
    [...psqlArguments(selectedDatabase), '-c', statement], psqlOptions).trim();
  const newDatabase = () => ({ name: 'zelo_pg_pm_ci_mcp_traffic_' + process.pid + '_' + randomBytes(4).toString('hex'),
    marker: 'mcp-traffic-utc:' + randomUUID(), phase: 'not_attempted' });
  const database = newDatabase();
  const claimed = state => state.phase === 'created' || state.phase === 'reconciled';
  function validateDatabaseKey(state) {
    assert.match(state.name, /^zelo_pg_pm_ci_mcp_traffic_[0-9]+_[a-f0-9]{8}$/);
    assert.match(state.marker, /^mcp-traffic-utc:[a-f0-9-]{36}$/);
  }
  function readDatabase(state) {
    validateDatabaseKey(state);
    const value = psql("SELECT json_build_object('oid', oid::text, 'name', datname, 'owner', pg_get_userbyid(datdba), "
      + "'encoding', pg_encoding_to_char(encoding), 'marker', shobj_description(oid, 'pg_database'))::text "
      + "FROM pg_database WHERE datname = '" + state.name + "'");
    return value ? JSON.parse(value) : null;
  }
  const matchesMarker = (state, row) => !!row && row.name === state.name && row.owner === user
    && row.encoding === 'UTF8' && row.marker === state.marker;
  function runCreate(state) {
    validateDatabaseKey(state);
    // Separate -c arguments each commit independently. ON_ERROR_STOP prevents a
    // duplicate CREATE from annotating somebody else's database with our marker.
    return execFileSync(executable, [...psqlArguments('postgres'),
      '-c', 'CREATE DATABASE "' + state.name + '" ENCODING \'UTF8\' TEMPLATE template0',
      '-c', 'COMMENT ON DATABASE "' + state.name + '" IS \'' + state.marker + '\''],
    { ...psqlOptions, env: { ...pgEnvironment, PGAPPNAME: 'mcp-traffic-utc-create-' + state.marker.slice(16) } }).trim();
  }
  function createDatabase(state, run = runCreate) {
    state.phase = 'attempted'; // An attempt or an absent catalog row grants no ownership.
    let reply = '', failure;
    try { reply = run(state); } catch (error) { failure = error; reply = String(error.stdout || ''); }
    const sqlstate = /\b(?:ERROR|FATAL):\s*([A-Z0-9]{5})\b/.exec(String(failure?.stderr || ''))?.[1];
    if (sqlstate === '42P04') state.phase = 'duplicate';
    else if (/^CREATE DATABASE$/m.test(reply)) state.phase = 'created';
    else if (sqlstate) state.phase = 'rejected';
    else {
      state.phase = 'unknown';
      // Reconcile only this original key and unique server-side marker. Presence,
      // the OS role, timeouts and an earlier absence are insufficient evidence.
      if (matchesMarker(state, readDatabase(state))) state.phase = 'reconciled';
    }
    if (failure || !claimed(state)) {
      const error = new Error('traffic database CREATE ' + state.phase + ' original=' + state.name + ' marker=' + state.marker
        + (sqlstate ? ' SQLSTATE ' + sqlstate : ''));
      error.code = sqlstate === '42P04' ? 'MCP_TRAFFIC_CREATE_DUPLICATE' : 'MCP_TRAFFIC_CREATE_UNCONFIRMED';
      error.sqlstate = sqlstate;
      throw error; // Never print the underlying psql error body or reissue CREATE.
    }
  }
  function cleanupDatabase(state) {
    const errors = [];
    let before, observed = false, dropped = false, after;
    try { before = readDatabase(state); observed = true; }
    catch (error) { errors.push(error); }
    if (state.phase === 'unknown' && matchesMarker(state, before)) state.phase = 'reconciled';
    if (claimed(state) && observed) {
      if (!before) state.phase = 'cleaned';
      else if (!matchesMarker(state, before)) errors.push(new Error('traffic database ownership marker changed: ' + state.name));
      else {
        try { psql('DROP DATABASE "' + state.name + '" WITH (FORCE)'); dropped = true; state.phase = 'dropped'; }
        catch (error) { errors.push(error); }
      }
    }
    // Always inspect separately, including a failed DROP and unclaimed/duplicate
    // CREATE. A foreign database is observed and preserved, never dropped.
    try {
      after = readDatabase(state);
      if (claimed(state) || state.phase === 'dropped') {
        if (after) errors.push(new Error('traffic database cleanup still observes the original name: ' + state.name));
        else state.phase = 'cleaned';
      }
    } catch (error) { errors.push(error); }
    if (errors.length) throw new AggregateError(errors, 'traffic database cleanup failed for ' + state.name);
    return { database: state.name, expectedMarker: state.marker, dropped, exists: !!after,
      markerMatches: matchesMarker(state, after), oid: after?.oid, phase: state.phase };
  }
  async function cleanup() {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      const errors = (await Promise.allSettled([...clients].map(client => client.$disconnect())))
        .filter(result => result.status === 'rejected').map(result => result.reason);
      clients.clear();
      try {
        const result = cleanupDatabase(database);
        t.diagnostic('original traffic database cleanup ' + JSON.stringify(result));
      } catch (error) { errors.push(error); }
      if (ownsOutput) {
        try {
          noOutputLinks(output); assert.equal(fs.realpathSync(output), output);
          fs.rmSync(output, { recursive: true }); assert.equal(fs.existsSync(output), false);
          ownsOutput = false;
        } catch (error) { errors.push(error); }
      }
      if (ownsParent) {
        try { fs.rmdirSync(outputParent); ownsParent = false; }
        catch (error) { if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT') errors.push(error); }
      }
      if (errors.length) throw new AggregateError(errors, 'traffic fixture cleanup failed');
    })();
    return cleanupPromise;
  }
  const signals = [['SIGINT', 130], ['SIGTERM', 143]].map(([name, status]) => {
    const handler = () => { cleanup().then(() => process.exit(status), error => { console.error(error.message); process.exit(1); }); };
    process.once(name, handler); return [name, handler];
  });
  try {
    ownsParent = prepareParent(); ownsOutput = createOutput(output);
    const contested = path.join(output, 'contended-output'), sentinel = path.join(contested, 'owner.txt');
    let fixtureOwnsContested = false, contenderOwnsOutput = false;
    try {
      assert.throws(() => { contenderOwnsOutput = createOutput(contested, () => {
        fs.mkdirSync(contested); fixtureOwnsContested = true; fs.writeFileSync(sentinel, 'original-fixture-owner');
      }); }, error => error.code === 'EEXIST');
      assert.equal(contenderOwnsOutput, false);
      assert.equal(fs.readFileSync(sentinel, 'utf8'), 'original-fixture-owner');
      assert.throws(() => createOutput(contested), /exclusively new/);
      assert.equal(fs.readFileSync(sentinel, 'utf8'), 'original-fixture-owner');
    } finally {
      // Only the acknowledged competing fixture owner releases its own directory.
      if (fixtureOwnsContested) { noOutputLinks(contested); fs.rmSync(contested, { recursive: true }); }
    }
    t.diagnostic('atomic mkdir EEXIST and preexist rejection preserved the competing owner; contender claimed no output');
    const prismaPackage = installedFile('prisma', 'package.json'), clientPackage = installedFile('@prisma/client', 'package.json');
    assert.equal(JSON.parse(fs.readFileSync(prismaPackage, 'utf8')).version, '5.22.0');
    assert.equal(JSON.parse(fs.readFileSync(clientPackage, 'utf8')).version, '5.22.0');
    const preload = path.join(output, 'no-env.cjs');
    fs.writeFileSync(preload, [
      '"use strict";',
      "const fs=require('node:fs'),path=require('node:path'),{fileURLToPath}=require('node:url');",
      "const isEnv=f=>path.basename(f instanceof URL?fileURLToPath(f):Buffer.isBuffer(f)?f.toString():typeof f==='string'?f:'').startsWith('.env');",
      'const exists=fs.existsSync;fs.existsSync=f=>isEnv(f)?false:exists(f);',
      "for(const key of ['readFileSync','readFile']){const read=fs[key];fs[key]=function(f,...args){if(isEnv(f))throw Error('traffic fixture forbids environment files');return read.call(this,f,...args);};}",
      "const read=fs.promises.readFile;fs.promises.readFile=async(f,...args)=>{if(isEnv(f))throw Error('traffic fixture forbids environment files');return read(f,...args);};",
    ].join('\n'));
    const schema = path.join(output, 'schema.prisma');
    fs.writeFileSync(schema, [
      'generator client {', '  provider = "prisma-client-js"', '  output = "./client"', '}',
      'datasource db {', '  provider = "postgresql"', '  url = "postgresql://offline@127.0.0.1:1/mcp_traffic_offline"', '}',
      'model TrafficBucket {', '  id String @id @db.VarChar(191)', '  scopeKey String @db.Char(64)',
      '  bucketStart DateTime @db.Timestamp(3)', '  count Int', '  createdAt DateTime @db.Timestamp(3)',
      '  updatedAt DateTime @db.Timestamp(3)', '  @@unique([scopeKey, bucketStart])', '  @@map("client_api_rate_buckets")', '}',
    ].join('\n'));
    fs.mkdirSync(path.join(output, 'tmp'));
    execFileSync(process.execPath, [installedFile('prisma', 'build/index.js'), 'generate', '--schema', schema],
      { cwd: output, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
        NODE_OPTIONS: [process.env.NODE_OPTIONS, '--require=' + JSON.stringify(preload)].filter(Boolean).join(' '),
        PRISMA_GENERATE_NO_AUTO_INSTALL: 'true',
        TMPDIR: path.join(output, 'tmp'), TEMP: path.join(output, 'tmp'), TMP: path.join(output, 'tmp') } });
    const clientDirectory = path.join(output, 'client');
    assert.equal(fs.realpathSync(clientDirectory), clientDirectory);
    const { PrismaClient, Prisma } = require(path.join(clientDirectory, 'index.js'));
    assert.equal(Prisma.prismaVersion.client, '5.22.0');
    const version = psql('SHOW server_version_num');
    assert.equal(Math.floor(Number(version) / 10000), 17);
    createDatabase(database);
    psql('CREATE SCHEMA traffic_custom', database.name);
    const sourceSha256 = createHash('sha256').update(sourceText).digest('hex');
    for (const schemaName of ['public', 'traffic_custom']) {
      const url = new URL('postgresql://127.0.0.1:5432/' + database.name);
      url.username = user; url.searchParams.set('schema', schemaName); url.searchParams.set('connection_limit', '1');
      const pair = [new PrismaClient({ datasources: { db: { url: url.href } } }), new PrismaClient({ datasources: { db: { url: url.href } } })];
      pair.forEach(client => clients.add(client));
      const sessionSql = "SELECT current_setting('TimeZone') AS timezone, current_schema() AS schema, pg_backend_pid() AS pid";
      const defaults = await Promise.all(pair.map(async client => (await client.$queryRawUnsafe(sessionSql))[0]));
      await pair[0].$executeRawUnsafe('CREATE TABLE "client_api_rate_buckets" ("id" VARCHAR(191) PRIMARY KEY, "scopeKey" CHAR(64) NOT NULL, '
        + '"bucketStart" TIMESTAMP(3) NOT NULL, "count" INTEGER NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL, '
        + 'UNIQUE ("scopeKey", "bucketStart"))');
      const consume = async (client, timezone) => {
        const index = pair.indexOf(client); assert.ok(index >= 0);
        try {
          return await client.$transaction(async native => {
            const [before] = await native.$queryRawUnsafe(sessionSql);
            assert.deepEqual(before, defaults[index], 'pooled Native begins with its original session defaults');
            assert.ok(['UTC', 'Asia/Shanghai'].includes(timezone));
            await native.$executeRawUnsafe("SET LOCAL TIME ZONE '" + timezone + "'");
            const [session] = await native.$queryRawUnsafe(sessionSql);
            assert.equal(session.timezone, timezone); assert.equal(session.schema, schemaName);
            const [wire] = await native.$queryRawUnsafe('SELECT pg_typeof($1)::text AS type', bucketStart);
            assert.equal(wire.type, 'timestamp with time zone');
            assert.equal(await engine.write(native, scopeKey, bucketStart), 1);
            const rows = await engine.read(native, scopeKey, bucketStart);
            assert.equal(rows.length, 1);
            return { count: engine.check(rows[0].count, policy, bucketStart, windowMs), pid: session.pid, wireType: wire.type };
          }, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 });
        } finally {
          const [after] = await client.$queryRawUnsafe(sessionSql);
          assert.deepEqual(after, defaults[index], 'success and rollback must restore this same pooled Native session');
        }
      };
      const accepted = [await consume(pair[0], 'UTC'), await consume(pair[1], 'Asia/Shanghai'), await consume(pair[0], 'UTC')];
      const buckets = () => pair[0].$queryRawUnsafe('SELECT "bucketStart", "count", pg_typeof("bucketStart")::text AS type FROM "client_api_rate_buckets" ORDER BY "bucketStart"');
      const stored = await buckets();
      t.diagnostic(JSON.stringify({ schema: schemaName, prisma: Prisma.prismaVersion.client, pg: version, sourceSha256,
        wireType: accepted[0].wireType, counts: accepted.map(row => row.count), buckets: stored.map(row => ({ at: row.bucketStart.toISOString(), count: row.count, type: row.type })) }));
      assert.notEqual(accepted[0].pid, accepted[1].pid, 'UTC and Shanghai must use independent Native connections');
      assert.deepEqual(accepted.map(row => row.count), [1, 2, 3]);
      assert.equal(stored.length, 1); assert.equal(stored[0].type, 'timestamp without time zone');
      assert.equal(stored[0].bucketStart.getTime(), bucketStart.getTime()); assert.equal(stored[0].count, 3);
      for (const [client, timezone] of [[pair[1], 'Asia/Shanghai'], [pair[0], 'UTC']]) {
        await assert.rejects(() => consume(client, timezone), /Original MCP traffic metering unavailable/);
        const after = await buckets();
        assert.equal(after.length, 1); assert.equal(after[0].count, 3, 'rejected increment must roll back in the owner Native transaction');
      }
      t.diagnostic(schemaName + ': both timezone limit rejections rolled back; one bucket remains at count 3; same pooled sessions restored their original TimeZone/schema/PID');
      for (const client of pair) { await client.$disconnect(); clients.delete(client); }
    }
    const original = newDatabase();
    try {
      createDatabase(original);
      const originalRow = readDatabase(original);
      const contender = { ...original, marker: 'mcp-traffic-utc:' + randomUUID(), phase: 'not_attempted' };
      assert.throws(() => createDatabase(contender), error => error.sqlstate === '42P04');
      assert.equal(contender.phase, 'duplicate'); assert.equal(claimed(contender), false);
      const duplicateCleanup = cleanupDatabase(contender);
      assert.equal(duplicateCleanup.dropped, false); assert.equal(duplicateCleanup.exists, true);
      assert.deepEqual(readDatabase(original), originalRow);
      const uncertain = { ...contender, marker: 'mcp-traffic-utc:' + randomUUID(), phase: 'not_attempted' };
      assert.throws(() => createDatabase(uncertain, () => { throw new Error('fixture missing CREATE acknowledgement'); }),
        error => error.code === 'MCP_TRAFFIC_CREATE_UNCONFIRMED');
      assert.equal(uncertain.phase, 'unknown'); assert.equal(claimed(uncertain), false);
      const uncertainCleanup = cleanupDatabase(uncertain);
      assert.equal(uncertainCleanup.dropped, false); assert.equal(uncertainCleanup.exists, true);
      assert.deepEqual(readDatabase(original), originalRow);
      t.diagnostic('real 42P04 and injected unknown acknowledgement preserved the original database OID/marker; neither contender issued DROP');
    } finally {
      const result = cleanupDatabase(original); assert.equal(result.exists, false);
    }
    const uncertainOwned = newDatabase();
    try {
      // Only the acknowledgement is substituted. CREATE/COMMENT/catalog/DROP
      // use actual PostgreSQL, and recovery never reissues CREATE or changes key.
      assert.throws(() => createDatabase(uncertainOwned, state => {
        runCreate(state); throw new Error('fixture lost successful CREATE acknowledgement');
      }), error => error.code === 'MCP_TRAFFIC_CREATE_UNCONFIRMED');
      assert.equal(uncertainOwned.phase, 'reconciled'); assert.equal(claimed(uncertainOwned), true);
      assert.equal(matchesMarker(uncertainOwned, readDatabase(uncertainOwned)), true);
    } finally {
      const result = cleanupDatabase(uncertainOwned); assert.equal(result.dropped, true); assert.equal(result.exists, false);
    }
    t.diagnostic('injected unknown successful acknowledgement reconciled the original unique marker and dropped only its verified database');
  } finally {
    try { await cleanup(); } finally { for (const [name, handler] of signals) process.removeListener(name, handler); }
  }
});

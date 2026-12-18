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
  const ownedParent = !fs.existsSync(outputParent);
  const user = process.env.MCP_TRAFFIC_PGUSER || os.userInfo().username;
  assert.match(user, /^[A-Za-z_][A-Za-z0-9_-]*$/);
  const executable = process.env.MCP_TRAFFIC_PSQL || (process.platform === 'darwin' ? '/Applications/Postgres.app/Contents/Versions/17/bin/psql' : 'psql');
  const database = 'zelo_pg_pm_ci_mcp_traffic_' + process.pid + '_' + randomBytes(4).toString('hex');
  assert.match(database, /^zelo_pg_pm_ci_mcp_traffic_[0-9]+_[a-f0-9]{8}$/);
  const clients = new Set();
  let ownsOutput = false, ownsDatabase = false, cleanupPromise;
  const psql = (statement, selectedDatabase = 'postgres') => execFileSync(executable,
    ['-X', '-w', '-h', '127.0.0.1', '-p', '5432', '-U', user, '-d', selectedDatabase, '-At', '-v', 'ON_ERROR_STOP=1', '-c', statement],
    { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, LANG: 'C', LC_ALL: 'C',
      PGAPPNAME: 'mcp-traffic-utc-fixture', PGPASSFILE: path.join(output, 'no-pgpass'), PGSERVICEFILE: path.join(output, 'no-pgservice') } }).trim();
  async function cleanup() {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      const errors = (await Promise.allSettled([...clients].map(client => client.$disconnect())))
        .filter(result => result.status === 'rejected').map(result => result.reason);
      clients.clear();
      if (ownsDatabase) {
        try {
          psql('DROP DATABASE IF EXISTS "' + database + '" WITH (FORCE)');
          assert.equal(psql("SELECT count(*) FROM pg_database WHERE datname = '" + database + "'"), '0');
          ownsDatabase = false;
          t.diagnostic('owned traffic database dropped and catalog absence verified');
        } catch (error) { errors.push(error); }
      }
      if (ownsOutput) {
        try {
          noOutputLinks(output);
          if (fs.existsSync(output)) {
            assert.equal(fs.realpathSync(output), output);
            fs.rmSync(output, { recursive: true });
          }
          assert.equal(fs.existsSync(output), false);
          ownsOutput = false;
          if (ownedParent && fs.existsSync(outputParent)) fs.rmdirSync(outputParent);
        } catch (error) { errors.push(error); }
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
    ownsOutput = true; fs.mkdirSync(output, { recursive: true });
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
        NODE_OPTIONS: '--require=' + JSON.stringify(preload), PRISMA_GENERATE_NO_AUTO_INSTALL: 'true',
        TMPDIR: path.join(output, 'tmp'), TEMP: path.join(output, 'tmp'), TMP: path.join(output, 'tmp') } });
    const clientDirectory = path.join(output, 'client');
    assert.equal(fs.realpathSync(clientDirectory), clientDirectory);
    const { PrismaClient, Prisma } = require(path.join(clientDirectory, 'index.js'));
    assert.equal(Prisma.prismaVersion.client, '5.22.0');
    const version = psql('SHOW server_version_num');
    assert.equal(Math.floor(Number(version) / 10000), 17);
    assert.equal(psql("SELECT count(*) FROM pg_database WHERE datname = '" + database + "'"), '0');
    // Reserve this verified-absent unique name before CREATE, so an unknown
    // acknowledgement is cleaned without touching an existing database.
    ownsDatabase = true; psql('CREATE DATABASE "' + database + '" ENCODING \'UTF8\' TEMPLATE template0');
    psql('CREATE SCHEMA traffic_custom', database);
    const sourceSha256 = createHash('sha256').update(sourceText).digest('hex');
    for (const schemaName of ['public', 'traffic_custom']) {
      const url = new URL('postgresql://127.0.0.1:5432/' + database);
      url.username = user; url.searchParams.set('schema', schemaName); url.searchParams.set('connection_limit', '1');
      const pair = [new PrismaClient({ datasources: { db: { url: url.href } } }), new PrismaClient({ datasources: { db: { url: url.href } } })];
      pair.forEach(client => clients.add(client));
      await pair[0].$executeRawUnsafe('CREATE TABLE "client_api_rate_buckets" ("id" VARCHAR(191) PRIMARY KEY, "scopeKey" CHAR(64) NOT NULL, '
        + '"bucketStart" TIMESTAMP(3) NOT NULL, "count" INTEGER NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL, '
        + 'UNIQUE ("scopeKey", "bucketStart"))');
      const consume = (client, timezone) => client.$transaction(async native => {
        assert.ok(['UTC', 'Asia/Shanghai'].includes(timezone));
        await native.$executeRawUnsafe("SET LOCAL TIME ZONE '" + timezone + "'");
        const [session] = await native.$queryRawUnsafe("SELECT current_setting('TimeZone') AS timezone, current_schema() AS schema, pg_backend_pid() AS pid");
        assert.equal(session.timezone, timezone); assert.equal(session.schema, schemaName);
        const [wire] = await native.$queryRawUnsafe('SELECT pg_typeof($1)::text AS type', bucketStart);
        assert.equal(wire.type, 'timestamp with time zone');
        assert.equal(await engine.write(native, scopeKey, bucketStart), 1);
        const rows = await engine.read(native, scopeKey, bucketStart);
        assert.equal(rows.length, 1);
        return { count: engine.check(rows[0].count, policy, bucketStart, windowMs), pid: session.pid, wireType: wire.type };
      }, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 });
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
      t.diagnostic(schemaName + ': both timezone limit rejections rolled back; one bucket remains at count 3');
      for (const client of pair) { await client.$disconnect(); clients.delete(client); }
    }
  } finally {
    try { await cleanup(); } finally { for (const [name, handler] of signals) process.removeListener(name, handler); }
  }
});

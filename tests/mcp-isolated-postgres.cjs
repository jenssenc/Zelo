"use strict";
/** Explicit real PostgreSQL 17 DDL/transaction smoke on a new owned database.
 * Uses only loopback psql, never .env, an existing business DB or server control.
 * --native-stores keeps the original TS stores and a real prepared-SQL driver;
 * identity/grant/goal metadata remain explicit fixtures, not production authority.
 * tests/helpers/mcp-native-source.cjs can prepare the explicitly selected
 * independent source fixture from the owning packages in this worktree.
 * Every exit drops only this run's database and removes its own temporary files. */
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const { randomBytes, randomUUID, createHash } = require('node:crypto');
const root = fs.realpathSync(path.join(__dirname, '..'));
// MCP engine sources stay in this tree. MCP_TEST_SOURCE_ROOT selects only the
// explicitly prepared independent Rental fixture used by the full native mode.
const output = path.resolve(process.env.MCP_TEST_OUTPUT_ROOT || path.join(root, 'output/.tmp/mcp-isolated-postgres'));
const relative = path.relative(path.join(root, 'output/.tmp'), output);
assert.ok(relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
const hash = value => createHash('sha256').update(value).digest('hex');
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const literal = value => { assert.ok(!value.includes('\0')); return "'" + value.replaceAll("'", "''") + "'"; };
const executable = process.env.MCP_TEST_PSQL || (process.platform === 'darwin' ? '/Applications/Postgres.app/Contents/Versions/17/bin/psql' : 'psql');
const user = process.env.MCP_TEST_PGUSER || os.userInfo().username;
assert.match(user, /^[A-Za-z_][A-Za-z0-9_-]*$/);
async function compiledStores(directory) {
  const { createRequire, isBuiltin } = require('node:module'), { pathToFileURL } = require('node:url');
  // Reuse only an explicitly selected, fixed artifact in this worktree. Every
  // original source hash and the real package manifest must still match. This
  // does not claim a fresh type check or copy another tree's generated client.
  if (process.env.MCP_VERIFIED_STORE_ARTIFACT) {
    const artifact = fs.realpathSync(process.env.MCP_VERIFIED_STORE_ARTIFACT);
    const relative = path.relative(fs.realpathSync(output), artifact);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    const previous = JSON.parse(fs.readFileSync(path.join(artifact, 'scope.json'), 'utf8'));
    assert.ok(Object.keys(previous.sourceHashes).length >= 14);
    for (const [file, expected] of Object.entries(previous.sourceHashes)) {
      const source = path.resolve(root, file), within = path.relative(root, source);
      assert.ok(within && !within.startsWith('..') && !path.isAbsolute(within));
      assert.equal(hash(fs.readFileSync(source)), expected, file);
    }
    assert.deepEqual(fs.readFileSync(path.join(artifact, 'node_modules/@rental-os/mcp-server/package.json')),
      fs.readFileSync(path.join(root, 'packages/mcp-server/package.json')));
    const build = path.join(directory, 'store-build'); fs.mkdirSync(build, { recursive: true });
    writeJson(path.join(build, 'scope.json'), { ...previous, verifiedReuse: artifact,
      currentSourceHashesMatched: true, freshMcpTypecheck: false });
    return import(pathToFileURL(path.join(artifact, 'consumer-build/consumer.mjs')).href);
  }
  const toolchainRoot = path.resolve(process.env.MCP_TEST_TOOLCHAIN_ROOT || root);
  const dependencyDirectory = path.join(toolchainRoot, "node_modules");
  const dependencyRequire = createRequire(path.join(dependencyDirectory, "typescript/package.json"));
  // Resolve each third-party package from the chosen installation. A missing
  // prerequisite cannot fall through to an ancestor or a private Harness checkout.
  function resolveDependency(specifier) {
    if (isBuiltin(specifier)) return specifier;
    const packageName = specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
    const packageDirectory = path.join(dependencyDirectory, packageName);
    if (!fs.existsSync(path.join(packageDirectory, "package.json"))) {
      const error = new Error(`MCP test prerequisite ${packageName} is missing from ${dependencyDirectory}. Set MCP_TEST_TOOLCHAIN_ROOT to an existing installation containing this package.`);
      error.code = "MCP_TEST_PREREQUISITE";
      throw error;
    }
    const resolved = dependencyRequire.resolve(specifier);
    const relative = path.relative(fs.realpathSync(packageDirectory), fs.realpathSync(resolved));
    assert.ok(relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative),
      `MCP test dependency ${specifier} resolved outside its selected package`);
    return resolved;
  }
  function installed(specifier) { return dependencyRequire(resolveDependency(specifier)); }
  installed.resolve = resolveDependency;
  const compiler = createRequire(path.join(root, 'packages/mcp-server/package.json')).resolve('typescript');
  assert.ok(fs.realpathSync(compiler).startsWith(root + path.sep), 'MCP compiler must belong to this worktree');
  const ts = dependencyRequire(compiler);
  installed.resolve("@types/node/package.json");
  installed.resolve("@modelcontextprotocol/server");
  const source = path.join(root, 'packages/mcp-server'), build = path.join(directory, 'store-build');
  const staged = path.join(build, 'node_modules/@rental-os/mcp-server'); fs.mkdirSync(staged, { recursive: true });
  fs.copyFileSync(path.join(source, 'package.json'), path.join(staged, 'package.json'));
  const options = { strict: true, skipLibCheck: true, declaration: true, target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    types: ['node'], typeRoots: [path.join(dependencyDirectory, '@types')],
    rootDir: path.join(source, 'src'), outDir: path.join(staged, 'dist'),
    paths: { '@modelcontextprotocol/server': [path.join(path.dirname(installed.resolve('@modelcontextprotocol/server')), 'index.d.mts')] } };
  const check = program => {
    const diagnostics = ts.getPreEmitDiagnostics(program);
    assert.equal(diagnostics.length, 0, diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n'));
    const result = program.emit(); assert.equal(result.emitSkipped, false); assert.equal(result.diagnostics.length, 0);
  };
  const entries = ['prisma-oauth-store.ts', 'prisma-mcp-read-budget.ts', 'prisma-mcp-read-accounting.ts', 'prisma-mcp-read-bindings.ts'];
  const program = ts.createProgram(entries.map(name => path.join(source, 'src', name)), options); check(program);
  const consumer = path.join(build, 'consumer.mts');
  fs.writeFileSync(consumer, [
    'export { createPrismaOAuthStore } from "@rental-os/mcp-server/prisma-oauth-store";',
    'export { createPrismaMcpReadBudget } from "@rental-os/mcp-server/prisma-mcp-read-budget";',
    'export { OriginalMcpReadBudgetError, captureMcpReadInput } from "@rental-os/mcp-server/persistent-read-accounting";',
    'export { createPrismaMcpReadAccounting } from "@rental-os/mcp-server/prisma-mcp-read-accounting";',
    'export { createPrismaMcpReadBindings } from "@rental-os/mcp-server/prisma-mcp-read-bindings";',
    'export { createPersistentOAuthTokenService, createPersistentOAuthResourceVerifier, oauthCredentialDigest } from "@rental-os/mcp-server/persistent-oauth-tokens";',
  ].join('\n'));
  check(ts.createProgram([consumer], { ...options, rootDir: build, outDir: path.join(build, 'consumer-build') }));
  const hashes = {};
  for (const file of program.getSourceFiles()) {
    const relative = path.relative(options.rootDir, file.fileName);
    if (!file.isDeclarationFile && relative && !relative.startsWith('..') && !path.isAbsolute(relative))
      hashes[path.relative(root, file.fileName).replace(/\\/g, '/')] = hash(fs.readFileSync(file.fileName));
  }
  assert.ok(Object.keys(hashes).length >= entries.length);
  writeJson(path.join(build, 'scope.json'), { strict: 'OAuth/read-budget/input-bound accounting actual dependency closure and public NodeNext ESM consumer', sourceHashes: hashes, compilerVersion: ts.version,
    driver: 'owned native SQL prepared statements, NOT PrismaClient', bindings: 'explicit identity/grant/goal fixtures' });
  return import(pathToFileURL(path.join(build, 'consumer-build/consumer.mjs')).href);
}

/** Actual persistence/native SQL behavior only. The fixed grant and goal producers
 * below are TEST metadata, not completed human consent or production authority. */
async function verifyNativeStores(api, databases, receipt, includeOriginalRequest = true) {
  const signal = new AbortController().signal;
  const resource = 'https://mcp.example.invalid/mcp', expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const grant = { id: 'store-fixture-grant', subject: 'store-fixture-user', revision: 1, clientId: 'fixture-client', resource,
    scopes: ['catalog:read'], expiresAt };
  await databases[0].$executeRaw`CREATE TABLE mcp_native_oauth_audit ("authorizationId" VARCHAR(200) PRIMARY KEY, "grantId" VARCHAR(200) NOT NULL, "revision" INTEGER NOT NULL)`;
  let failAudit = false;
  const audit = { async record(tx, original) {
    assert.equal(await tx.$executeRaw`INSERT INTO mcp_native_oauth_audit VALUES (${original.authorizationId}, ${original.grantId}, ${original.authorizationRevision})`, 1);
    if (failAudit) throw new Error('fixture audit failure after native insertion');
  } };
  const stores = databases.map(db => api.createPrismaOAuthStore(db, audit));
  const verifierText = 'v'.repeat(43), challenge = createHash('sha256').update(verifierText).digest('base64url');
  const codeFor = name => ({ digest: api.oauthCredentialDigest('fixture-code-' + name), authorizationId: 'fixture-consent-' + name,
    authorizationRevision: 1, grantId: grant.id, subject: grant.subject, grantRevision: 1, clientId: grant.clientId, resource,
    scopes: grant.scopes, redirectUri: 'http://127.0.0.1:49152/callback', codeChallengeMethod: 'S256', codeChallenge: challenge,
    expiresAt, consumedFamilyId: null });
  const failedCode = codeFor('audit-rollback'); failAudit = true;
  await assert.rejects(() => stores[0].transaction(tx => tx.insertCode(failedCode), signal)); failAudit = false;
  assert.deepEqual(await databases[0].$queryRaw`SELECT "authorizationId" FROM "mcp_oauth_codes" WHERE "authorizationId" = ${failedCode.authorizationId}`, []);
  assert.deepEqual(await databases[1].$queryRaw`SELECT "authorizationId" FROM mcp_native_oauth_audit WHERE "authorizationId" = ${failedCode.authorizationId}`, []);
  receipt.checks.push('actual native SQL transaction rolls back both code and inserted audit on failure');
  const config = { enabled: true, resourceUrl: resource, allowedScopes: grant.scopes, accessTtlSeconds: 900, refreshTtlSeconds: 3600 };
  const services = stores.map(store => api.createPersistentOAuthTokenService(config, store, {
    current: async () => structuredClone(grant),
    revocationOwner: async (grantId, clientId) => grantId === grant.id && clientId === grant.clientId,
  }));
  const reader = api.createPersistentOAuthResourceVerifier(config, stores[0], { current: async () => structuredClone(grant) });
  const credentials = [], races = [];
  for (const kind of ['code', 'refresh']) {
    const code = codeFor(kind); let escaped;
    await stores[0].transaction(async tx => {
      escaped = tx; await tx.insertCode(code); assert.deepEqual(await tx.readCodeForAuthorization(code.authorizationId), code);
      assert.throws(() => stores[1].native(tx));
    }, signal);
    assert.throws(() => stores[0].native(escaped)); await assert.rejects(() => escaped.readCode(code.digest));
    const input = { clientId: grant.clientId, clientRevision: 1, resource, redirectUri: code.redirectUri,
      code: 'fixture-code-' + kind, codeVerifier: verifierText };
    const before = kind === 'refresh' ? await services[0].exchangeCode(input, signal) : undefined;
    if (before) { credentials.push(before.access_token, before.refresh_token); assert.equal((await reader.verifyAccessToken(before.access_token)).subject, grant.subject); }
    // Independent real clients/transactions compete; no JS queue serializes them.
    const results = await Promise.allSettled(services.map(service => kind === 'code' ? service.exchangeCode(input, signal)
      : service.refresh({ clientId: grant.clientId, clientRevision: 1, resource, refreshToken: before.refresh_token }, signal)));
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    const rejected = results.find(result => result.status === 'rejected').reason;
    if (rejected.code !== 'invalid_grant') assert.equal(rejected.sqlstate, '40001', 'PG Serializable conflict must remain unavailable, never retry');
    const tokens = results.find(result => result.status === 'fulfilled').value;
    credentials.push(input.code, tokens.access_token, tokens.refresh_token);
    const original = await stores[0].transaction(async tx => {
      const recorded = await tx.readCodeForAuthorization(code.authorizationId);
      assert.ok(recorded && recorded.consumedFamilyId);
      const family = await tx.readFamily(recorded.consumedFamilyId);
      assert.ok(family); assert.equal(family.grantId, grant.id);
      return { familyId: family.id, grantId: family.grantId };
    }, signal);
    // This is an explicit credential-reuse rejection probe after the ORIGINAL
    // receipt was observed. It is never an automatic retry of the ambiguous tx.
    await assert.rejects(() => kind === 'code' ? services[0].exchangeCode(input, signal)
      : services[0].refresh({ clientId: grant.clientId, clientRevision: 1, resource, refreshToken: before.refresh_token }, signal), error => error.code === 'invalid_grant');
    assert.equal((await stores[1].transaction(tx => tx.readFamily(original.familyId), signal)).revoked, true);
    await assert.rejects(() => reader.verifyAccessToken(tokens.access_token));
    if (before) await assert.rejects(() => reader.verifyAccessToken(before.access_token));
    races.push({ kind, fulfilled: 1, raceRejection: rejected.code || rejected.sqlstate, originalReceiptObserved: true, explicitKnownReuseRejected: true, winnerAccessRejectedAfterReuse: true });
  }
  const families = await databases[1].$queryRaw`SELECT "revoked" FROM "mcp_oauth_families"`;
  assert.equal(families.length, 2); assert.ok(families.every(row => row.revoked === true));
  const persisted = JSON.stringify([
    await databases[0].$queryRaw`SELECT "recordJson" FROM "mcp_oauth_codes"`, await databases[0].$queryRaw`SELECT "recordJson" FROM "mcp_oauth_families"`,
    await databases[0].$queryRaw`SELECT "recordJson" FROM "mcp_oauth_access"`, await databases[0].$queryRaw`SELECT "recordJson" FROM "mcp_oauth_refresh"`,
  ]);
  for (const credential of credentials) assert.ok(!persisted.includes(credential), 'Only credential digests may be persisted');
  receipt.nativeStoreOAuth = { bindings: 'fixed grant fixture; no production identity or human consent', rollbackCodeAndAudit: true,
    scopedNativeOwnership: true, races, families: families.length, allRevoked: true, noPlaintextCredentials: true };
  receipt.checks.push('actual two-client code/refresh competition and persisted family reuse containment');

  // A fixed TEST producer holds a real source-row fence. It cannot be mistaken
  // for the still-missing production goal/request association or classification.
  const target = { goalId: 'store-fixture-goal', goalRevision: 1, grantId: grant.id, subject: grant.subject, clientId: grant.clientId,
    resource, scopes: grant.scopes, purpose: 'catalog', originalInputHash: 'b'.repeat(64), policyVersion: 'fixture-1' };
  await databases[0].$executeRaw`CREATE TABLE mcp_native_goal_source ("goalId" VARCHAR(200) PRIMARY KEY, "recordJson" JSONB NOT NULL)`;
  await databases[0].$executeRaw`INSERT INTO mcp_native_goal_source VALUES (${target.goalId}, CAST(${JSON.stringify(target)} AS JSONB))`;
  const source = { async resolve(call, tx) {
    const rows = await tx.$queryRaw`SELECT "recordJson" FROM mcp_native_goal_source WHERE "goalId" = ${target.goalId} FOR UPDATE`;
    assert.equal(rows.length, 1); return rows[0].recordJson;
  } };
  const budgets = databases.map(db => api.createPrismaMcpReadBudget(db, source));
  const callFor = n => ({ callId: 'store-fixture-call-' + n, toolName: 'catalog', inputHash: 'c'.repeat(64),
    authorization: { subject: grant.subject, clientId: grant.clientId, resource, scopes: grant.scopes, token: 'fixture-private-token-' + n } });
  const calls = [callFor(1), callFor(2)];
  // PG Serializable write conflicts are fail-closed, never transparently replayed.
  // These two independent accepted calls establish the exact two-read hold first.
  const reservations = [];
  for (const [i, call] of calls.entries()) reservations.push(await budgets[i].reserve(call, signal));
  const refused = await Promise.allSettled([budgets[0].reserve(callFor(4), signal), budgets[1].reserve(callFor(5), signal)]);
  assert.equal(refused.filter(result => result.status === 'rejected' && result.reason instanceof api.OriginalMcpReadBudgetError && result.reason.kind === 'limit').length, 2);
  await assert.rejects(() => budgets[0].reserve(callFor(3), signal), error => error instanceof api.OriginalMcpReadBudgetError && error.kind === 'limit');
  await budgets[1].settle(calls[0], reservations[0], { outcome: 'returned', activeMs: 3 }, signal);
  await budgets[0].markUnknown(calls[1], signal);
  await assert.rejects(() => budgets[1].settle(calls[1], reservations[1], { outcome: 'returned', activeMs: 1 }, signal));
  await budgets[0].settle(calls[0], reservations[0], { outcome: 'returned', activeMs: 3 }, signal);
  const rows = await databases[1].$queryRaw`SELECT "consumedCalls", "consumedActiveMs", "reservedActiveMs", "concurrentReads" FROM "mcp_read_goal_budgets" WHERE "goalId" = ${target.goalId}`;
  assert.deepEqual(rows, [{ consumedCalls: 2, consumedActiveMs: 3, reservedActiveMs: 15000, concurrentReads: 1 }]);
  const states = await databases[0].$queryRaw`SELECT "callId", "state", "activeMs" FROM "mcp_read_calls" ORDER BY "callId"`;
  assert.deepEqual(states, [{ callId: calls[0].callId, state: 'returned', activeMs: 3 }, { callId: calls[1].callId, state: 'unknown', activeMs: null }]);
  receipt.nativeStoreBudget = { bindings: 'fixed database-row goal fixture, not production goal/classification', ...rows[0], states };
  receipt.checks.push('actual two-client reservations / concurrency refusal / cross-store settlement / unknown hold / idempotent terminal');

  const inputTarget = { ...target, goalId: 'store-input-goal' };
  await databases[0].$executeRaw`INSERT INTO mcp_native_goal_source VALUES (${inputTarget.goalId}, CAST(${JSON.stringify(inputTarget)} AS JSONB))`;
  const expected = api.captureMcpReadInput({ query: { keyword: 'private-native-input-fixture', limit: 1 } });
  let lookups = 0, readers = 0;
  const inputSource = { async resolve(call, input, tx) {
    if (JSON.stringify(input) !== JSON.stringify(expected.input)) return undefined; // fixed TEST association, never a caller goal claim
    assert.ok(Object.isFrozen(input) && Object.isFrozen(input.query)); assert.equal(call.inputHash, expected.inputHash); lookups++;
    const found = await tx.$queryRaw`SELECT "recordJson" FROM mcp_native_goal_source WHERE "goalId" = ${inputTarget.goalId} FOR UPDATE`;
    assert.equal(found.length, 1); return found[0].recordJson;
  } };
  const inputAccounting = databases.map(db => api.createPrismaMcpReadAccounting(db, inputSource));
  for (const [i, accounting] of inputAccounting.entries()) assert.equal(await accounting.withCall({ ...calls[0].authorization, token: 'private-native-token-' + i },
    'catalog', { query: { limit: 1, keyword: 'private-native-input-fixture' } }, async () => { readers++; return 'ok'; }, signal), 'ok');
  await assert.rejects(() => inputAccounting[0].withCall(calls[0].authorization, 'catalog', { goalId: inputTarget.goalId, human: true }, async () => { readers++; }, signal));
  const inputBudget = await databases[1].$queryRaw`SELECT "consumedCalls", "consumedActiveMs", "reservedActiveMs", "concurrentReads" FROM "mcp_read_goal_budgets" WHERE "goalId" = ${inputTarget.goalId}`;
  assert.equal(inputBudget.length, 1); assert.equal(inputBudget[0].consumedCalls, 2); assert.equal(inputBudget[0].concurrentReads, 0);
  assert.equal(inputBudget[0].reservedActiveMs, 0); assert.equal(readers, 2); assert.equal(lookups, 4);
  const inputCalls = await databases[0].$queryRaw`SELECT "recordJson" FROM "mcp_read_calls" WHERE "goalId" = ${inputTarget.goalId}`;
  assert.equal(inputCalls.length, 2); assert.ok(inputCalls.every(row => row.recordJson.inputHash === expected.inputHash));
  assert.doesNotMatch(JSON.stringify(inputCalls), /private-native-input-fixture|private-native-token/);
  receipt.inputBoundAccounting = { bindings: 'fixed database-row/input fixture, not production goal/classification', goalId: inputTarget.goalId,
    inputHash: expected.inputHash, ...inputBudget[0], lookups, readers, callerClaimRejected: true, noInputOrTokenStored: true };
  receipt.checks.push('input-bound public accounting consumes frozen input / same native source fence / cross-instance persistent counters / caller claim refusal');

  // Real persistence and locks; ORIGINAL writer/locator/subject are still explicit
  // test fixtures, not a production goal creator, Guard or classified request.
  const options = { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 };
  const bindingTarget = { ...target, goalId: 'store-binding-goal' };
  const bindingOwner = { userId: 'binding-user', tenantId: 'binding-tenant', workspaceId: 'binding-space', grantId: grant.id, grantRevision: 1 };
  const bindingInput = api.captureMcpReadInput({ query: 'private-native-binding-input', limit: 1 });
  const invocation = { toolName: 'catalog', inputHash: bindingInput.inputHash };
  const publication = { target: bindingTarget, owner: bindingOwner, bindings: [invocation] };
  await databases[0].$executeRaw`CREATE TABLE mcp_native_binding_audit ("goalId" VARCHAR(200) PRIMARY KEY, "keysJson" JSONB NOT NULL)`;
  let auditUnavailable = false, policyCurrent = true, currentEntered;
  const loadPublication = async (goalId, tx) => {
    const found = await tx.$queryRaw`SELECT "recordJson" FROM mcp_native_goal_source WHERE "goalId" = ${goalId} FOR UPDATE`;
    if (!found.length) return undefined; assert.equal(found.length, 1); return found[0].recordJson;
  };
  const authority = {
    readExisting: loadPublication,
    locate: async (call, owner) => { assert.equal(owner.dataScope, 'organization'); return bindingTarget.goalId; },
    async current(t, b, owner, tx) {
      currentEntered?.resolve(); assert.equal(owner.dataScope, 'organization');
      const value = await loadPublication(t.goalId, tx); assert.deepEqual(value, publication); assert.deepEqual(b, invocation); return policyCurrent;
    },
    async auditPublished(goalId, keys, tx) {
      assert.equal(await tx.$executeRaw`INSERT INTO mcp_native_binding_audit VALUES (${goalId}, CAST(${JSON.stringify(keys)} AS JSONB))`, 1);
      if (auditUnavailable) throw Error('fixture publication audit failure after native write');
    },
  };
  const subjects = { current: () => ({ ...bindingOwner, dataScope: 'organization' }) };
  const associations = [0, 1].map(() => api.createPrismaMcpReadBindings(authority, subjects));
  auditUnavailable = true;
  await assert.rejects(() => databases[0].$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO mcp_native_goal_source VALUES (${bindingTarget.goalId}, CAST(${JSON.stringify(publication)} AS JSONB))`;
    await associations[0].publishIn(bindingTarget.goalId, tx, signal);
  }, options)); auditUnavailable = false;
  assert.deepEqual(await databases[1].$queryRaw`SELECT "recordJson" FROM mcp_native_goal_source WHERE "goalId" = ${bindingTarget.goalId}`, []);
  assert.deepEqual(await databases[1].$queryRaw`SELECT "bindingKey" FROM "mcp_read_target_bindings" WHERE "goalId" = ${bindingTarget.goalId}`, []);
  assert.deepEqual(await databases[1].$queryRaw`SELECT "goalId" FROM mcp_native_binding_audit WHERE "goalId" = ${bindingTarget.goalId}`, []);
  await databases[0].$transaction(async tx => {
    await tx.$executeRaw`INSERT INTO mcp_native_goal_source VALUES (${bindingTarget.goalId}, CAST(${JSON.stringify(publication)} AS JSONB))`;
    await associations[0].publishIn(bindingTarget.goalId, tx, signal);
  }, options);
  await databases[1].$transaction(tx => associations[1].publishIn(bindingTarget.goalId, tx, signal), options);
  const boundRows = await databases[0].$queryRaw`SELECT "bindingKey", "recordJson", "recordHash" FROM "mcp_read_target_bindings" WHERE "goalId" = ${bindingTarget.goalId}`;
  assert.equal(boundRows.length, 1);
  assert.equal((await databases[1].$queryRaw`SELECT "goalId" FROM mcp_native_binding_audit WHERE "goalId" = ${bindingTarget.goalId}`).length, 1);
  const key = boundRows[0].bindingKey, record = JSON.stringify(boundRows[0].recordJson);
  await assert.rejects(() => databases[1].$executeRaw`INSERT INTO "mcp_read_target_bindings" ("bindingKey", "goalId", "grantId", "grantRevision", "userId", "tenantId", "workspaceId", "toolName", "inputHash", "recordHash", "recordJson") VALUES (${'f'.repeat(64)}, ${bindingTarget.goalId}, ${grant.id}, ${1}, ${bindingOwner.userId}, ${bindingOwner.tenantId}, ${bindingOwner.workspaceId}, ${invocation.toolName}, ${invocation.inputHash}, ${boundRows[0].recordHash}, CAST(${record} AS JSONB))`);
  await assert.rejects(() => databases[1].$executeRaw`UPDATE "mcp_read_target_bindings" SET "grantRevision" = ${0} WHERE "bindingKey" = ${key}`);
  await assert.rejects(() => databases[0].$transaction(async tx => {
    await tx.$executeRaw`UPDATE mcp_native_goal_source SET "recordJson" = CAST(${JSON.stringify({ ...publication, target: { ...bindingTarget, policyVersion: 'retargeted-policy' } })} AS JSONB) WHERE "goalId" = ${bindingTarget.goalId}`;
    await associations[0].publishIn(bindingTarget.goalId, tx, signal);
  }, options));
  assert.deepEqual(await databases[1].$transaction(tx => loadPublication(bindingTarget.goalId, tx), options), publication);
  const boundAccounting = databases.map((db, i) => api.createPrismaMcpReadAccounting(db, associations[i].source));
  let boundReaders = 0;
  for (const [i, accounting] of boundAccounting.entries()) assert.equal(await accounting.withCall({ ...calls[0].authorization, token: 'private-native-binding-token-' + i },
    invocation.toolName, { limit: 1, query: 'private-native-binding-input' }, async () => { boundReaders++; return 'ok'; }, signal), 'ok');
  policyCurrent = false;
  await assert.rejects(() => boundAccounting[0].withCall(calls[0].authorization, invocation.toolName, bindingInput.input, async () => { boundReaders++; }, signal)); policyCurrent = true;
  const boundBudget = await databases[1].$queryRaw`SELECT "consumedCalls", "reservedActiveMs", "concurrentReads" FROM "mcp_read_goal_budgets" WHERE "goalId" = ${bindingTarget.goalId}`;
  assert.deepEqual(boundBudget, [{ consumedCalls: 2, reservedActiveMs: 0, concurrentReads: 0 }]); assert.equal(boundReaders, 2);
  const bindingCall = { ...calls[0], ...invocation };
  // A real competing row lock must fail NOWAIT, not silently return no target.
  const heldBinding = Promise.withResolvers(), releaseBinding = Promise.withResolvers();
  const holdingBinding = databases[0].$transaction(async tx => {
    await tx.$queryRaw`SELECT "bindingKey" FROM "mcp_read_target_bindings" WHERE "bindingKey" = ${key} FOR UPDATE`;
    heldBinding.resolve(); await releaseBinding.promise;
  }, options);
  try {
    await heldBinding.promise;
    await assert.rejects(() => databases[1].$transaction(tx => associations[1].source.resolve(bindingCall, bindingInput.input, tx, signal), options));
  } finally { releaseBinding.resolve(); await holdingBinding; }
  // Exercise the actual inverse wait: publisher owns goal; reader owns binding
  // and waits on goal. Publisher's NOWAIT must roll back and unblock that reader.
  const heldGoal = Promise.withResolvers(); currentEntered = Promise.withResolvers();
  const publishing = databases[0].$transaction(async tx => {
    await loadPublication(bindingTarget.goalId, tx); heldGoal.resolve(); await currentEntered.promise;
    await associations[0].publishIn(bindingTarget.goalId, tx, signal);
  }, options);
  const publishingRejected = assert.rejects(publishing);
  await heldGoal.promise;
  const concurrentRead = databases[1].$transaction(tx => associations[1].source.resolve(bindingCall, bindingInput.input, tx, signal), options);
  await publishingRejected; assert.deepEqual(await concurrentRead, bindingTarget); currentEntered = undefined;
  const allBindings = await databases[1].$queryRaw`SELECT "recordJson" FROM "mcp_read_target_bindings"`;
  assert.equal(allBindings.length, 1); assert.doesNotMatch(JSON.stringify(allBindings), /private-native-binding-input|private-native-binding-token|dataScope/);
  // Codes are observed from the real native PostgreSQL connection, not a JS lock.
  const evidence = databases.flatMap(database => database.stats().sqlstates);
  for (const code of ['23505', '23514', '55P03']) assert.ok(evidence.includes(code), 'Missing actual SQLSTATE ' + code);
  receipt.persistentReadBindings = { bindings: 'original writer/locator/subject fixtures, NOT production goal/Guard', goalId: bindingTarget.goalId,
    rows: 1, rollbackGoalBindingAndAudit: true, identicalPublicationAuditRows: 1, retargetRejected: true,
    nativeUniqueAndRevisionCheck: true, nowaitLockCode: '55P03', inverseWaitUnblocked: true, ...boundBudget[0], readers: boundReaders, noInputOrTokenStored: true };
  receipt.checks.push('persistent original goal/read publication, triple rollback, immutable metadata, real NOWAIT/inverse wait and current-source accounting across native clients');
  if (includeOriginalRequest) await verifyOriginalRequestParticipant(api, databases, grant, receipt);
}

/** Actual original repository method and native locks. Only its ORM, original
 * policy/resource authority and goal locator are explicitly named facades. The
 * three-column fixture is NOT the production Prisma schema or a new migration. */
async function verifyOriginalRequestParticipant(api, databases, grant, receipt) {
  const original = require('./fixtures/mcp/original-identity.cjs');
  const { PrismaOriginalRequestRepository } = original.source('apps/api/src/modules/ai-native/task-request/prisma-original-request.repository.ts');
  const { originalIdentityHash } = original.source('apps/api/src/modules/ai-native/task-request/original-request.authority.ts');
  const { requestFingerprint } = original.source('apps/api/src/modules/rental-core/rental-idempotency.repository.ts');
  const f = original.fixture(), now = new Date(), signal = new AbortController().signal;
  const options = { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 };
  await databases[0].$executeRaw`CREATE TABLE ai_task_original_requests ("id" VARCHAR(36) PRIMARY KEY, "scopeId" VARCHAR(36) NOT NULL, "recordJson" JSONB NOT NULL, CONSTRAINT original_fixture_scope UNIQUE ("scopeId", "id"))`;
  // The current original repository checks the real turn association before
  // accepting metadata. This unbound TEST input has no turn; query an actual
  // empty source table rather than manufacture an empty ORM/SQL response.
  await databases[0].$executeRaw`CREATE TABLE ai_conversation_turns ("conversationId" VARCHAR(36) NOT NULL, "scopeId" VARCHAR(36) NOT NULL, "ownerId" VARCHAR(36) NOT NULL, "originalRequestId" VARCHAR(36) NOT NULL, "capabilityCode" VARCHAR(64) NOT NULL, "capabilityVersion" VARCHAR(64) NOT NULL)`;
  await databases[0].$executeRaw`CREATE TABLE mcp_native_original_request_audit ("goalId" VARCHAR(36) PRIMARY KEY)`;
  await f.run(async current => {
    const context = { contractVersion: original.shared.AI_CONTRACT_DRAFT_VERSION, requestId: 'native-original-request', authorizedAt: now.toISOString(),
      audience: current.audience, actor: { kind: 'user', userId: current.userId }, scope: { kind: 'workspace', tenantId: current.tenantId, workspaceId: current.workspaceId },
      access: { permissions: current.permissions, dataScope: current.dataScope, locationScope: current.locationScope, organizationId: current.organizationId } };
    const row = { id: '00000000-0000-4000-8000-000000000002', scopeId: 'scope-a', audience: 'OPERATOR', ownerKind: 'USER', ownerId: 'user-a',
      contractVersion: original.shared.AI_SCENE_REQUEST_DRAFT_VERSION, sceneCode: 'quote_clarification', sceneVersion: '1', revision: 1,
      requestKey: 'native-original-key', previousRequestId: null, payload: { candidate: { customerType: 'personal' } },
      policyRevision: 1, policyHash: 'c'.repeat(64), authorizationBindingHash: originalIdentityHash(context),
      expiresAt: new Date(now.getTime() + 120000), createdAt: now, status: 'STORED', erasedAt: null, creationClosedAt: null, creationCloseKey: null };
    row.contentHash = requestFingerprint({ version: row.contractVersion, scopeId: row.scopeId, audience: row.audience, ownerKind: row.ownerKind,
      ownerId: row.ownerId, sceneCode: row.sceneCode, sceneVersion: row.sceneVersion, revision: row.revision, previousInputRef: null, input: row.payload });
    const ref = { draftVersion: row.contractVersion, inputRef: row.id }, input = api.captureMcpReadInput({ limit: 1 }), invocation = { toolName: 'catalog', inputHash: input.inputHash };
    await databases[0].$executeRaw`INSERT INTO ai_task_original_requests VALUES (${row.id}, ${row.scopeId}, CAST(${JSON.stringify(row)} AS JSONB))`;
    let auditFailure = false, policy = row.policyHash;
    const currentAuthority = { async current() { return { scopeId: 'scope-a', context: structuredClone(context) }; },
      async create(body) { assert.equal(body.sceneCode, 'quote_clarification'); return { ...await this.current(), sceneVersion: '1', policyRevision: 1, policyHash: policy, expiresAt: row.expiresAt.toISOString() }; },
      async read() { throw Error('must use original current creation-policy check'); } }; // explicit external policy/resource facade
    const forbidden = () => { throw Error('original request escaped caller-native metadata transaction'); };
    const repository = new PrismaOriginalRequestRepository({ $transaction: forbidden, aiScope: { findFirst: forbidden }, aiTask: { findFirst: forbidden }, aiTaskOriginalRequest: { findFirst: forbidden } }, currentAuthority, () => now);
    const nativeView = tx => ({
      $queryRaw(query, ...values) {
        if (Array.isArray(query)) return tx.$queryRaw(query, ...values);
        // Official Prisma.sql carries ordinary strings, while a tagged call
        // carries TemplateStringsArray. Preserve both original parameters and
        // predicates in the same native prepared-statement transaction.
        assert.ok(Array.isArray(query.strings) && Array.isArray(query.values));
        const parts = [...query.strings]; Object.defineProperty(parts, 'raw', { value: [...query.strings] });
        return tx.$queryRaw(parts, ...query.values);
      },
      aiTaskOriginalRequest: { async findFirst({ where }) {
        const found = await tx.$queryRaw`SELECT "recordJson" FROM ai_task_original_requests WHERE "id" = ${where.id} AND "scopeId" = ${where.scopeId} AND ("recordJson" ->> 'audience') = ${where.audience} AND ("recordJson" ->> 'ownerKind') = ${where.ownerKind} AND ("recordJson" ->> 'ownerId') = ${where.ownerId}`;
        assert.ok(found.length <= 1); if (!found.length) return null;
        const value = found[0].recordJson;
        for (const key of ['createdAt', 'expiresAt', 'erasedAt', 'creationClosedAt']) if (value[key] !== null) value[key] = new Date(value[key]);
        return value;
      } },
    }); // real SQL row/lock; Date/ORM projection is NOT a PrismaClient driver
    const observe = (tx, consume) => repository.withCurrentInputIn(nativeView(tx), ref, consume, signal);
    const subject = { userId: current.userId, tenantId: current.tenantId, workspaceId: current.workspaceId, grantId: grant.id, grantRevision: 1 };
    const publication = value => ({ target: { goalId: value.receipt.inputRef, goalRevision: value.receipt.revision, grantId: grant.id,
      subject: grant.subject, clientId: grant.clientId, resource: grant.resource, scopes: grant.scopes, purpose: value.receipt.sceneCode,
      originalInputHash: value.receipt.contentHash, policyVersion: value.policyHash }, owner: subject, bindings: [invocation] });
    const authority = {
      async readExisting(goalId, tx) { assert.equal(goalId, row.id); return observe(tx, async value => publication(value)); },
      async locate(call) { assert.equal(call.inputHash, input.inputHash); return row.id; }, // fixed TEST locator, not production request association
      async current(target, binding, owner, tx) {
        assert.deepEqual(binding, invocation); assert.deepEqual(owner, subject);
        return observe(tx, async value => { assert.deepEqual(target, publication(value).target); return true; });
      },
      async auditPublished(goalId, keys, tx) {
        assert.equal(keys.length, 1); assert.equal(await tx.$executeRaw`INSERT INTO mcp_native_original_request_audit VALUES (${goalId})`, 1);
        if (auditFailure) throw Error('native original publication audit failed');
      },
    };
    const bindings = api.createPrismaMcpReadBindings(authority, { current: () => subject });
    auditFailure = true;
    await assert.rejects(() => databases[0].$transaction(tx => bindings.publishIn(row.id, tx, signal), options)); auditFailure = false;
    assert.deepEqual(await databases[1].$queryRaw`SELECT "bindingKey" FROM "mcp_read_target_bindings" WHERE "goalId" = ${row.id}`, []);
    assert.deepEqual(await databases[1].$queryRaw`SELECT "goalId" FROM mcp_native_original_request_audit WHERE "goalId" = ${row.id}`, []);
    // Preparation commits before the independent budget transaction. Never hold
    // the original goal row in an outer callback while nesting its budget read.
    await databases[0].$transaction(tx => bindings.publishIn(row.id, tx, signal), options);
    const accounting = api.createPrismaMcpReadAccounting(databases[1], bindings.source);
    let readers = 0;
    const authorization = { subject: grant.subject, clientId: grant.clientId, resource: grant.resource, scopes: grant.scopes, token: 'private-original-request-token' };
    assert.equal(await accounting.withCall(authorization, invocation.toolName, input.input, async () => { readers++; return 'ok'; }, signal), 'ok');
    const budget = await databases[0].$queryRaw`SELECT "consumedCalls", "concurrentReads", "reservedActiveMs" FROM "mcp_read_goal_budgets" WHERE "goalId" = ${row.id}`;
    assert.deepEqual(budget, [{ consumedCalls: 1, concurrentReads: 0, reservedActiveMs: 0 }]);
    policy = 'd'.repeat(64);
    await assert.rejects(() => accounting.withCall(authorization, invocation.toolName, input.input, async () => { readers++; }, signal)); policy = row.policyHash;
    assert.equal(readers, 1);
    const held = Promise.withResolvers(), release = Promise.withResolvers();
    const holder = databases[0].$transaction(tx => observe(tx, async () => { held.resolve(); await release.promise; }), options);
    try {
      await held.promise;
      await assert.rejects(() => databases[1].$transaction(tx => tx.$queryRaw`SELECT "id" FROM ai_task_original_requests WHERE "scopeId" = ${row.scopeId} AND "id" = ${row.id} FOR UPDATE NOWAIT`, options));
    } finally { release.resolve(); await holder; }
    await assert.rejects(() => databases[0].$transaction(tx => observe(tx, async () => {
      await tx.$executeRaw`UPDATE ai_task_original_requests SET "recordJson" = CAST(${JSON.stringify({ ...row, creationClosedAt: now.toISOString(), creationCloseKey: 'changed-in-participant' })} AS JSONB) WHERE "id" = ${row.id}`;
    }), options));
    const persisted = await databases[1].$queryRaw`SELECT "recordJson" FROM ai_task_original_requests WHERE "id" = ${row.id}`;
    assert.equal(persisted.length, 1); assert.equal(persisted[0].recordJson.creationClosedAt, null);
    assert.equal((await databases[1].$queryRaw`SELECT "goalId" FROM mcp_native_original_request_audit WHERE "goalId" = ${row.id}`).length, 1);
    receipt.originalRequestNative = { source: 'actual original repository method; SQL/ORM/date and policy/locator facades, NOT production goal/Prisma schema',
      originalInputRef: row.id, rowFenceBusyRejected: true, originalRowChangeRolledBack: true, auditAndBindingRolledBack: true,
      metadataPreparationCommittedBeforeBudget: true, ...budget[0], readers, noTaskOrModel: true };
    receipt.checks.push('actual original-request participant under native row lock, same-native MCP binding/audit rollback, separate committed preparation and current-source budget');
  });
}


const { test } = require('node:test');
assert.ok(process.argv[2] === undefined || ['--decision-types', '--persistence-only', '--native-stores', '--original-request'].includes(process.argv[2]), 'Unknown explicit PostgreSQL smoke mode');
const mode = process.argv[2] || 'ddl', nativeStores = ['--persistence-only', '--native-stores', '--original-request'].includes(mode);
test('MCP ' + mode + ' invariants on an owned PostgreSQL 17 database', { timeout: 180000 }, async () => {
  const directory = path.join(output, 'isolated-postgres-' + process.pid);
  const database = 'zelo_pg_pm_ci_mcp_' + process.pid + '_' + randomBytes(8).toString('hex');
  assert.match(database, /^zelo_pg_pm_ci_mcp_[0-9]+_[a-f0-9]{16}$/); assert.ok(Buffer.byteLength(database) <= 63);
  const schema = process.env.MCP_TEST_PGSCHEMA || 'public'; assert.match(schema, /^[a-z_][a-z0-9_]{0,62}$/);
  const receipt = { engine: 'postgresql', mode, database, schema, bindings: 'explicit SQL metadata fixtures; no production identity or goal', checks: [] };
  const empty = path.join(directory, 'no-user-config');
  const env = { PATH: process.env.PATH, PGCONNECT_TIMEOUT: '5', PGPASSFILE: empty, PGSERVICEFILE: empty,
    PGOPTIONS: '-c TimeZone=UTC' };
  const args = ['-X', '-q', '-A', '-t', '-h', '127.0.0.1', '-p', '5432', '-U', user, '--set=ON_ERROR_STOP=1', '--set=VERBOSITY=sqlstate'];
  const execute = (source, selected = 'postgres', options = {}) => execFileSync(executable, [...args, '-d', selected],
    { cwd: root, env: { ...env, ...options.env }, input: source, encoding: 'utf8', timeout: options.timeout || 10000, maxBuffer: 1048576 }).trim();
  const marker = 'mcp-isolated-postgres:' + randomUUID();
  let claimed = false, createAttempted = false, ownsDirectory = false, ownsOutput = false;
  const safeOutput = () => {
    for (let current = directory; current !== root; current = path.dirname(current))
      if (fs.existsSync(current)) assert.equal(fs.lstatSync(current).isSymbolicLink(), false, 'No redirected temporary environment');
  };
  const readDatabase = () => {
    const row = execute('SELECT json_build_object(\'oid\',oid::text,\'owner\',pg_get_userbyid(datdba),\'marker\',shobj_description(oid,\'pg_database\'))::text FROM pg_catalog.pg_database WHERE datname=' + literal(database) + ';');
    return row ? JSON.parse(row) : null;
  };
  const ownsDatabase = row => row?.owner === user && row.marker === marker;
  const createDatabase = () => {
    createAttempted = true;
    let reply = '', failure;
    try {
      // Separate -c commands commit independently. A duplicate CREATE cannot
      // overwrite another owner's marker, and an unknown reply is never retried.
      reply = execFileSync(executable, [...args.filter(value => value !== '-q'), '-d', 'postgres',
        '-c', 'CREATE DATABASE "' + database + '" WITH TEMPLATE template0 ENCODING \'UTF8\';',
        '-c', 'COMMENT ON DATABASE "' + database + '" IS ' + literal(marker) + ';'],
      { cwd: root, env, encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) { failure = error; reply = String(error.stdout || ''); }
    const code = /\b(?:ERROR|FATAL):\s*([A-Z0-9]{5})\b/u.exec(String(failure?.stderr || ''))?.[1];
    const row = readDatabase();
    claimed = code !== '42P04' && ownsDatabase(row);
    receipt.databaseOwnership = { marker, oid: claimed ? row.oid : null,
      creation: code === '42P04' ? 'duplicate' : /^CREATE DATABASE$/mu.test(reply) ? 'acknowledged' : claimed ? 'original_marker_reconciled' : 'unconfirmed' };
    if (failure || !claimed) throw new Error('MCP fixture CREATE ' + receipt.databaseOwnership.creation + (code ? ' SQLSTATE ' + code : ''));
  };
  const cleanup = () => {
    const failures = [];
    try {
      let before, observed = false;
      if (createAttempted) {
        try { before = readDatabase(); observed = true; } catch (error) { failures.push(error); }
        if (ownsDatabase(before)) claimed = true;
        if (claimed && observed && before) {
          if (!ownsDatabase(before)) failures.push(new Error('MCP fixture database ownership marker changed'));
          else try { execute('DROP DATABASE "' + database + '" WITH (FORCE);'); } catch (error) { failures.push(error); }
        }
        // Inspect independently even after DROP fails. Presence and a matching
        // OS owner alone cannot authorize cleanup of an unconfirmed CREATE.
        try {
          const after = readDatabase();
          receipt.databaseRemoved = after === null;
          if (claimed && after) failures.push(new Error('MCP fixture database cleanup still observes the original name'));
          if (!after) claimed = false;
        } catch (error) { failures.push(error); }
      }
    } finally {
      if (ownsDirectory) try {
        safeOutput(); assert.equal(fs.realpathSync(directory), directory); fs.rmSync(directory, { recursive: true });
        assert.equal(fs.existsSync(directory), false); ownsDirectory = false; receipt.temporaryRemoved = true;
      } catch (error) { failures.push(error); }
      if (ownsOutput) try { fs.rmdirSync(output); ownsOutput = false; }
      catch (error) { if (error.code !== 'ENOTEMPTY' && error.code !== 'ENOENT') failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, 'MCP fixture cleanup failed');
  };
  const shutdown = status => { try { cleanup(); } finally { process.exit(status); } };
  const onExit = () => cleanup(), onInt = () => shutdown(130), onTerm = () => shutdown(143);
  process.once('exit', onExit); process.once('SIGINT', onInt); process.once('SIGTERM', onTerm);
  try {
    safeOutput(); fs.mkdirSync(path.dirname(output), { recursive: true });
    try { fs.mkdirSync(output); ownsOutput = true; }
    catch (error) { if (error.code !== 'EEXIST') throw error; safeOutput(); assert.ok(fs.lstatSync(output).isDirectory()); }
    assert.ok(!fs.existsSync(directory)); fs.mkdirSync(directory); ownsDirectory = true;
    fs.writeFileSync(empty, '', { mode: 0o600 });
    const version = Number(execute('SHOW server_version_num;')); assert.ok(version >= 170000 && version < 180000, 'Requires PostgreSQL 17');
    assert.equal(execute('SHOW server_encoding;'), 'UTF8'); assert.equal(execute('SHOW TimeZone;'), 'UTC');
    receipt.serverVersion = execute('SHOW server_version;');
    assert.equal(execute('SELECT COUNT(*)::int FROM pg_catalog.pg_database WHERE datname = ' + literal(database) + ';'), '0');
    writeJson(path.join(directory, 'owner.json'), { creator: 'mcp-isolated-postgres', pid: process.pid, database, schema });
    createDatabase();
    if (schema !== 'public') execute('CREATE SCHEMA "' + schema + '";', database);
    env.PGOPTIONS = '-c search_path=' + schema + ',pg_catalog -c TimeZone=UTC';
    const selectedSql = (source, timeout = 10000) => execute(source, database, { timeout });
    assert.equal(selectedSql('SELECT current_database();'), database); assert.equal(selectedSql('SELECT current_schema();'), schema);
    const files = ['postgres-oauth-schema.sql', 'postgres-read-budget-schema.sql', 'postgres-catalog-goal-schema.sql', 'postgres-catalog-goal-intent-schema.sql', 'postgres-catalog-goal-adoption-schema.sql'];
    receipt.schemaHashes = {};
    for (const name of files) {
      const file = path.join(root, 'packages/mcp-server', name), source = fs.readFileSync(file, 'utf8');
      receipt.schemaHashes[name] = hash(source); assert.doesNotMatch(source, /\bpublic\./i);
      for (const identifier of source.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"/g)) assert.ok(Buffer.byteLength(identifier[1]) <= 63);
      selectedSql(source, 60000);
    }
    receipt.tableCount = Number(selectedSql("SELECT COUNT(*)::int FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relkind='r';"));
    assert.equal(receipt.tableCount, 30);
    const missing = selectedSql("SELECT con.conname FROM pg_catalog.pg_constraint con JOIN pg_catalog.pg_class t ON t.oid=con.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=current_schema() AND con.contype='f' AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid=con.conrelid AND i.indisvalid AND i.indpred IS NULL AND NOT EXISTS (SELECT 1 FROM unnest(con.conkey) WITH ORDINALITY AS fk(attnum,pos) WHERE i.indkey[fk.pos::int-1] IS DISTINCT FROM fk.attnum));");
    assert.equal(missing, ''); receipt.checks.push('five native SQL files; exactly 30 tables; current_schema and all FK leading indexes');
    if (nativeStores) {
      const api = await compiledStores(directory), { createNativeSqlDatabase } = require('./helpers/mcp-native-sql.cjs');
      const assertOwned = () => { assert.ok(claimed && fs.existsSync(directory)); assert.equal(fs.realpathSync(directory), directory); };
      const databases = [0, 1].map(() => createNativeSqlDatabase({ executable, args: [...args, '-d', database], env, cwd: root, directory, assertOwned }));
      const context = await databases[0].$queryRaw`SELECT current_database() AS "database", current_schema() AS "schema",
        current_setting('TimeZone') AS "timezone", current_setting('transaction_isolation') AS "isolation"`;
      assert.deepEqual(context, [{ database, schema, timezone: 'UTC', isolation: 'serializable' }]);
      receipt.driverContext = { ...context[0], startup: 'explicit PGOPTIONS', transaction: 'BEGIN Serializable and SET LOCAL',
        pooling: 'one owned psql connection per transaction; NOT PrismaClient' };
      if (mode === '--original-request') await verifyOriginalRequestParticipant(api, databases, { id: 'original-request-fixture-grant', subject: 'original-request-fixture-subject', revision: 1, clientId: 'fixture-client', resource: 'https://mcp.example.invalid/mcp', scopes: ['catalog:read'] }, receipt);
      else await verifyNativeStores(api, databases, receipt, mode !== '--persistence-only');
      if (mode === '--persistence-only') receipt.identityBoundary = 'not selected: independent Rental original-request/identity participant requires the full --native-stores mode';
      receipt.nativeSqlDriver = { type: 'real PostgreSQL PREPARE, not PrismaClient', clients: databases.map(db => db.stats()) };
    } else if (mode === '--decision-types') {
      receipt.decisionProjections = [];
      for (const [index, [file, table]] of [['prisma-oauth-web-consent.ts', 'mcp_oauth_browser_consents'], ['prisma-public-client-review.ts', 'mcp_oauth_public_client_review_drafts'], ['prisma-oauth-notice-review.ts', 'mcp_oauth_notice_review_drafts']].entries()) {
        const source = fs.readFileSync(path.join(root, 'packages/mcp-server/src', file), 'utf8');
        const projection = /CAST\("decidedAt" AS DOUBLE PRECISION\) AS "decidedAt"/.exec(source)?.[0]; assert.ok(projection);
        const view = 'mcp_native_decision_type_' + index;
        selectedSql('CREATE VIEW "' + view + '" AS SELECT ' + projection + ' FROM "' + table + '";');
        const type = selectedSql('SELECT data_type FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=' + literal(view) + ' AND column_name=\'decidedAt\';');
        assert.equal(type, 'double precision'); const entry = { file, sqlType: type, sourceSha256: hash(source), probes: [] }; receipt.decisionProjections.push(entry);
        for (const value of ['NULL','1800000000','9007199254740991','9007199254740992','18446744073709551615']) {
          const observed = JSON.parse(selectedSql('SELECT json_build_object(\'value\', CAST(' + value + ' AS DOUBLE PRECISION));')).value;
          const safe = Number.isSafeInteger(observed) && observed > 0; entry.probes.push({ value, observed, safe });
          if (value === 'NULL') assert.equal(observed, null);
          else if (value === '1800000000' || value === '9007199254740991') { assert.equal(observed, Number(value)); assert.equal(safe, true); }
          else assert.equal(safe, false, 'Unsafe timestamps remain rejected');
        }
      }
      receipt.checks.push('three original decision projections; SQL NULL; safe-number boundary; overflow rejected');
    } else {
      const target = { goalId: 'native-goal', goalRevision: 1, grantId: 'native-grant', subject: 'fixture-user', clientId: 'fixture-client', resource: 'https://mcp.example.invalid/mcp', scopes: ['catalog:read'], purpose: 'catalog', originalInputHash: 'b'.repeat(64), policyVersion: 'fixture-1' };
      const binding = hash(JSON.stringify(target)), json = value => literal(JSON.stringify(value)) + '::jsonb';
      const reservation = { state: 'reserved', callId: 'native-call', goalId: target.goalId, goalRevision: 1, grantId: target.grantId, goalBindingHash: binding, inputHash: 'c'.repeat(64), subject: target.subject, clientId: target.clientId, resource: target.resource, scopes: target.scopes, consumedCalls: 1, consumedActiveMs: 0, reservedActiveMs: 15000, concurrentReads: 1, callAllowanceMs: 15000 };
      selectedSql('INSERT INTO "mcp_read_goal_budgets" VALUES (\'native-goal\',\'native-grant\',' + literal(binding) + ',' + json(target) + ',1,0,0,0,0); BEGIN ISOLATION LEVEL SERIALIZABLE; UPDATE "mcp_read_goal_budgets" SET "revision"=2,"consumedCalls"=1,"reservedActiveMs"=15000,"concurrentReads"=1 WHERE "goalId"=\'native-goal\' AND "revision"=1; INSERT INTO "mcp_read_calls" VALUES (\'native-call\',\'native-goal\',\'native-grant\',' + literal('d'.repeat(64)) + ',' + json(reservation) + ',\'reserved\',NULL); COMMIT;');
      const rejected = (sql, code) => assert.throws(() => selectedSql(sql), error => String(error.stderr).includes(code));
      for (const change of ['"consumedCalls"=21', '"consumedActiveMs"=300001', '"concurrentReads"=3', '"concurrentReads"=0', '"reservedActiveMs"=-1']) rejected('UPDATE "mcp_read_goal_budgets" SET ' + change + ' WHERE "goalId"=\'native-goal\';', '23514');
      rejected('UPDATE "mcp_read_calls" SET "state"=\'returned\' WHERE "callId"=\'native-call\';', '23514');
      rejected('INSERT INTO "mcp_read_calls" VALUES (\'wrong-grant\',\'native-goal\',\'other-grant\',' + literal('e'.repeat(64)) + ',' + json(reservation) + ',\'reserved\',NULL);', '23503');
      rejected('DELETE FROM "mcp_read_goal_budgets" WHERE "goalId"=\'native-goal\';', '23503');
      selectedSql('BEGIN; UPDATE "mcp_read_goal_budgets" SET "consumedCalls"=2 WHERE "goalId"=\'native-goal\'; ROLLBACK;'); assert.equal(selectedSql('SELECT "consumedCalls" FROM "mcp_read_goal_budgets" WHERE "goalId"=\'native-goal\';'), '1');
      selectedSql('BEGIN ISOLATION LEVEL SERIALIZABLE; UPDATE "mcp_read_goal_budgets" SET "revision"=3,"consumedActiveMs"=3,"reservedActiveMs"=0,"concurrentReads"=0 WHERE "goalId"=\'native-goal\' AND "revision"=2; UPDATE "mcp_read_calls" SET "state"=\'returned\',"activeMs"=3 WHERE "callId"=\'native-call\' AND "state"=\'reserved\'; COMMIT;');
      receipt.settled = JSON.parse(selectedSql('SELECT json_build_object(\'calls\',b."consumedCalls",\'activeMs\',b."consumedActiveMs",\'reservedMs\',b."reservedActiveMs",\'reads\',b."concurrentReads",\'state\',c."state",\'callActiveMs\',c."activeMs") FROM "mcp_read_goal_budgets" b JOIN "mcp_read_calls" c ON c."goalId"=b."goalId" WHERE c."callId"=\'native-call\';'));
      assert.deepEqual(receipt.settled, { calls: 1, activeMs: 3, reservedMs: 0, reads: 0, state: 'returned', callActiveMs: 3 });
      assert.deepEqual(JSON.parse(selectedSql('SELECT json_build_object(\'sqlNull\', NULL::jsonb IS NULL, \'jsonNull\', jsonb_typeof(\'null\'::jsonb), \'boolean\', TRUE);')), { sqlNull: true, jsonNull: 'null', boolean: true });
      receipt.checks.push('20 calls / 5 minutes / 2 reads / nonnegative holds / settlement / FK / restricted deletion / rollback / SQL NULL distinct from JSON null / PG Boolean');
    }
    for (const [name, original] of Object.entries(receipt.schemaHashes)) assert.equal(hash(fs.readFileSync(path.join(root, 'packages/mcp-server', name))), original);
    receipt.success = true;
  } finally {
    try { cleanup(); } finally { process.off('exit', onExit); process.off('SIGINT', onInt); process.off('SIGTERM', onTerm); }
    console.log(JSON.stringify(receipt));
  }
});

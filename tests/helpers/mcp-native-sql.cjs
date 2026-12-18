"use strict";
/** Test-only native PostgreSQL driver for an explicitly owned temporary database.
 * Each Serializable transaction owns a separate psql connection and real PREPARE.
 * The source predicates, locks and parameters are preserved; no PrismaClient,
 * production identity, transaction retry or replacement operation is supplied. */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
/** Existing in-process fixtures parse predicates after native identifier/type
 * syntax. The real psql driver below never uses this fixture-only normalization. */
function normalizePostgresFixtureSql(parts, marker = '?') {
  return parts.join(marker).replace(/"([A-Za-z_][A-Za-z0-9_]*)"/g, '$1')
    .replace(/CAST\((\?) AS (?:JSONB|McpOAuthTargetKind|McpOAuthReviewState)\)/g, '$1')
    .replace(/::text\s*(?=[=<>])/g, '');
}
function parameter(value) {
  if (value === null) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) { assert.ok(Number.isFinite(value.getTime())); value = value.toISOString(); }
  if (typeof value === 'string') { assert.ok(!value.includes('\0')); return "'" + value.replaceAll("'", "''") + "'"; }
  assert.ok(typeof value === 'number' && Number.isSafeInteger(value) && !Object.is(value, -0));
  return String(value);
}
function prepared(parts, values, query) {
  assert.ok(Array.isArray(parts.raw)); assert.equal(parts.length, values.length + 1);
  let source = parts[0]; for (let i = 0; i < values.length; i++) source += '$' + (i + 1) + parts[i + 1];
  source = source.trim().replace(/;$/, '');
  if (!query && /^CREATE (?:TABLE|INDEX)\b/.test(source)) {
    assert.equal(values.length, 0); return source + '; SELECT 0;';
  }
  assert.match(source, query ? /^SELECT\b/ : /^(?:INSERT|UPDATE|DELETE)\b/);
  const body = query ? 'SELECT row_to_json(mcp_native_row)::text FROM (' + source + ') AS mcp_native_row'
    : 'WITH mcp_native_affected AS (' + source + ' RETURNING 1) SELECT COUNT(*)::int FROM mcp_native_affected';
  return 'PREPARE mcp_native_statement AS ' + body + ';\nEXECUTE mcp_native_statement'
    + (values.length ? '(' + values.map(parameter).join(', ') + ')' : '') + ';\nDEALLOCATE mcp_native_statement;';
}
function createNativeSqlDatabase({ executable, args, env, cwd, assertOwned }) {
  let transactions = 0; const connectionIds = [], sqlstates = [];
  async function transaction(consume, options) {
    assert.deepEqual(options, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 });
    assertOwned(); transactions++;
    const child = spawn(executable, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', cursor = 0, closed = false, expired = false, active = true, failure, exitCode, statement = '', chain = Promise.resolve();
    const exit = new Promise(resolve => {
      child.once('error', error => { failure = error; });
      child.once('close', code => { closed = true; exitCode = code; resolve(); });
    });
    child.stdin.on('error', () => {});
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => {
      const state = /(?:ERROR|FATAL):\s+([0-9A-Z]{5})\b/.exec(String(data))?.[1];
      const error = new Error('Owned PostgreSQL statement failed' + (state ? ': SQLSTATE ' + state : ''));
      if (state) { error.sqlstate = state; sqlstates.push(state); }
      error.statement = statement; // PREPARE keeps placeholders, never EXECUTE values.
      failure ??= error;
    });
    const deadline = Date.now() + options.timeout;
    let rejectDeadline;
    const timedOut = new Promise((_resolve, reject) => { rejectDeadline = reject; });
    const timer = setTimeout(() => {
      expired = true; child.kill(); rejectDeadline(new Error('Owned PostgreSQL transaction deadline exceeded; commit may be unknown'));
    }, options.timeout);
    async function frame(sql) {
      assert.ok(active && !expired && !closed, 'Owned native SQL connection is unavailable'); assertOwned();
      statement = sql.split(';\nEXECUTE')[0];
      const marker = 'mcp_native_done_' + randomBytes(12).toString('hex');
      child.stdin.write(sql + "\nSELECT '" + marker + "';\n");
      while (Date.now() < deadline && !expired) {
        if (failure) throw failure;
        assert.ok(Buffer.byteLength(output, 'utf8') <= 1048576, 'Native transaction evidence exceeded its bound');
        const rest = output.slice(cursor), complete = rest.match(new RegExp('^' + marker + '\\r?\\n', 'm'));
        if (complete) {
          cursor += complete.index + complete[0].length;
          return rest.slice(0, complete.index).trim().split(/\r?\n/).filter(Boolean);
        }
        if (closed) throw new Error('Owned native SQL connection ended before acknowledgement');
        await pause(10);
      }
      throw new Error('Owned native SQL transaction deadline exceeded; commit may be unknown');
    }
    function ordered(sql) {
      const result = chain.then(() => { if (failure) throw failure; return frame(sql); });
      chain = result.catch(error => { failure ??= error; }); return result;
    }
    const native = Object.freeze({
      async $queryRaw(parts, ...values) { return (await ordered(prepared(parts, values, true))).map(line => JSON.parse(line)); },
      async $executeRaw(parts, ...values) {
        const lines = await ordered(prepared(parts, values, false));
        assert.equal(lines.length, 1); const count = Number(lines[0]); assert.ok(Number.isSafeInteger(count) && count >= 0); return count;
      },
    });
    try {
      const identity = await ordered("SELECT pg_backend_pid(); BEGIN ISOLATION LEVEL SERIALIZABLE; SET LOCAL TimeZone = 'UTC'; SET LOCAL lock_timeout = '2500ms'; SET LOCAL statement_timeout = '4500ms';");
      assert.equal(identity.length, 1); const connectionId = Number(identity[0]); assert.ok(Number.isSafeInteger(connectionId) && connectionId > 0);
      connectionIds.push(connectionId);
      const result = await Promise.race([consume(native), timedOut]); await chain;
      if (failure) throw failure; // A caller catch cannot continue or commit PG 25P02.
      await ordered('COMMIT;'); return result;
    } catch (error) {
      // ON_ERROR_STOP closes a failed connection. Only a still-live owned session
      // may receive ROLLBACK; its acknowledgement never licenses an operation retry.
      try { if (!failure && !expired && !closed) await frame('ROLLBACK;'); } catch { }
      throw error;
    } finally {
      active = false; clearTimeout(timer);
      if (!child.stdin.destroyed) child.stdin.end();
      const kill = setTimeout(() => { if (!closed) child.kill(); }, 2500);
      await exit; clearTimeout(kill);
      if (exitCode !== 0 && !failure && !expired) throw new Error('Owned native SQL connection did not close cleanly');
    }
  }
  const options = { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 };
  return Object.freeze({ $transaction: transaction,
    $queryRaw: (parts, ...values) => transaction(tx => tx.$queryRaw(parts, ...values), options),
    $executeRaw: (parts, ...values) => transaction(tx => tx.$executeRaw(parts, ...values), options),
    stats: () => ({ transactions, connectionIds: [...connectionIds], sqlstates: [...sqlstates] }) });
}
module.exports = { createNativeSqlDatabase, normalizePostgresFixtureSql };

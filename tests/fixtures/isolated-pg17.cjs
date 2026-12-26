'use strict';
/** 仅供本树的 PG17 回归和恢复演练。每次独占新集群，禁用 TCP，不接收外部连接串。 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { userInfo } = require('node:os');

function startTestPostgres() {
  const root = path.resolve(__dirname, '../..');
  const env = { PATH: process.env.PATH, LC_ALL: 'C', PGCLIENTENCODING: 'UTF8', PGOPTIONS: '-c timezone=UTC' };
  const run = (file, args, input) => execFileSync(file, args, { env, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.match(run('initdb', ['--version']), /PostgreSQL\) 17\./);
  const parent = path.join(root, 'output/.tmp');
  for (const dir of [path.dirname(parent), parent]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
    assert.equal(fs.realpathSync(dir), dir);
  }
  const dir = fs.mkdtempSync(path.join(parent, 'p'));
  const data = path.join(dir, 'data'), pid = path.join(data, 'postmaster.pid');
  const port = '5547', user = userInfo().username;
  const signal = () => { close(); process.exit(1); };
  let closed = false;
  function close() {
    if (closed) return;
    assert.equal(fs.realpathSync(dir), dir);
    if (fs.existsSync(pid)) {
      assert.equal(fs.realpathSync(data), data);
      run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
    }
    assert.ok(!fs.existsSync(pid));
    fs.rmSync(dir, { recursive: true });
    assert.ok(!fs.existsSync(dir));
    closed = true;
    process.off('exit', close);
    for (const event of ['SIGTERM', 'SIGINT']) process.off(event, signal);
  }
  try {
    assert.ok(Buffer.byteLength(path.join(dir, '.s.PGSQL.' + port)) < 104, '请缩短工作树路径以容纳 PG 套接字');
    assert.doesNotMatch(dir, /[\r\n']/);
    run('initdb', ['-D', data, '--no-locale', '--encoding=UTF8', '--auth-host=reject', '--auth-local=trust', '--no-sync']);
    fs.appendFileSync(path.join(data, 'postgresql.conf'), "\nlisten_addresses=''\nport=" + port + "\nunix_socket_directories='" + dir + "'\n");
    process.once('exit', close);
    for (const event of ['SIGTERM', 'SIGINT']) process.once(event, signal);
    run('pg_ctl', ['-D', data, '-l', path.join(dir, 'postgres.log'), '-w', 'start']);
    const args = ['-w', '-h', dir, '-p', port, '-U', user];
    const sql = (db, input) => run('psql', ['-X', ...args, '-d', db, '-v', 'ON_ERROR_STOP=1', '-At'], input).trim();
    assert.equal(sql('postgres', 'SHOW data_directory'), data);
    const url = db => 'postgresql://' + encodeURIComponent(user) + '@localhost:' + port + '/' + db + '?host=' + encodeURIComponent(dir);
    return { sql, url, close, dir, args, run, port, user };
  } catch (error) { close(); throw error; }
}
module.exports = { startTestPostgres };

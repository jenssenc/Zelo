const assert = require("node:assert/strict");

function createOwnedDatabase(name, execute) {
  assert.ok(typeof name === "string" && /^rental_os_e2e_[a-z0-9_]+$/u.test(name) && name.length <= 63,
    "Explicit rental_os_e2e_* database name required");
  const existence = `SELECT COUNT(*) AS existing_count FROM pg_catalog.pg_database WHERE datname = '${name}';`;
  const result = execute(existence);
  assert.equal(String(result).trim(), "0", "Database already exists or precheck result is invalid; refusing to overwrite");
  // No IF NOT EXISTS: a concurrent creator must make this fail, never become ours.
  execute(`CREATE DATABASE "${name}" TEMPLATE template0;`);
  let owned = true;
  return () => {
    if (!owned) return;
    execute(`DROP DATABASE "${name}";`);
    assert.equal(String(execute(existence)).trim(), "0", "Owned PostgreSQL database cleanup is unconfirmed");
    owned = false;
  };
}

module.exports = { createOwnedDatabase };

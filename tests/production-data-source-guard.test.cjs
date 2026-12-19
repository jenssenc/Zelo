const test = require("node:test");
const assert = require("node:assert/strict");
const { validateApiEnvironment } = require("../config/environment.cjs");

const prodBase = {
  NODE_ENV: "production",
  RENTAL_DEPLOYMENT_PROFILE: "production",
  DATABASE_URL: "postgresql://zelo:secret@127.0.0.1:5432/zelo?schema=public",
  AUTH_TOKEN_SECRET: "0123456789abcdef0123456789abcdef-prod-auth",
  INTEGRATION_ENCRYPTION_KEY: "fedcba9876543210fedcba9876543210-prod-key",
  ADMIN_PUBLIC_URL: "https://admin.example.com"
};

test("production defaults to PostgreSQL and normalizes the datasource before runtime checks", () => {
  const defaulted = validateApiEnvironment(prodBase);
  assert.equal(defaulted.PLATFORM_DATA_SOURCE, "postgresql");
  assert.equal(defaulted.RENTAL_OS_DATA_SOURCE, "postgresql");
  assert.equal(defaulted.INFRA_DATA_SOURCE, "postgresql");
  const aliased = validateApiEnvironment({ ...prodBase, PLATFORM_DATA_SOURCE: " postgres " });
  assert.equal(aliased.PLATFORM_DATA_SOURCE, "postgresql");
});

test("production rejects in-memory adapters while development may use them", () => {
  assert.throws(
    () => validateApiEnvironment({ ...prodBase, PLATFORM_DATA_SOURCE: " memory " }),
    /PLATFORM_DATA_SOURCE must use postgresql for deployment/u
  );
  const dev = validateApiEnvironment({ NODE_ENV: "development", PLATFORM_DATA_SOURCE: " memory " });
  assert.equal(dev.PLATFORM_DATA_SOURCE, "memory");
});

-- Initial original catalog-goal frontier. Metadata only, NOT a second business
-- Task/Run, grant, financial ledger or executable operation. Apply separately with
-- authorized original schema provisioning; this source never installs/backfills.
-- Owner/workspace key excludes token/client/query/resource; no expiry/cleanup or
-- automatic rollover may remove it and reset original counters. Old history must
-- be explicitly adopted by its original author, never assumed empty.
CREATE TABLE "mcp_read_catalog_goals" (
  "ownerKey" VARCHAR(64) NOT NULL,
  "goalId" VARCHAR(36) NOT NULL,
  "grantId" VARCHAR(200) NOT NULL,
  "grantRevision" INTEGER NOT NULL,
  "userId" VARCHAR(36) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "authorityHash" VARCHAR(64) NOT NULL,
  "recordHash" VARCHAR(64) NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("ownerKey"),
  CONSTRAINT "mcp_catalog_goal_id" UNIQUE ("goalId"),
  CONSTRAINT "mcp_catalog_goal_revision" CHECK ("grantRevision" BETWEEN 1 AND 2147483647),
  CONSTRAINT "mcp_read_catalog_goals_grantRevision_nonnegative" CHECK ("grantRevision" >= 0)
);

-- Bounded owner-history checks run ONLY in original preparation's Auth transaction,
-- which ends before separate budget locks. Missing indices fail closed; no scans.
CREATE INDEX "mcp_catalog_goal_grant_owner" ON "mcp_oauth_grants" ("userId", "tenantId", "workspaceId", "id");
CREATE INDEX "mcp_catalog_goal_budget_grant" ON "mcp_read_goal_budgets" ("grantId", "goalId");
CREATE INDEX "mcp_catalog_goal_binding_owner" ON "mcp_read_target_bindings" ("userId", "tenantId", "workspaceId", "bindingKey");

COMMENT ON COLUMN "mcp_read_catalog_goals"."recordJson" IS 'Immutable original goal/owner/policy/input hash; no credentials/input body';

-- Original trusted Web catalog-goal transition INTENT only. Provision separately;
-- no auto migration/backfill/expiry cleanup and no goal/budget/Task/approval writes.
-- A accepted intent is not business completion or adoption; original future owner
-- must check fresh original settlement and preserve history in an atomic adoption.
CREATE TABLE "mcp_catalog_goal_intents" (
  "id" VARCHAR(64) NOT NULL,
  "operationKey" VARCHAR(128) NOT NULL,
  "ownerKey" VARCHAR(64) NOT NULL,
  "userId" VARCHAR(36) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "sessionId" VARCHAR(36) NOT NULL,
  "goalId" VARCHAR(36) NOT NULL,
  "goalRecordHash" VARCHAR(64) NOT NULL,
  "nextInputHash" VARCHAR(64) NOT NULL,
  "recordHash" VARCHAR(64) NOT NULL,
  "nonceHash" VARCHAR(64) NOT NULL,
  "revision" INTEGER NOT NULL,
  "state" VARCHAR(16) NOT NULL,
  "decidedAt" BIGINT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("id"),
  CONSTRAINT "mcp_catalog_goal_intent_owner_key" UNIQUE ("userId", "tenantId", "workspaceId", "operationKey"),
  CONSTRAINT "mcp_catalog_goal_intent_state" CHECK (
    ("state" = 'pending' AND "revision" = 1 AND "decidedAt" IS NULL) OR
    ("state" IN ('accepted','denied') AND "revision" = 2 AND "decidedAt" IS NOT NULL)
  ),
  CONSTRAINT "mcp_catalog_goal_intents_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "mcp_catalog_goal_intents_decidedAt_nonnegative" CHECK ("decidedAt" >= 0)
);

COMMENT ON COLUMN "mcp_catalog_goal_intents"."recordJson" IS 'Original goal, owner, input/policy hashes and expiry; no nonce/plain input/credentials';

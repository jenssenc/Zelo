-- Original catalog-goal closure/adoption metadata only. Apply separately with
-- authorization; NO runtime create/backfill/delete or automatic goal rollover.
-- Current mcp_read_catalog_goals becomes a materialized CURRENT frontier. Each
-- former complete original record is preserved here BEFORE its pointer CAS in
-- the SAME transaction. Business completion is NOT inferred from resource rows.
CREATE TABLE "mcp_catalog_goal_adoptions" (
  "id" VARCHAR(64) NOT NULL,
  "ownerKey" VARCHAR(64) NOT NULL,
  "operationKey" VARCHAR(128) NOT NULL,
  "userId" VARCHAR(36) NOT NULL,
  "tenantId" VARCHAR(36) NOT NULL,
  "workspaceId" VARCHAR(36) NOT NULL,
  "oldGoalId" VARCHAR(36) NOT NULL,
  "newGoalId" VARCHAR(36) NOT NULL,
  "intentRecordHash" VARCHAR(64) NOT NULL,
  "recordHash" VARCHAR(64) NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("id"),
  CONSTRAINT "mcp_catalog_goal_adoption_old" UNIQUE ("oldGoalId"),
  CONSTRAINT "mcp_catalog_goal_adoption_new" UNIQUE ("newGoalId"),
  CONSTRAINT "mcp_catalog_goal_adoption_owner_key" UNIQUE ("userId","tenantId","workspaceId","operationKey"),
  CONSTRAINT "mcp_catalog_goal_adoption_intent" FOREIGN KEY ("id") REFERENCES "mcp_catalog_goal_intents" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_catalog_goal_adoption_different" CHECK ("oldGoalId" <> "newGoalId")
);
CREATE TABLE "mcp_catalog_goal_history" (
  "goalId" VARCHAR(36) NOT NULL,
  "ownerKey" VARCHAR(64) NOT NULL,
  "recordHash" VARCHAR(64) NOT NULL,
  "adoptionId" VARCHAR(64) NOT NULL,
  "adoptionHash" VARCHAR(64) NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("goalId"),
  CONSTRAINT "mcp_catalog_goal_history_adoption" UNIQUE ("adoptionId"),
  CONSTRAINT "mcp_catalog_goal_history_receipt" FOREIGN KEY ("adoptionId") REFERENCES "mcp_catalog_goal_adoptions" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

COMMENT ON COLUMN "mcp_catalog_goal_adoptions"."recordJson" IS 'Original intent hash, old/new goal and resource settlement; no nonce/token/input body';
COMMENT ON COLUMN "mcp_catalog_goal_history"."recordJson" IS 'Complete unchanged original goal metadata; NOT business success or cleared quota';

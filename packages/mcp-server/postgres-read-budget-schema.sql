-- MCP automatic READ metering projections, not a second business Task/finance DB.
-- Structure source only: apply through a separately authorized original migration.
-- Original goal/source and current business authority are required; never seed a
-- goal from client IDs, token/connection/Agent IDs or a claimed human category.
-- No cascading deletion, expiry refund, automatic unknown recovery or replay.
-- Scalar grant/goal indices must match immutable JSON; missing old schema rejects,
-- never falls back to unbounded JSON scans or auto-backfills/reset of old history.
CREATE TABLE "mcp_read_goal_budgets" (
  "goalId" VARCHAR(200) NOT NULL,
  "grantId" VARCHAR(200) NOT NULL,
  "bindingHash" VARCHAR(64) NOT NULL,
  "recordJson" JSONB NOT NULL,
  "revision" INTEGER NOT NULL,
  "consumedCalls" INTEGER NOT NULL,
  "consumedActiveMs" INTEGER NOT NULL,
  "reservedActiveMs" INTEGER NOT NULL,
  "concurrentReads" INTEGER NOT NULL,
  PRIMARY KEY ("goalId"),
  CONSTRAINT "mcp_read_goal_grant" UNIQUE ("goalId", "grantId"),
  CONSTRAINT "mcp_read_goal_limits" CHECK ("revision" >= 1 AND "consumedCalls" <= 20 AND "concurrentReads" <= 2 AND "concurrentReads" <= "consumedCalls" AND "consumedActiveMs" + "reservedActiveMs" <= 300000),
  CONSTRAINT "mcp_read_goal_holds" CHECK (("concurrentReads" = 0 AND "reservedActiveMs" = 0) OR ("concurrentReads" > 0 AND "reservedActiveMs" > 0)),
  CONSTRAINT "mcp_read_goal_budgets_revision_nonnegative" CHECK ("revision" >= 0),
  CONSTRAINT "mcp_read_goal_budgets_consumedCalls_nonnegative" CHECK ("consumedCalls" >= 0),
  CONSTRAINT "mcp_read_goal_budgets_consumedActiveMs_nonnegative" CHECK ("consumedActiveMs" >= 0),
  CONSTRAINT "mcp_read_goal_budgets_reservedActiveMs_nonnegative" CHECK ("reservedActiveMs" >= 0),
  CONSTRAINT "mcp_read_goal_budgets_concurrentReads_nonnegative" CHECK ("concurrentReads" >= 0)
);

CREATE TABLE "mcp_read_calls" (
  "callId" VARCHAR(200) NOT NULL,
  "goalId" VARCHAR(200) NOT NULL,
  "grantId" VARCHAR(200) NOT NULL,
  "callBindingHash" VARCHAR(64) NOT NULL,
  "recordJson" JSONB NOT NULL,
  "state" VARCHAR(16) NOT NULL,
  "activeMs" INTEGER NULL,
  PRIMARY KEY ("callId"),
  CONSTRAINT "mcp_read_call_goal" FOREIGN KEY ("goalId", "grantId") REFERENCES "mcp_read_goal_budgets" ("goalId", "grantId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "mcp_read_call_state" CHECK ("state" IN ('reserved', 'unknown', 'returned', 'failed')),
  CONSTRAINT "mcp_read_call_settlement" CHECK (("state" IN ('reserved', 'unknown') AND "activeMs" IS NULL) OR ("state" IN ('returned', 'failed') AND "activeMs" IS NOT NULL AND "activeMs" <= 15000)),
  CONSTRAINT "mcp_read_calls_activeMs_nonnegative" CHECK ("activeMs" >= 0)
);

CREATE INDEX "mcp_read_calls_goal" ON "mcp_read_calls" ("goalId", "grantId");
CREATE INDEX "mcp_read_calls_owner" ON "mcp_read_calls" ("grantId", "callId");

-- Original goal/call associations, not goal creation or a second task store.
-- The ORIGINAL trusted goal writer supplies/revalidates these in its transaction.
-- Original goal/grant/tool/input keys cannot be retargeted to reset counters. No raw input,
-- token, current permission or automatic deletion/expiry is stored here.
CREATE TABLE "mcp_read_target_bindings" (
  "bindingKey" VARCHAR(64) NOT NULL,
  "goalId" VARCHAR(200) NOT NULL,
  "grantId" VARCHAR(200) NOT NULL,
  "grantRevision" INTEGER NOT NULL,
  "userId" VARCHAR(200) NOT NULL,
  "tenantId" VARCHAR(200) NOT NULL,
  "workspaceId" VARCHAR(200) NOT NULL,
  "toolName" VARCHAR(64) NOT NULL,
  "inputHash" VARCHAR(64) NOT NULL,
  "recordHash" VARCHAR(64) NOT NULL,
  "recordJson" JSONB NOT NULL,
  PRIMARY KEY ("bindingKey"),
  CONSTRAINT "mcp_read_binding_invocation" UNIQUE ("goalId", "grantId", "toolName", "inputHash"),
  CONSTRAINT "mcp_read_binding_revision" CHECK ("grantRevision" >= 1 AND "grantRevision" <= 2147483647),
  CONSTRAINT "mcp_read_target_bindings_grantRevision_nonnegative" CHECK ("grantRevision" >= 0)
);

CREATE INDEX "mcp_read_binding_goal" ON "mcp_read_target_bindings" ("goalId", "grantId");

COMMENT ON COLUMN "mcp_read_goal_budgets"."grantId" IS 'Original immutable grant locator, not authority';
COMMENT ON COLUMN "mcp_read_goal_budgets"."recordJson" IS 'Immutable original goal/grant/subject/scope/purpose/input/policy binding; no credentials';
COMMENT ON COLUMN "mcp_read_calls"."grantId" IS 'Owner-bound index locator; CURRENT original Web rights still required';
COMMENT ON COLUMN "mcp_read_calls"."recordJson" IS 'Original fixed reservation; never token, model input or reader output';

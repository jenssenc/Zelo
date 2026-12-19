-- 工单tenant宿主的可选授权记录；不是默认安装、账号Seed或第二套OAuth凭据账。
-- 仅MCP选装包声明本迁移；五表只引用本迁移自有表，不依赖MCP表的建表顺序。
-- 运行准入仍须同库核定正式MCP数据能力。原MCP SQL及其历史迁移保持不变。
-- 不存bearer/code/refresh token或OAuth state原文，不自动清理未决同意/原结果。
CREATE TABLE "example_tickets_mcp_policies" (
  "tenant_id" VARCHAR(36) NOT NULL,
  "client_id" VARCHAR(200) NOT NULL,
  "revision" INTEGER NOT NULL,
  "record_json" JSONB NOT NULL,
  PRIMARY KEY ("tenant_id", "client_id"),
  CONSTRAINT "example_tickets_mcp_policy_revision" CHECK ("revision" >= 1 AND "revision" <= 2147483647)
);

CREATE TABLE "example_tickets_mcp_consents" (
  "id" CHAR(36) NOT NULL,
  "tenant_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(36) NOT NULL,
  "revision" INTEGER NOT NULL,
  "record_json" JSONB NOT NULL,
  PRIMARY KEY ("id"),
  CONSTRAINT "example_tickets_mcp_consent_revision" CHECK ("revision" IN (1, 2))
);

CREATE INDEX "example_tickets_mcp_consent_owner" ON "example_tickets_mcp_consents" ("tenant_id", "user_id");

CREATE TABLE "example_tickets_mcp_grants" (
  "id" CHAR(36) NOT NULL,
  "tenant_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(36) NOT NULL,
  "consent_id" CHAR(36) NOT NULL,
  "revision" INTEGER NOT NULL,
  "revoked" SMALLINT NOT NULL,
  "record_json" JSONB NOT NULL,
  PRIMARY KEY ("id"),
  CONSTRAINT "example_tickets_mcp_grant_revision" CHECK ("revision" >= 1 AND "revision" <= 2147483647),
  CONSTRAINT "example_tickets_mcp_grant_revoked" CHECK ("revoked" IN (0, 1)),
  CONSTRAINT "example_tickets_mcp_grant_consent_fk" FOREIGN KEY ("consent_id")
    REFERENCES "example_tickets_mcp_consents" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "example_tickets_mcp_grant_consent" ON "example_tickets_mcp_grants" ("consent_id");
CREATE INDEX "example_tickets_mcp_grant_owner" ON "example_tickets_mcp_grants" ("tenant_id", "user_id");

-- 人类显式选择的读取目标。唯一owner前沿不能因新授权、刷新token、查询变化或进程重启重置。
CREATE TABLE "example_tickets_mcp_goals" (
  "owner_key" CHAR(64) NOT NULL,
  "id" CHAR(36) NOT NULL,
  "tenant_id" VARCHAR(36) NOT NULL,
  "user_id" VARCHAR(36) NOT NULL,
  "record_json" JSONB NOT NULL,
  PRIMARY KEY ("owner_key")
);

CREATE UNIQUE INDEX "example_tickets_mcp_goal_id" ON "example_tickets_mcp_goals" ("id");

CREATE TABLE "example_tickets_mcp_read_bindings" (
  "binding_key" CHAR(64) NOT NULL,
  "goal_id" CHAR(36) NOT NULL,
  "record_json" JSONB NOT NULL,
  PRIMARY KEY ("binding_key"),
  CONSTRAINT "example_tickets_mcp_binding_goal_fk" FOREIGN KEY ("goal_id")
    REFERENCES "example_tickets_mcp_goals" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX "example_tickets_mcp_binding_goal" ON "example_tickets_mcp_read_bindings" ("goal_id");
